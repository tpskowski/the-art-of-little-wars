use little_wars::{Config, Host};
use std::{
    env,
    io::{self, IsTerminal, Read},
    net::{Ipv4Addr, Ipv6Addr, SocketAddr},
    path::PathBuf,
    time::Duration,
};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

async fn shutdown(desktop: bool) {
    if desktop {
        // The tray owns the only writer to this pipe. Closing it also handles
        // an unexpected launcher exit without exposing a network shutdown API.
        let _ = tokio::task::spawn_blocking(|| {
            let mut line = String::new();
            std::io::stdin().read_line(&mut line)
        })
        .await;
    } else {
        #[cfg(unix)]
        {
            use tokio::signal::unix::{SignalKind, signal};
            let mut terminate = signal(SignalKind::terminate()).expect("Cannot listen for SIGTERM");
            tokio::select! {
                _ = terminate.recv() => {},
                _ = tokio::signal::ctrl_c() => {},
            }
        }
        #[cfg(not(unix))]
        let _ = tokio::signal::ctrl_c().await;
    }
}

async fn healthcheck(mut addr: SocketAddr) -> Result<()> {
    if addr.ip().is_unspecified() {
        addr.set_ip(if addr.is_ipv4() {
            Ipv4Addr::LOCALHOST.into()
        } else {
            Ipv6Addr::LOCALHOST.into()
        });
    }
    let response = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(3))
        .build()?
        .get(format!("http://{addr}/api/v1/health"))
        .send()
        .await?;
    if response.status() != reqwest::StatusCode::OK
        || serde_json::from_slice::<serde_json::Value>(&response.bytes().await?)?["status"] != "ok"
    {
        return Err("ALW health check failed.".into());
    }
    Ok(())
}

fn read_password() -> Result<String> {
    let input = io::stdin();
    if input.is_terminal() {
        return Err("Refusing to echo a password. Pipe it on stdin without a TTY.".into());
    }
    // Bound input even from a broken pipe producer. Accept one optional LF or CRLF.
    let mut password = String::new();
    input.take(512 + 3).read_to_string(&mut password)?;
    if password.ends_with('\n') {
        password.pop();
        if password.ends_with('\r') {
            password.pop();
        }
    }
    if password.contains(['\r', '\n']) {
        return Err("Supply one password line on stdin.".into());
    }
    Ok(password)
}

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

fn main() -> Result<()> {
    if env::args().nth(1).as_deref() == Some("--migration-worker") {
        std::process::exit(if little_wars::worker::main() { 0 } else { 1 });
    }
    serve()
}

#[tokio::main]
async fn serve() -> Result<()> {
    let mut args = env::args().skip(1);
    let mode = args.next();
    if mode.as_deref() == Some("backup") {
        let data = env::var_os("LW_DATA_DIR")
            .map(PathBuf::from)
            .or_else(|| default_dir(false));
        std::process::exit(little_wars::backup::cli(args, data).await);
    }
    if mode.as_deref() == Some("--version") && args.next().is_none() {
        println!(
            "little-wars {} ({})",
            env!("CARGO_PKG_VERSION"),
            env!("ALW_BUILD_REVISION")
        );
        return Ok(());
    }
    let desktop = mode.as_deref() == Some("--desktop");
    let mut admin = None;
    let demo = match mode.as_deref() {
        Some("--desktop" | "--healthcheck") => None,
        Some("--init-admin") => {
            admin = Some(args.next().ok_or("Expected --init-admin USERNAME")?);
            None
        }
        Some("--demo") => Some(PathBuf::from(
            args.next().ok_or("Expected --demo path/to/game.lwmod")?,
        )),
        Some("--help" | "-h") => {
            println!(
                "little-wars [--demo path/to/game.lwmod | --desktop | --init-admin USERNAME | --healthcheck]\n\
                 little-wars --version | backup --help\n\
                 Desktop mode stops on stdin close.\n\
                 --init-admin creates the first administrator with a password piped on stdin (no TTY).\n\
                 --healthcheck probes the running server at LW_ADDR.\n\
                 Configure with LW_ADDR, LW_DATA_DIR, LW_CLIENT_DIR, LW_SESSION_SECONDS, LW_SECURE_COOKIE and LW_LOCAL_PACKAGE_ORIGIN."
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
    if mode.as_deref() == Some("--healthcheck") {
        return healthcheck(addr).await;
    }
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
    // Detect another desktop instance before touching its library. For the
    // regular host, keep the first-run check before any non-loopback bind.
    let desktop_listener = if desktop {
        if !addr.ip().is_loopback() {
            return Err("Desktop mode requires a loopback address.".into());
        }
        Some(tokio::net::TcpListener::bind(addr).await?)
    } else {
        None
    };
    let host = Host::open(config).await?;
    if let Some(username) = admin {
        let result = if host.needs_setup().await? {
            host.init_admin(username, read_password()?).await
        } else {
            Err("Setup is already complete. Please sign in.".into())
        };
        host.close().await;
        result?;
        println!("First administrator created.");
        return Ok(());
    }
    if !addr.ip().is_loopback() && host.needs_setup().await? {
        return Err(
            "Create the first administrator with --init-admin USERNAME or on a loopback address before enabling remote access."
                .into(),
        );
    }
    let listener = match desktop_listener {
        Some(listener) => listener,
        None => tokio::net::TcpListener::bind(addr).await?,
    };
    if let Some(path) = demo {
        host.seed_demo(&path).await?;
    }
    println!(
        "The Art of Little Wars · http://{}/",
        listener.local_addr()?
    );
    axum::serve(listener, host.router())
        .with_graceful_shutdown(shutdown(desktop))
        .await?;
    host.close().await;
    Ok(())
}
