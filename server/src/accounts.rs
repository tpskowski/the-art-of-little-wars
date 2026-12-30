use crate::{
    Host,
    error::{Error, Result},
};
use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier, password_hash::SaltString};
use axum::{
    Extension, Json,
    extract::{Request, State},
    http::{HeaderMap, StatusCode, header},
    middleware::Next,
    response::{IntoResponse, Response},
};
use rand::{RngCore, rngs::OsRng};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use uuid::Uuid;

#[derive(Serialize, Clone, sqlx::FromRow)]
pub struct Account {
    pub id: String,
    username: String,
    role: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Credentials {
    username: String,
    password: String,
}

#[derive(Clone, Default)]
pub struct LoginLimiter(Arc<Mutex<HashMap<String, (Instant, usize)>>>);

impl LoginLimiter {
    fn check(&self, name: &str) -> Result<()> {
        let mut attempts = self.0.lock().map_err(Error::internal)?;
        attempts.retain(|_, (start, _)| start.elapsed() < Duration::from_secs(60));
        let key = name.to_ascii_lowercase();
        if attempts.len() >= 4096 && !attempts.contains_key(&key) {
            return Err(busy());
        }
        let (_, n) = attempts.entry(key).or_insert((Instant::now(), 0));
        if *n >= 10 {
            return Err(busy());
        }
        *n += 1;
        Ok(())
    }
    fn clear(&self, name: &str) {
        if let Ok(mut entries) = self.0.lock() {
            entries.remove(&name.to_ascii_lowercase());
        }
    }
}

fn busy() -> Error {
    Error(
        StatusCode::TOO_MANY_REQUESTS,
        "Too many attempts. Try again in a minute.".into(),
    )
}

fn unauthorized() -> Error {
    Error(StatusCode::UNAUTHORIZED, "Please sign in again.".into())
}

fn session_key(headers: &HeaderMap) -> Option<String> {
    let token = headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|v| v.split(';'))
        .find_map(|v| v.trim().strip_prefix("lw_session="))?;
    if token.len() != 64 {
        return None;
    }
    Some(hex::encode(Sha256::digest(token)))
}

async fn current(host: &Host, headers: &HeaderMap) -> Result<Option<Account>> {
    let Some(key) = session_key(headers) else {
        return Ok(None);
    };
    Ok(sqlx::query_as(
        "SELECT a.id, username, role FROM sessions s
         JOIN accounts a ON a.id=s.account_id
         WHERE token_hash=? AND expires_at>unixepoch()",
    )
    .bind(key)
    .fetch_optional(&host.db)
    .await?)
}

pub async fn require_session(
    State(host): State<Host>,
    mut req: Request,
    next: Next,
) -> Result<Response> {
    let user = current(&host, req.headers())
        .await?
        .ok_or_else(unauthorized)?;
    // Cookies are shared between tabs. A stale editor must never submit a
    // copy into a different account after a sign-out and sign-in elsewhere.
    if req
        .headers()
        .get("x-account-id")
        .is_some_and(|v| v != user.id.as_str())
    {
        return Err(unauthorized());
    }
    req.extensions_mut().insert(user);
    Ok(next.run(req).await)
}

pub async fn admin_only(
    Extension(account): Extension<Account>,
    req: Request,
    next: Next,
) -> Result<Response> {
    if account.role != "admin" {
        return Err(Error(
            StatusCode::FORBIDDEN,
            "Administrator access required.".into(),
        ));
    }
    Ok(next.run(req).await)
}

impl Host {
    /// Use the same validation, password hashing and atomic first-account insert
    /// as browser setup, without creating a session or opening a listener.
    pub async fn init_admin(
        &self,
        username: String,
        password: String,
    ) -> std::result::Result<(), String> {
        register(self, Credentials { username, password }, true)
            .await
            .map(|_| ())
            .map_err(|err| err.1)
    }

    pub async fn needs_setup(&self) -> std::result::Result<bool, sqlx::Error> {
        sqlx::query_scalar("SELECT NOT EXISTS(SELECT 1 FROM accounts)")
            .fetch_one(&self.db)
            .await
    }

    fn cookie(&self, token: &str, max_age: u32) -> String {
        let secure = if self.config.secure_cookie {
            "; Secure"
        } else {
            ""
        };
        format!("lw_session={token}; HttpOnly; SameSite=Strict; Path=/; Max-Age={max_age}{secure}")
    }
}

pub async fn session(State(host): State<Host>, headers: HeaderMap) -> Result<Json<Value>> {
    let account = current(&host, &headers).await?;
    let setup = account.is_none() && host.needs_setup().await?;
    Ok(Json(json!({"account":account, "needsSetup":setup})))
}

async fn sign_in(host: &Host, account: Account, headers: &HeaderMap) -> Result<Response> {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    let token = hex::encode(bytes);
    let hash = hex::encode(Sha256::digest(&token));
    let age = host.config.session_seconds;
    let mut tx = host.db.begin().await?;
    sqlx::query("DELETE FROM sessions WHERE expires_at<=unixepoch() OR token_hash=?")
        .bind(session_key(headers))
        .execute(&mut *tx)
        .await?;
    sqlx::query("INSERT INTO sessions(token_hash,account_id,expires_at) VALUES(?,?,unixepoch()+?)")
        .bind(hash)
        .bind(&account.id)
        .bind(i64::from(age))
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok((
        [(header::SET_COOKIE, host.cookie(&token, age))],
        Json(account),
    )
        .into_response())
}

async fn register(host: &Host, input: Credentials, first: bool) -> Result<Account> {
    let name = input.username.trim();
    if !(2..=48).contains(&name.len())
        || !name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
    {
        return Err(Error::invalid(
            "Use 2–48 letters, numbers, periods, hyphens or underscores for the username.",
        ));
    }
    if input.password.chars().count() < 10
        || input.password.len() > 512
        || input.password.trim().is_empty()
    {
        return Err(Error::invalid(
            "Choose a password with at least 10 characters and at most 512 bytes.",
        ));
    }
    let role = if first { "admin" } else { "player" };
    let account = Account {
        id: Uuid::new_v4().to_string(),
        username: name.to_string(),
        role: role.into(),
    };
    let permit = host
        .password_slots
        .clone()
        .try_acquire_owned()
        .map_err(|_| busy())?;
    let hash = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let salt = SaltString::generate(&mut OsRng);
        Argon2::default()
            .hash_password(input.password.as_bytes(), &salt)
            .map(|v| v.to_string())
            .map_err(Error::internal)
    })
    .await??;
    // The first-admin predicate and the write are one SQLite statement, even under a setup race.
    let row = sqlx::query(
        "INSERT INTO accounts(id,username,role,password_hash)
         SELECT ?,?,?,? WHERE ?=0 OR NOT EXISTS(SELECT 1 FROM accounts)
         ON CONFLICT(username) DO NOTHING",
    )
    .bind(&account.id)
    .bind(&account.username)
    .bind(role)
    .bind(hash)
    .bind(first)
    .execute(&host.db)
    .await?;
    if row.rows_affected() == 0 {
        return Err(Error::conflict(if first {
            "Setup is already complete. Please sign in."
        } else {
            "That username is already in use."
        }));
    }
    Ok(account)
}

pub async fn setup(
    State(host): State<Host>,
    headers: HeaderMap,
    Json(input): Json<Credentials>,
) -> Result<Response> {
    if !host.needs_setup().await? {
        return Err(Error::conflict(
            "Setup is already complete. Please sign in.",
        ));
    }
    let account = register(&host, input, true).await?;
    sign_in(&host, account, &headers).await
}

pub async fn create(
    State(host): State<Host>,
    Json(input): Json<Credentials>,
) -> Result<(StatusCode, Json<Account>)> {
    Ok((
        StatusCode::CREATED,
        Json(register(&host, input, false).await?),
    ))
}

pub async fn list(State(host): State<Host>) -> Result<Json<Vec<Account>>> {
    Ok(Json(
        sqlx::query_as("SELECT id, username, role FROM accounts ORDER BY role,username")
            .fetch_all(&host.db)
            .await?,
    ))
}

pub async fn login(
    State(host): State<Host>,
    headers: HeaderMap,
    Json(input): Json<Credentials>,
) -> Result<Response> {
    let username = input.username.trim();
    let failed = || {
        Error(
            StatusCode::UNAUTHORIZED,
            "The username or password is incorrect.".into(),
        )
    };
    if username.len() > 48 || input.password.len() > 512 {
        return Err(failed());
    }
    host.login_limiter.check(username)?;
    let found: Option<(String, String, String, String)> =
        sqlx::query_as("SELECT id,username,role,password_hash FROM accounts WHERE username=?")
            .bind(username)
            .fetch_optional(&host.db)
            .await?;
    let hash = found.as_ref().map(|row| row.3.clone());
    let permit = host
        .password_slots
        .clone()
        .try_acquire_owned()
        .map_err(|_| busy())?;
    let verified = tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let hasher = Argon2::default();
        if let Some(hash) = hash {
            return PasswordHash::new(&hash).is_ok_and(|parsed| {
                hasher
                    .verify_password(input.password.as_bytes(), &parsed)
                    .is_ok()
            });
        }
        // Unknown accounts pay the same password-hashing cost.
        let _ = hasher.hash_password(input.password.as_bytes(), &SaltString::generate(&mut OsRng));
        false
    })
    .await?;
    if !verified {
        return Err(failed());
    }
    let (id, username, role, _) = found.ok_or_else(failed)?;
    host.login_limiter.clear(&username);
    sign_in(&host, Account { id, username, role }, &headers).await
}

pub async fn logout(State(host): State<Host>, headers: HeaderMap) -> Result<Response> {
    if let Some(expected) = headers.get("x-account-id")
        && let Some(account) = current(&host, &headers).await?
        && expected != account.id.as_str()
    {
        return Err(unauthorized());
    }
    if let Some(hash) = session_key(&headers) {
        sqlx::query("DELETE FROM sessions WHERE token_hash=?")
            .bind(hash)
            .execute(&host.db)
            .await?;
    }
    Ok((
        [(header::SET_COOKIE, host.cookie("", 0))],
        StatusCode::NO_CONTENT,
    )
        .into_response())
}
