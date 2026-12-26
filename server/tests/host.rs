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
    json!({"username":name,"password":"a test passphrase"})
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
            json!({"username":"admin","password":"short"})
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
    let mut other = credentials("Player");
    other["role"] = json!("admin");
    assert_eq!(
        call(&app, "POST", "admin/accounts", admin, other).await.0,
        422
    );
    let (code, _, player) =
        call(&app, "POST", "admin/accounts", admin, credentials("Player")).await;
    assert_eq!(code, 201);
    assert_eq!(player["role"], "player");
    assert_eq!(
        call(&app, "POST", "admin/accounts", admin, credentials("PLAYER"))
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
            json!({"username":"Player","password":"wrong"})
        )
        .await
        .0,
        401
    );
    let (code, h, account) = call(&app, "POST", "login", admin, credentials("player")).await;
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
    let (code, h, _) = call(&app, "POST", "login", "", credentials("player")).await;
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
