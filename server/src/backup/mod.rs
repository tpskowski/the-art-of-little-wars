//! Shared entry points for offline maintenance, the live host and the admin API.
mod archive;
mod catalog;
mod cli;
mod crypto;
mod library;
mod switch;
#[cfg(test)]
mod tests;
mod web;
pub use cli::cli;
pub(crate) use web::{action, dashboard};

use crate::Host;
use anyhow::{Context, Result, anyhow, bail, ensure};
use catalog::{Settings, Store};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
};
use tempfile::NamedTempFile;
use uuid::Uuid;

const APP: &str = "the-art-of-little-wars";
const CONTROL: &str = ".alw-control";
const VERSION: &str = env!("CARGO_PKG_VERSION");
const BUILD: &str = env!("ALW_BUILD_REVISION");

// A failure after atomic publication must still identify the local point.
#[derive(Debug)]
struct Retained(String);

impl std::fmt::Display for Retained {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Local backup {} retained", self.0)
    }
}

fn retained(err: &anyhow::Error) -> Option<&str> {
    err.downcast_ref::<Retained>().map(|r| r.0.as_str())
}

fn new_id() -> String {
    Uuid::new_v4().to_string()
}
fn valid_id(id: &str) -> bool {
    Uuid::parse_str(id).is_ok_and(|v| v.to_string() == id)
}
fn hex_digest(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

fn hash_file(path: &Path) -> Result<String> {
    let mut hash = Sha256::new();
    io::copy(&mut File::open(path)?, &mut hash)?;
    Ok(hex::encode(hash.finalize()))
}

fn private_dir(path: &Path) -> Result<()> {
    let mut builder = fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.recursive(true).create(path)?;
    ensure!(
        path.symlink_metadata()?.is_dir(),
        "Expected a real directory"
    );
    Ok(())
}

fn private_file(path: &Path) -> Result<File> {
    let mut opts = File::options();
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    Ok(opts.write(true).read(true).create_new(true).open(path)?)
}

fn sync_dir(path: &Path) -> Result<()> {
    #[cfg(unix)]
    File::open(path)?.sync_all()?;
    #[cfg(not(unix))]
    let _ = path;
    Ok(())
}

fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T> {
    Ok(serde_json::from_reader(File::open(path)?)?)
}

fn write_json(path: &Path, data: &impl Serialize) -> Result<()> {
    let dir = path.parent().unwrap();
    let mut tmp = NamedTempFile::new_in(dir)?;
    serde_json::to_writer(&mut tmp, data)?;
    tmp.flush()?;
    tmp.as_file().sync_all()?;
    tmp.persist(path)?;
    sync_dir(dir)
}

fn lock(dir: &Path, name: &str) -> Result<File> {
    private_dir(dir)?;
    let file = File::options()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(dir.join(name))?;
    match file.try_lock() {
        Ok(()) => {}
        Err(fs::TryLockError::WouldBlock) => return Err(Busy(name.to_owned()).into()),
        Err(fs::TryLockError::Error(err)) => return Err(err.into()),
    }
    Ok(file)
}

#[derive(Debug)]
struct Busy(String);

impl std::fmt::Display for Busy {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "Busy: {}. Stop conflicting operations and retry.",
            self.0
        )
    }
}
impl std::error::Error for Busy {}

pub(crate) fn operation(root: &Path) -> Result<File> {
    lock(&root.join(CONTROL), "operation.lock")
}

fn exclusive(root: &Path) -> Result<File> {
    lock(&root.join(CONTROL), "server.lock")
        .context("Stop the ALW server before replacement or rollback")
}

pub(crate) fn startup(root: &Path) -> Result<(File, File)> {
    let service = exclusive(root)?;
    let guard = operation(root)?;
    if switch::recover(root)? {
        eprintln!("Reverted an interrupted library switch.");
    }
    ensure!(
        !switch::incomplete(root)?,
        "Incomplete recovery destination. Retry the restore before starting ALW."
    );
    Ok((service, guard))
}

fn scratch(root: &Path) -> Result<tempfile::TempDir> {
    let work = root.join(CONTROL).join("work");
    private_dir(&work)?;
    // Only the operation lock holder uses this dedicated private staging area.
    for item in fs::read_dir(&work)? {
        let item = item?;
        if item.file_type()?.is_dir() && item.file_name().to_string_lossy().starts_with("stage-") {
            fs::remove_dir_all(item.path())?;
        }
    }
    Ok(tempfile::Builder::new()
        .prefix("stage-")
        .tempdir_in(&work)?)
}

fn record(root: &Path, command: &str, state: &str, detail: Value) -> Result<()> {
    write_json(
        &root.join(CONTROL).join("last.json"),
        &json!({
            "command":command,"state":state,"at":crate::millis(),"detail":detail
        }),
    )
}

async fn tracked(
    root: &Path,
    command: &str,
    job: impl Future<Output = Result<Value>>,
) -> Result<Value> {
    record(root, command, "pending", Value::Null)?;
    let result = job.await;
    match &result {
        Ok(value) => record(
            root,
            command,
            "ok",
            json!({"id":value["id"],"rollbackId":value["rollbackId"]}),
        )?,
        Err(e) => record(
            root,
            command,
            "failed",
            json!({"error":format!("{e:#}"),"retainedId":retained(e)}),
        )?,
    }
    result
}

// Called under the same cross-process lock as promotion and migration.
pub(crate) async fn before_system_update(host: &Host) -> crate::error::Result<()> {
    let root = host.config.data_dir.clone();
    let runtime = tokio::runtime::Handle::current();
    tokio::task::spawn_blocking(move || -> Result<()> {
        let settings = Settings::load(&root)?;
        if settings.before_system_update {
            runtime.block_on(tracked(&root, "system", async {
                Store::open(&root, settings, None)?.create("system").await
            }))?;
        }
        Ok(())
    })
    .await?
    .map_err(|e| {
        eprintln!("Pre-update backup failed: {e:#}");
        crate::error::Error::conflict(
            "Could not verify a pre-update backup. Check Administration → Backups.",
        )
    })
}
