use crate::{
    Host,
    error::{Error, Result},
};
use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier, password_hash::SaltString};
use axum::{
    Extension, Json,
    extract::{Path, Request, State},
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
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub id: String,
    display_name: String,
    email: Option<String>,
    username: String,
    role: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Credentials {
    username: String,
    password: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Registration {
    #[serde(alias = "username")]
    display_name: String,
    email: Option<String>,
    password: String,
}

#[derive(sqlx::FromRow)]
struct LoginRecord {
    #[sqlx(flatten)]
    account: Account,
    password_hash: String,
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
        "SELECT a.id, username, display_name, email, role FROM sessions s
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
        let (_, tx) = register(
            self,
            Registration {
                display_name: username,
                email: None,
                password,
            },
            true,
            None,
        )
        .await
        .map_err(|err| err.1)?;
        tx.commit().await.map_err(|err| err.to_string())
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

async fn sign_in(
    host: &Host,
    account: Account,
    headers: &HeaderMap,
    mut tx: sqlx::Transaction<'_, sqlx::Sqlite>,
) -> Result<Response> {
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    let token = hex::encode(bytes);
    let hash = hex::encode(Sha256::digest(&token));
    let age = host.config.session_seconds;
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

fn valid_email(email: &str) -> bool {
    let Some((local, domain)) = email.split_once('@') else {
        return false;
    };
    email.len() <= 254
        && (1..=64).contains(&local.len())
        && !local.starts_with('.')
        && !local.ends_with('.')
        && !local.contains("..")
        && local
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".!#$%&'*+/=?^_`{|}~-".contains(&b))
        && domain.split('.').all(|label| {
            (1..=63).contains(&label.len())
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
}

async fn register(
    host: &Host,
    input: Registration,
    first: bool,
    invitation: Option<&str>,
) -> Result<(Account, sqlx::Transaction<'static, sqlx::Sqlite>)> {
    let name = input.display_name.trim();
    if !(2..=48).contains(&name.chars().count()) || name.chars().any(char::is_control) {
        return Err(Error::invalid("Use a display name with 2–48 characters."));
    }
    let email = input
        .email
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    if email.is_none() && !first {
        return Err(Error::invalid("Enter an email address for this player."));
    }
    if email.is_some_and(|s| !valid_email(s)) {
        return Err(Error::invalid("Enter a valid email address."));
    }
    if input.password.chars().count() < 15
        || input.password.len() > 512
        || input.password.trim().is_empty()
    {
        return Err(Error::invalid(
            "Choose a password with at least 15 characters and at most 512 bytes.",
        ));
    }
    let role = if first { "admin" } else { "player" };
    let account = Account {
        id: Uuid::new_v4().to_string(),
        username: email.unwrap_or(name).to_string(),
        display_name: name.to_string(),
        email: email.map(str::to_owned),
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
    let mut tx = host.db.begin().await?;
    if let Some(hash) = invitation {
        // Recheck after password hashing. Revocation, replacement and competing
        // submissions must never allow the same invitation to create two accounts.
        let consumed = sqlx::query(
            "DELETE FROM player_invitations WHERE token_hash=? AND email=? AND expires_at>unixepoch()",
        )
        .bind(hash)
        .bind(&account.username)
        .execute(&mut *tx)
        .await?;
        if consumed.rows_affected() != 1 {
            return Err(inactive_invite());
        }
    }
    // The first-admin predicate and the write are one SQLite statement, even under a setup race.
    let row = sqlx::query(
        "INSERT INTO accounts(id,username,display_name,email,role,password_hash)
         SELECT ?,?,?,?,?,? WHERE ?=0 OR NOT EXISTS(SELECT 1 FROM accounts)
         ON CONFLICT(username) DO NOTHING",
    )
    .bind(&account.id)
    .bind(&account.username)
    .bind(&account.display_name)
    .bind(&account.email)
    .bind(role)
    .bind(hash)
    .bind(first)
    .execute(&mut *tx)
    .await?;
    if row.rows_affected() == 0 {
        return Err(Error::conflict(if first {
            "Setup is already complete. Please sign in."
        } else {
            "That email address is already in use."
        }));
    }
    if !first && invitation.is_none() {
        sqlx::query("DELETE FROM player_invitations WHERE email=?")
            .bind(&account.username)
            .execute(&mut *tx)
            .await?;
    }
    // The caller commits after inserting the session, if applicable.
    Ok((account, tx))
}

pub async fn setup(
    State(host): State<Host>,
    headers: HeaderMap,
    Json(input): Json<Registration>,
) -> Result<Response> {
    if !host.needs_setup().await? {
        return Err(Error::conflict(
            "Setup is already complete. Please sign in.",
        ));
    }
    let (account, tx) = register(&host, input, true, None).await?;
    sign_in(&host, account, &headers, tx).await
}

pub async fn create(
    State(host): State<Host>,
    Json(input): Json<Registration>,
) -> Result<(StatusCode, Json<Account>)> {
    let (account, tx) = register(&host, input, false, None).await?;
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(account)))
}

pub async fn list(State(host): State<Host>) -> Result<Json<Vec<Account>>> {
    Ok(Json(
        sqlx::query_as("SELECT id, username, display_name, email, role FROM accounts ORDER BY role,display_name COLLATE NOCASE,username")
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
            "The sign-in details are incorrect.".into(),
        )
    };
    if username.len() > 254 || input.password.len() > 512 {
        return Err(failed());
    }
    host.login_limiter.check(username)?;
    let found: Option<LoginRecord> = sqlx::query_as(
        "SELECT id,username,display_name,email,role,password_hash FROM accounts WHERE username=?",
    )
    .bind(username)
    .fetch_optional(&host.db)
    .await?;
    let hash = found.as_ref().map(|row| row.password_hash.clone());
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
    let account = found.ok_or_else(failed)?.account;
    host.login_limiter.clear(username);
    sign_in(&host, account, &headers, host.db.begin().await?).await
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

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InviteRequest {
    email: String,
    #[serde(rename = "replaceId")]
    replace_id: Option<String>,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Invitation {
    id: String,
    email: String,
    expires_at: i64,
}

pub async fn invite(
    State(host): State<Host>,
    Json(input): Json<InviteRequest>,
) -> Result<(StatusCode, Json<Value>)> {
    let email = input.email.trim();
    if !valid_email(email) {
        return Err(Error::invalid("Enter a valid email address."));
    }
    let mut bytes = [0u8; 32];
    OsRng.fill_bytes(&mut bytes);
    let token = hex::encode(bytes);
    let hash = hex::encode(Sha256::digest(&token));
    let mut tx = host.db.begin().await?;
    sqlx::query("DELETE FROM player_invitations WHERE expires_at<=unixepoch()")
        .execute(&mut *tx)
        .await?;
    if let Some(id) = input.replace_id {
        let deleted = sqlx::query(
            "DELETE FROM player_invitations WHERE id=? AND email=? AND expires_at>unixepoch()",
        )
        .bind(id)
        .bind(email)
        .execute(&mut *tx)
        .await?;
        if deleted.rows_affected() == 0 {
            return Err(stale_invitation());
        }
    }
    let invitation: Invitation = sqlx::query_as(
        "INSERT INTO player_invitations(id,email,token_hash,expires_at)
         SELECT ?,?,?,unixepoch()+172800 WHERE NOT EXISTS(SELECT 1 FROM accounts WHERE username=?)
         ON CONFLICT(email) DO NOTHING
         RETURNING id,email,expires_at*1000 AS expires_at",
    )
    .bind(Uuid::new_v4().to_string())
    .bind(email)
    .bind(hash)
    .bind(email)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| Error::conflict("That email already has an account or pending invitation. Check the player list before replacing a link."))?;
    tx.commit().await?;
    Ok((
        StatusCode::CREATED,
        Json(json!({"invitation": invitation, "token": token})),
    ))
}

pub async fn pending(State(host): State<Host>) -> Result<Json<Vec<Invitation>>> {
    Ok(Json(
        sqlx::query_as(
            "SELECT id,email,expires_at*1000 AS expires_at FROM player_invitations
         WHERE expires_at>unixepoch() ORDER BY email",
        )
        .fetch_all(&host.db)
        .await?,
    ))
}

fn stale_invitation() -> Error {
    Error::conflict("This invitation is no longer active. Check the updated player list.")
}

pub async fn revoke(State(host): State<Host>, Path(id): Path<String>) -> Result<StatusCode> {
    let deleted =
        sqlx::query("DELETE FROM player_invitations WHERE id=? AND expires_at>unixepoch()")
            .bind(id)
            .execute(&host.db)
            .await?;
    if deleted.rows_affected() == 0 {
        return Err(stale_invitation());
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InviteToken {
    token: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Acceptance {
    token: String,
    display_name: String,
    password: String,
}

fn inactive_invite() -> Error {
    Error(StatusCode::GONE, "This invitation is invalid, expired or already used. Sign in or ask the administrator for a new link.".into())
}

async fn invited_email(host: &Host, token: &str) -> Result<(String, String)> {
    if token.len() != 64 {
        return Err(inactive_invite());
    }
    let hash = hex::encode(Sha256::digest(token));
    let email = sqlx::query_scalar(
        "SELECT email FROM player_invitations WHERE token_hash=? AND expires_at>unixepoch()",
    )
    .bind(&hash)
    .fetch_optional(&host.db)
    .await?
    .ok_or_else(inactive_invite)?;
    Ok((email, hash))
}

pub async fn preview(
    State(host): State<Host>,
    Json(input): Json<InviteToken>,
) -> Result<Json<Value>> {
    let (email, _) = invited_email(&host, &input.token).await?;
    Ok(Json(json!({"email":email})))
}

pub async fn accept(
    State(host): State<Host>,
    headers: HeaderMap,
    Json(input): Json<Acceptance>,
) -> Result<Response> {
    if current(&host, &headers).await?.is_some() {
        return Err(Error::conflict(
            "Sign out before accepting this invitation.",
        ));
    }
    let (email, hash) = invited_email(&host, &input.token).await?;
    let registration = Registration {
        display_name: input.display_name,
        email: Some(email),
        password: input.password,
    };
    let (account, tx) = register(&host, registration, false, Some(&hash)).await?;
    sign_in(&host, account, &headers, tx).await
}
