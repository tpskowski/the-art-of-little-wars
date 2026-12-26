use little_wars::{Config, Host};
use std::{env, net::SocketAddr, path::PathBuf};

fn default_dir(demo: bool) -> Option<PathBuf> {
    let base = env::var_os("LOCALAPPDATA")
        .or_else(|| env::var_os("XDG_DATA_HOME"))
        .map(PathBuf::from)
        .or_else(|| env::home_dir().map(|p| p.join(".local/share")))?;
    Some(base.join(if demo {
        "the-art-of-little-wars-demo"
    } else {
        "the-art-of-little-wars"
    }))
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = env::args().skip(1);
    let demo = match args.next().as_deref() {
        Some("--demo") => Some(PathBuf::from(
            args.next().ok_or("Expected --demo path/to/game.lwmod")?,
        )),
        Some("--help" | "-h") => {
            println!(
                "little-wars [--demo path/to/game.lwmod]\nConfigure with LW_ADDR, LW_DATA_DIR, LW_CLIENT_DIR, LW_SECURE_COOKIE and LW_SESSION_SECONDS."
            );
            return Ok(());
        }
        Some(_) => return Err("Unknown argument. Try --help.".into()),
        None => None,
    };
    if args.next().is_some() {
        return Err("Unexpected arguments. Try --help.".into());
    }
    let addr: SocketAddr = env::var("LW_ADDR")
        .unwrap_or_else(|_| "127.0.0.1:4370".into())
        .parse()?;
    let session_seconds = env::var("LW_SESSION_SECONDS")
        .unwrap_or_else(|_| "604800".into())
        .parse::<u32>()?;
    if session_seconds == 0 {
        return Err("LW_SESSION_SECONDS must be positive.".into());
    }
    let config = Config {
        data_dir: env::var_os("LW_DATA_DIR")
            .map(PathBuf::from)
            .or_else(|| default_dir(demo.is_some()))
            .ok_or("Set LW_DATA_DIR to a writable directory.")?,
        client_dir: env::var_os("LW_CLIENT_DIR")
            .map_or_else(|| PathBuf::from("client/dist"), PathBuf::from),
        secure_cookie: matches!(env::var("LW_SECURE_COOKIE").as_deref(), Ok("1" | "true")),
        session_seconds,
    };
    if !config.client_dir.join("index.html").is_file() {
        eprintln!(
            "Client assets not found. Run npm run build:client or use the Vite development server."
        );
    }
    println!("Data directory: {}", config.data_dir.display());
    let host = Host::open(config).await?;
    if !addr.ip().is_loopback() && host.needs_setup().await? {
        return Err(
            "Create the first administrator on a loopback address before enabling remote access."
                .into(),
        );
    }
    let listener = tokio::net::TcpListener::bind(addr).await?;
    if let Some(path) = demo {
        host.seed_demo(&path).await?;
    }
    println!(
        "The Art of Little Wars · http://{}/",
        listener.local_addr()?
    );
    axum::serve(listener, host.router())
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    host.close().await;
    Ok(())
}
