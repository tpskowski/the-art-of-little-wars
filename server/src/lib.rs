mod accounts;
mod error;
mod packages;
mod releases;
mod rosters;

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Request, State},
    http::{HeaderValue, Method, StatusCode, header},
    middleware::{self, Next},
    response::Response,
    routing::{get, post, put},
};
use error::{Error, Result};
use serde_json::{Value, json};
use sqlx::{
    SqlitePool,
    sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions},
};
use std::{
    path::PathBuf,
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::sync::{Mutex, Semaphore};
use tower_http::services::ServeDir;

#[derive(Clone)]
pub struct Config {
    pub data_dir: PathBuf,
    pub client_dir: PathBuf,
    pub secure_cookie: bool,
    pub session_seconds: u32,
}

#[derive(Clone)]
pub struct Host {
    db: SqlitePool,
    config: Config,
    // Serializes publication/removal on disk with registry transitions.
    install_lock: Arc<Mutex<()>>,
    password_slots: Arc<Semaphore>,
    login_limiter: accounts::LoginLimiter,
}

fn millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

impl Host {
    pub async fn open(config: Config) -> std::result::Result<Self, Box<dyn std::error::Error>> {
        tokio::fs::create_dir_all(config.data_dir.join("modules")).await?;
        if tokio::fs::try_exists(&config.client_dir).await? {
            let data = tokio::fs::canonicalize(&config.data_dir).await?;
            let public = tokio::fs::canonicalize(&config.client_dir).await?;
            if data.starts_with(&public) || public.starts_with(&data) {
                return Err(
                    "LW_DATA_DIR and LW_CLIENT_DIR must be separate, non-overlapping directories."
                        .into(),
                );
            }
        }
        let opts = SqliteConnectOptions::new()
            .filename(config.data_dir.join("library.sqlite"))
            .create_if_missing(true)
            .foreign_keys(true)
            .journal_mode(SqliteJournalMode::Wal)
            .busy_timeout(Duration::from_secs(10));
        let db = SqlitePoolOptions::new()
            .max_connections(6)
            .connect_with(opts)
            .await?;
        sqlx::migrate!().run(&db).await?;
        Ok(Self {
            db,
            config,
            install_lock: Default::default(),
            password_slots: Arc::new(Semaphore::new(3)),
            login_limiter: Default::default(),
        })
    }

    pub async fn close(&self) {
        self.db.close().await
    }

    pub fn router(&self) -> Router {
        let admin = Router::new()
            .route("/accounts", get(accounts::list).post(accounts::create))
            .route(
                "/releases",
                get(releases::list)
                    .post(releases::install)
                    .layer(DefaultBodyLimit::max(packages::ARCHIVE_LIMIT)),
            )
            .route(
                "/releases/{digest}",
                put(releases::change).delete(releases::remove),
            )
            .route_layer(middleware::from_fn(accounts::admin_only));
        let protected = Router::new()
            .nest("/admin", admin)
            .route("/systems", get(releases::systems))
            .route("/assets/{digest}/{*path}", get(releases::asset))
            .route("/rosters", get(rosters::list).post(rosters::create))
            .route(
                "/rosters/{id}",
                get(rosters::open)
                    .put(rosters::save)
                    .patch(rosters::archive),
            )
            .route("/rosters/{id}/history", get(rosters::history))
            .route("/rosters/{id}/restore", post(rosters::restore))
            .route("/rosters/{id}/backup", get(rosters::backup))
            .route_layer(middleware::from_fn_with_state(
                self.clone(),
                accounts::require_session,
            ));
        let api = Router::new()
            .route("/health", get(health))
            .route("/session", get(accounts::session))
            .route("/setup", post(accounts::setup))
            .route("/login", post(accounts::login))
            .route("/logout", post(accounts::logout))
            .merge(protected)
            .fallback(|| async { Error::missing() })
            .layer(DefaultBodyLimit::max(2 * 1024 * 1024))
            .layer(middleware::from_fn(api_guard));
        Router::new()
            .nest("/api/v1", api)
            .fallback_service(ServeDir::new(&self.config.client_dir))
            .layer(middleware::from_fn(headers))
            .with_state(self.clone())
    }
}

async fn health(State(host): State<Host>) -> Result<Json<Value>> {
    sqlx::query("SELECT 1").execute(&host.db).await?;
    Ok(Json(json!({ "status": "ok", "hostApi": 1 })))
}

// Mutations require a same-origin script. No CORS permissions are granted.
async fn api_guard(request: Request, next: Next) -> Result<Response> {
    if !matches!(*request.method(), Method::GET | Method::HEAD) {
        let h = request.headers();
        if h.get("x-little-wars").is_none_or(|v| v != "1")
            || h.get("sec-fetch-site")
                .is_some_and(|v| v != "same-origin" && v != "none")
        {
            return Err(Error(
                StatusCode::FORBIDDEN,
                "This request needs to come from the application.".into(),
            ));
        }
    }
    let mut response = next.run(request).await;
    response
        .headers_mut()
        .entry(header::CACHE_CONTROL)
        .or_insert(HeaderValue::from_static("private, no-store"));
    Ok(response)
}

async fn headers(mut request: Request, next: Next) -> Response {
    let path = request.uri().path();
    let bundled = path.starts_with("/assets/");
    let unversioned = !bundled && !path.starts_with("/api/v1/");
    if unversioned {
        // A release ZIP has reproducible timestamps. ServeDir would otherwise
        // return 304 for an old index that points at a removed JS bundle.
        request.headers_mut().remove(header::IF_MODIFIED_SINCE);
    }
    let mut response = next.run(request).await;
    let ok = response.status() == StatusCode::OK;
    let h = response.headers_mut();
    if unversioned {
        h.remove(header::LAST_MODIFIED);
        h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    } else if bundled && ok {
        // Vite includes a content hash in each of these filenames.
        h.insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("public, max-age=31536000, immutable"),
        );
    }
    h.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    h.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("same-origin"),
    );
    h.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
    h.entry(header::CONTENT_SECURITY_POLICY).or_insert(HeaderValue::from_static(
        "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
    ));
    response
}
