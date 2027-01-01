use axum::{
    Router,
    body::{Body, to_bytes},
    http::{HeaderMap, Request, header},
};
use little_wars::{Config, Host};
use serde_json::{Value, json};
use std::time::Duration;
use tempfile::TempDir;
use tower::ServiceExt;

#[tokio::test]
async fn local_and_container_migration_endings_preserve_existing_libraries() {
    use sha2::{Digest, Sha384};
    use sqlx::{Connection, SqliteConnection, migrate::MigrateError};
    let dir = TempDir::new().unwrap();
    let config = Config {
        data_dir: dir.path().join("data"),
        client_dir: dir.path().join("client"),
        secure_cookie: false,
        session_seconds: 3600,
    };
    open(&dir, 3600).await.close().await;
    let opts =
        sqlx::sqlite::SqliteConnectOptions::new().filename(config.data_dir.join("library.sqlite"));
    let mut db = SqliteConnection::connect_with(&opts).await.unwrap();
    for ending in ["\r\n", "\n"] {
        for (version, sql) in [
            (5, include_str!("../migrations/0005_install_updates.sql")),
            (6, include_str!("../migrations/0006_version_epoch.sql")),
        ] {
            let body = sql.trim_end_matches(['\r', '\n']);
            let checksum = Sha384::digest(format!("{body}{ending}")).to_vec();
            sqlx::query("UPDATE _sqlx_migrations SET checksum=? WHERE version=?")
                .bind(checksum)
                .bind(version)
                .execute(&mut db)
                .await
                .unwrap();
        }
        let checksums = "SELECT checksum FROM _sqlx_migrations ORDER BY version";
        let before: Vec<Vec<u8>> = sqlx::query_scalar(checksums)
            .fetch_all(&mut db)
            .await
            .unwrap();
        Host::open(config.clone()).await.unwrap().close().await;
        let after: Vec<Vec<u8>> = sqlx::query_scalar(checksums)
            .fetch_all(&mut db)
            .await
            .unwrap();
        assert_eq!(before, after);
    }
    sqlx::query("UPDATE _sqlx_migrations SET checksum=zeroblob(48) WHERE version=5")
        .execute(&mut db)
        .await
        .unwrap();
    let err = Host::open(config).await.err().unwrap();
    assert!(matches!(
        err.downcast_ref(),
        Some(MigrateError::VersionMismatch(5))
    ));
}

#[tokio::test]
async fn account_migration_keeps_existing_sign_in_names() {
    use sqlx::{Connection, SqliteConnection};
    let mut db = SqliteConnection::connect("sqlite::memory:").await.unwrap();
    sqlx::raw_sql(include_str!("../migrations/0001_host.sql"))
        .execute(&mut db)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO accounts(id,username,password_hash,role) VALUES('a','Sam','old','player')",
    )
    .execute(&mut db)
    .await
    .unwrap();
    sqlx::raw_sql(include_str!("../migrations/0008_account_names.sql"))
        .execute(&mut db)
        .await
        .unwrap();
    let row: (String, Option<String>, String) = sqlx::query_as(
        "SELECT display_name,email,password_hash FROM accounts WHERE username='sam' AND id='a'",
    )
    .fetch_one(&mut db)
    .await
    .unwrap();
    assert_eq!(row, ("Sam".into(), None, "old".into()));
}

#[tokio::test]
async fn package_source_migration_preserves_release_access_and_roster_pins() {
    use sqlx::{Connection, SqliteConnection};
    let mut db = SqliteConnection::connect("sqlite::memory:").await.unwrap();
    sqlx::raw_sql(include_str!("../migrations/0001_host.sql"))
        .execute(&mut db)
        .await
        .unwrap();
    sqlx::raw_sql(
        "INSERT INTO accounts(id,username,password_hash,role) VALUES('a','user','hash','player');
         INSERT INTO releases(digest,system_id,version,manifest,inventory,enabled,is_default) VALUES
         ('old','test','1.0.0','{}','{}',1,0),
         ('active','test','2.0.0','{}','{}',1,1),
         ('off','test','3.0.0','{}','{}',0,0);
         INSERT INTO rosters(id,owner_id,release_digest,revision,summary,updated_at)
         VALUES('r','a','old',1,'{}',1);
         INSERT INTO revisions(roster_id,revision,document_schema,document,summary,saved_at)
         VALUES('r',1,1,'{\"text\":\"kept\"}','{}',1);",
    )
    .execute(&mut db)
    .await
    .unwrap();
    sqlx::raw_sql(include_str!("../migrations/0002_package_sources.sql"))
        .execute(&mut db)
        .await
        .unwrap();
    sqlx::raw_sql(include_str!("../migrations/0003_list_updates.sql"))
        .execute(&mut db)
        .await
        .unwrap();
    let text: String = sqlx::query_scalar(
        "SELECT json_extract(document, '$.text') FROM revisions WHERE roster_id='r' AND migration IS NULL",
    )
    .fetch_one(&mut db)
    .await
    .unwrap();
    assert_eq!(text, "kept");
    let states: Vec<(String, bool)> = sqlx::query_as(
        "SELECT digest,enabled FROM releases WHERE source_url IS NULL AND source_file IS NULL ORDER BY version",
    )
    .fetch_all(&mut db)
    .await
    .unwrap();
    assert_eq!(
        states,
        [
            ("old".into(), true),
            ("active".into(), true),
            ("off".into(), false)
        ]
    );
    let pin: String = sqlx::query_scalar("SELECT release_digest FROM rosters WHERE id='r'")
        .fetch_one(&mut db)
        .await
        .unwrap();
    assert_eq!(pin, "old");
}

#[tokio::test]
async fn private_storage_cannot_be_served_as_client_assets() {
    let dir = TempDir::new().unwrap();
    let host = Host::open(Config {
        data_dir: dir.path().join("private"),
        client_dir: dir.path().into(),
        secure_cookie: false,
        session_seconds: 100,
    })
    .await;
    assert!(host.is_err());
    assert!(!dir.path().join("private/library.sqlite").exists());
}

fn credentials(name: &str) -> Value {
    json!({"username":name,"password":"test passphrase"})
}

#[tokio::test]
async fn system_bookmarks_serve_the_client_without_masking_missing_assets_or_api_routes() {
    let dir = TempDir::new().unwrap();
    let public = dir.path().join("client");
    std::fs::create_dir(&public).unwrap();
    std::fs::write(public.join("index.html"), "<main>Library</main>").unwrap();
    let app = open(&dir, 3600).await.router();
    for path in [
        "/battlefleet-gothic",
        "/old-world?archive",
        "/a?list=123",
        "/assets",
    ] {
        let response = app
            .clone()
            .oneshot(Request::get(path).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), 200, "{path}");
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        assert_eq!(
            to_bytes(response.into_body(), 1024).await.unwrap(),
            "<main>Library</main>"
        );
    }
    let response = app
        .clone()
        .oneshot(
            Request::get("/old-world/?archive")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), 308);
    assert_eq!(response.headers()[header::LOCATION], "../old-world?archive");
    for path in [
        "/-bad",
        "/bad-",
        "/missing.js",
        "/assets/missing",
        "/api/v1/missing",
        "/foo/bar",
    ] {
        let response = app
            .clone()
            .oneshot(Request::get(path).body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), 404, "{path}");
    }
}

async fn open(dir: &TempDir, seconds: u32) -> Host {
    Host::open(Config {
        data_dir: dir.path().join("data"),
        client_dir: dir.path().join("client"),
        secure_cookie: true,
        session_seconds: seconds,
    })
    .await
    .unwrap()
}

async fn call(
    app: &Router,
    method: &str,
    path: &str,
    cookie: &str,
    data: Value,
) -> (u16, HeaderMap, Value) {
    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .method(method)
                .uri(format!("/api/v1/{path}"))
                .header("x-little-wars", "1")
                .header(header::CONTENT_TYPE, "application/json")
                .header(header::COOKIE, cookie)
                .body(Body::from(data.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let (parts, body) = response.into_parts();
    let bytes = to_bytes(body, usize::MAX).await.unwrap();
    let parsed = serde_json::from_slice(&bytes)
        .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into()));
    (parts.status.as_u16(), parts.headers, parsed)
}

fn cookie(headers: &HeaderMap) -> &str {
    headers[header::SET_COOKIE]
        .to_str()
        .unwrap()
        .split(';')
        .next()
        .unwrap()
}

#[tokio::test]
async fn empty_host_first_admin_race_and_restart() {
    let dir = TempDir::new().unwrap();
    let host = open(&dir, 3600).await;
    let app = host.router();
    assert_eq!(
        call(&app, "GET", "health", "", Value::Null).await.2["status"],
        "ok"
    );
    assert_eq!(
        call(&app, "GET", "session", "", Value::Null).await.2["needsSetup"],
        true
    );
    assert_eq!(call(&app, "GET", "rosters", "", Value::Null).await.0, 401);
    assert_eq!(
        call(
            &app,
            "POST",
            "setup",
            "",
            json!({"username":"admin","password":"x".repeat(14)})
        )
        .await
        .0,
        422
    );
    let (a, b) = tokio::join!(
        call(&app, "POST", "setup", "", credentials("first")),
        call(&app, "POST", "setup", "", credentials("second"))
    );
    let (ok, failure) = if a.0 == 200 { (a, b) } else { (b, a) };
    assert_eq!((ok.0, failure.0), (200, 409), "{ok:?}, {failure:?}");
    assert_eq!(ok.2["role"], "admin");
    assert_eq!(ok.2["displayName"], ok.2["username"]);
    assert!(ok.2["email"].is_null());
    let set = ok.1[header::SET_COOKIE].to_str().unwrap();
    for attr in ["HttpOnly", "SameSite=Strict", "Secure", "Max-Age=3600"] {
        assert!(set.contains(attr));
    }
    let admin = cookie(&ok.1);
    for path in ["systems", "rosters", "admin/releases"] {
        let result = call(&app, "GET", path, admin, Value::Null).await;
        assert_eq!(result.2, json!([]));
        assert_eq!(result.1[header::CACHE_CONTROL], "private, no-store");
    }
    host.close().await;
    let host = open(&dir, 3600).await;
    let app = host.router();
    let state = call(&app, "GET", "session", admin, Value::Null).await.2;
    assert_eq!(state["needsSetup"], false);
    assert_eq!(state["account"], ok.2);
    assert_eq!(
        call(&app, "GET", "admin/accounts", admin, Value::Null)
            .await
            .2,
        json!([ok.2])
    );
    host.close().await;
}

#[tokio::test]
async fn roles_session_rotation_expiration_and_logout() {
    let dir = TempDir::new().unwrap();
    let host = open(&dir, 3600).await;
    let app = host.router();
    let (_, h, _) = call(&app, "POST", "setup", "", credentials("admin")).await;
    let admin = cookie(&h);
    let mut registration = credentials("River Song");
    assert_eq!(
        call(&app, "POST", "admin/accounts", admin, registration.clone())
            .await
            .0,
        422
    );
    registration["email"] = json!("two@@example.org");
    assert_eq!(
        call(&app, "POST", "admin/accounts", admin, registration.clone())
            .await
            .0,
        422
    );
    registration["email"] = json!("Player@example.org");
    let mut other = registration.clone();
    other["role"] = json!("admin");
    assert_eq!(
        call(&app, "POST", "admin/accounts", admin, other).await.0,
        422
    );
    let (code, _, player) = call(&app, "POST", "admin/accounts", admin, registration.clone()).await;
    assert_eq!(code, 201);
    assert_eq!(player["role"], "player");
    assert_eq!(player["displayName"], "River Song");
    assert_eq!(player["email"], "Player@example.org");
    registration["email"] = json!("PLAYER@example.org");
    assert_eq!(
        call(&app, "POST", "admin/accounts", admin, registration)
            .await
            .0,
        409
    );
    assert_eq!(
        call(
            &app,
            "POST",
            "login",
            "",
            json!({"username":"Player@example.org","password":"wrong"})
        )
        .await
        .0,
        401
    );
    let (code, h, account) = call(
        &app,
        "POST",
        "login",
        admin,
        credentials("player@example.org"),
    )
    .await;
    assert_eq!(code, 200);
    assert_eq!(account, player);
    let auth = cookie(&h);
    assert_ne!(auth, admin);
    assert_eq!(
        call(&app, "GET", "rosters", admin, Value::Null).await.0,
        401
    );
    assert_eq!(call(&app, "GET", "rosters", auth, Value::Null).await.0, 200);
    for (method, path) in [
        ("GET", "admin/accounts"),
        ("POST", "admin/releases"),
        ("DELETE", "admin/releases/abc"),
    ] {
        assert_eq!(call(&app, method, path, auth, Value::Null).await.0, 403);
    }
    let mismatch = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/v1/rosters")
                .header(header::COOKIE, auth)
                .header("x-account-id", "different")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(mismatch.status(), 401);
    assert_eq!(call(&app, "POST", "logout", auth, Value::Null).await.0, 204);
    assert_eq!(call(&app, "GET", "rosters", auth, Value::Null).await.0, 401);
    host.close().await;
    let host = open(&dir, 1).await;
    let app = host.router();
    let (code, h, _) = call(&app, "POST", "login", "", credentials("player@example.org")).await;
    assert_eq!(code, 200);
    tokio::time::sleep(Duration::from_millis(1100)).await;
    assert_eq!(
        call(&app, "GET", "rosters", cookie(&h), Value::Null)
            .await
            .0,
        401
    );
    host.close().await;
}

#[tokio::test]
async fn cross_site_mutations_and_missing_script_header_are_rejected() {
    let dir = TempDir::new().unwrap();
    let host = open(&dir, 3600).await;
    let app = host.router();
    for guarded in [false, true] {
        let mut req = Request::post("/api/v1/setup");
        if guarded {
            req = req
                .header("x-little-wars", "1")
                .header("sec-fetch-site", "cross-site");
        }
        let response = app
            .clone()
            .oneshot(req.body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), 403);
    }
    assert!(host.needs_setup().await.unwrap());
    host.close().await;
}
