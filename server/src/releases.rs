use crate::{
    Host,
    error::{Error, Result},
    packages::{self, Inventory, Manifest, Staged},
};
use axum::{
    Json,
    body::Bytes,
    extract::{Path, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize};
use sqlx::{SqliteConnection, types::Json as DbJson};
use std::{
    fs,
    path::{Path as FsPath, PathBuf},
};
use tokio::task;

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
struct RegistryRow {
    digest: String,
    manifest: DbJson<Manifest>,
    enabled: bool,
    is_default: bool,
    installed_at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Release {
    #[serde(flatten)]
    row: RegistryRow,
    available: bool,
    asset_base: String,
}

impl Host {
    fn module_root(&self) -> PathBuf {
        self.config.data_dir.join("modules")
    }

    pub(crate) async fn available(&self, digest: &str, manifest: &Manifest) -> bool {
        let base = self.module_root().join(digest);
        for path in [
            &manifest.rules,
            &manifest.catalog,
            &manifest.ui,
            &manifest.styles,
        ] {
            if !tokio::fs::metadata(base.join(path))
                .await
                .is_ok_and(|m| m.is_file())
            {
                return false;
            }
        }
        true
    }

    async fn describe(&self, row: RegistryRow) -> Release {
        let available = self.available(&row.digest, &row.manifest).await;
        let asset_base = format!("assets/{}/", row.digest);
        Release {
            row,
            available,
            asset_base,
        }
    }

    async fn registry(&self, all: bool) -> Result<Json<Vec<Release>>> {
        let rows = sqlx::query_as::<_, RegistryRow>(
            "SELECT * FROM releases WHERE enabled OR ?
             ORDER BY system_id, is_default DESC, installed_at DESC, version DESC",
        )
        .bind(all)
        .fetch_all(&self.db)
        .await?;
        let mut releases = Vec::new();
        for row in rows {
            releases.push(self.describe(row).await);
        }
        Ok(Json(releases))
    }

    async fn release(&self, digest: &str) -> Result<Release> {
        let row = sqlx::query_as("SELECT * FROM releases WHERE digest=?")
            .bind(digest)
            .fetch_one(&self.db)
            .await?;
        Ok(self.describe(row).await)
    }

    async fn publish(&self, bytes: Bytes, demo: bool) -> Result<Release> {
        let _lock = self.install_lock.lock().await;
        let root = self.module_root();
        let staged = task::spawn_blocking(move || packages::stage(&root, &bytes)).await??;
        let digest = staged.digest.clone();
        let manifest = &staged.manifest;
        let previous: Option<String> =
            sqlx::query_scalar("SELECT digest FROM releases WHERE system_id=? AND version=?")
                .bind(&manifest.id)
                .bind(&manifest.version)
                .fetch_optional(&self.db)
                .await?;
        if previous.as_ref().is_some_and(|old| old != &digest) {
            return Err(Error::conflict(
                "This version has different contents. Increment the package version.",
            ));
        }
        let system = manifest.id.clone();
        let version = manifest.version.clone();
        let manifest = serde_json::to_string(manifest).map_err(Error::internal)?;
        let inventory = serde_json::to_string(&staged.inventory).map_err(Error::internal)?;
        // The filesystem becomes ready first. Until commit no asset route can
        // see a new directory. A crash here leaves a harmless, reusable orphan.
        let target = self.module_root().join(&digest);
        task::spawn_blocking(move || promote(staged, &target)).await??;
        let mut tx = self.db.begin_with("BEGIN IMMEDIATE").await?;
        if previous.is_none() {
            sqlx::query("INSERT INTO releases(digest,system_id,version,manifest,inventory) VALUES(?,?,?,?,?)")
                .bind(&digest).bind(&system).bind(version).bind(manifest).bind(inventory).execute(&mut *tx).await?;
        }
        if demo {
            // Never override an administrator's existing release preferences.
            if previous.is_none()
                && !sqlx::query_scalar::<_, bool>(
                    "SELECT EXISTS(SELECT 1 FROM releases WHERE system_id=? AND is_default)",
                )
                .bind(&system)
                .fetch_one(&mut *tx)
                .await?
            {
                make_default(&mut tx, &digest, &system).await?;
            }
            sqlx::query("INSERT OR IGNORE INTO settings(key,value) VALUES('demo',?)")
                .bind(&digest)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        self.release(&digest).await
    }

    pub async fn seed_demo(
        &self,
        archive: &FsPath,
    ) -> std::result::Result<(), Box<dyn std::error::Error>> {
        let seeded: bool =
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM settings WHERE key='demo')")
                .fetch_one(&self.db)
                .await?;
        if !seeded {
            if tokio::fs::metadata(archive).await?.len() > packages::ARCHIVE_LIMIT as u64 {
                return Err("The demo package exceeds 24 MiB.".into());
            }
            let bytes = tokio::fs::read(archive).await?;
            self.publish(Bytes::from(bytes), true)
                .await
                .map_err(|e| e.1)?;
        }
        Ok(())
    }
}

// Re-uploading an identical archive can repair a lost or damaged directory.
// Replace only after staging and checking every file in the incoming package.
fn promote(staged: Staged, target: &FsPath) -> Result<()> {
    if !target.try_exists()? {
        fs::rename(staged.temp.path(), target)?;
        return Ok(());
    }
    if staged.inventory.iter().all(|(name, expected)| {
        fs::read(target.join(name)).is_ok_and(|data| packages::hash(&data) == *expected)
    }) {
        return Ok(());
    }
    let old = tempfile::Builder::new()
        .prefix(".replaced-")
        .tempdir_in(target.parent().unwrap())?;
    let backup = old.path().join("old");
    fs::rename(target, &backup)?;
    if let Err(err) = fs::rename(staged.temp.path(), target) {
        if fs::rename(backup, target).is_err() {
            let _ = old.keep();
        }
        return Err(err.into());
    }
    Ok(())
}

pub async fn list(State(host): State<Host>) -> Result<Json<Vec<Release>>> {
    host.registry(true).await
}
pub async fn systems(State(host): State<Host>) -> Result<Json<Vec<Release>>> {
    host.registry(false).await
}
pub async fn install(State(host): State<Host>, bytes: Bytes) -> Result<Json<Release>> {
    Ok(Json(host.publish(bytes, false).await?))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Update {
    action: Action,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Action {
    Default,
    Enable,
    Retire,
    Disable,
}

async fn make_default(db: &mut SqliteConnection, digest: &str, system: &str) -> Result<()> {
    sqlx::query("UPDATE releases SET is_default=0 WHERE system_id=? AND is_default")
        .bind(system)
        .execute(&mut *db)
        .await?;
    sqlx::query("UPDATE releases SET enabled=1,is_default=1 WHERE digest=?")
        .bind(digest)
        .execute(db)
        .await?;
    Ok(())
}

pub async fn change(
    State(host): State<Host>,
    Path(digest): Path<String>,
    Json(update): Json<Update>,
) -> Result<Json<Release>> {
    let _lock = host.install_lock.lock().await;
    let release = host.release(&digest).await?;
    if matches!(update.action, Action::Default | Action::Enable) && !release.available {
        return Err(Error::conflict(
            "Missing release files. Reinstall the identical package first.",
        ));
    }
    let mut tx = host.db.begin_with("BEGIN IMMEDIATE").await?;
    match update.action {
        Action::Default => make_default(&mut tx, &digest, &release.row.manifest.id).await?,
        action => {
            let sql = match action {
                Action::Enable => "UPDATE releases SET enabled=1 WHERE digest=?",
                Action::Retire => "UPDATE releases SET is_default=0 WHERE digest=?",
                Action::Disable => "UPDATE releases SET enabled=0,is_default=0 WHERE digest=?",
                Action::Default => unreachable!(),
            };
            sqlx::query(sql).bind(&digest).execute(&mut *tx).await?;
        }
    }
    tx.commit().await?;
    Ok(Json(host.release(&digest).await?))
}

pub async fn remove(State(host): State<Host>, Path(digest): Path<String>) -> Result<StatusCode> {
    let _lock = host.install_lock.lock().await;
    let release = host.release(&digest).await?;
    if release.row.enabled {
        return Err(Error::conflict("Disable this release before removing it."));
    }
    let deleted = sqlx::query(
        "DELETE FROM releases WHERE digest=? AND NOT enabled
         AND NOT EXISTS(SELECT 1 FROM rosters WHERE release_digest=?)",
    )
    .bind(&digest)
    .bind(&digest)
    .execute(&host.db)
    .await?;
    if deleted.rows_affected() == 0 {
        return Err(Error::conflict(
            "Saved lists still use this release, including archived lists.",
        ));
    }
    let dir = host.module_root().join(&release.row.digest);
    if tokio::fs::try_exists(&dir).await? {
        tokio::fs::remove_dir_all(dir).await?;
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn asset(
    State(host): State<Host>,
    Path((digest, path)): Path<(String, String)>,
) -> Result<Response> {
    if !packages::safe_path(&path) || path == "manifest.json" {
        return Err(Error::missing());
    }
    let mime = packages::media_type(&path).ok_or_else(Error::missing)?;
    let inventory: DbJson<Inventory> =
        sqlx::query_scalar("SELECT inventory FROM releases WHERE digest=? AND enabled")
            .bind(&digest)
            .fetch_one(&host.db)
            .await?;
    let expected = inventory.get(&path).ok_or_else(Error::missing)?;
    let bytes = tokio::fs::read(host.module_root().join(digest).join(path))
        .await
        .map_err(|_| Error::missing())?;
    if packages::hash(&bytes) != *expected {
        return Err(Error::conflict(
            "Damaged release file. Reinstall the original package.",
        ));
    }
    Ok((
        [
            (header::CONTENT_TYPE, mime),
            (
                header::CONTENT_SECURITY_POLICY,
                "default-src 'none'; style-src 'unsafe-inline'; sandbox",
            ),
        ],
        bytes,
    )
        .into_response())
}
