use crate::{
    Host, downloads,
    error::{Error, Result},
    packages::{self, Inventory, Manifest, Staged},
    upgrades,
};
use axum::{
    Json,
    body::Bytes,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use semver::Version;
use serde::{Deserialize, Serialize};
use sqlx::types::Json as DbJson;
use std::{
    cmp::Reverse,
    fs,
    path::{Path as FsPath, PathBuf},
};
use tokio::task;

// Discover optional artwork from the verified inventory, without loading a
// module's code or returning the full inventory to the browser.
const REGISTRY: &str = r#"SELECT *,
    json_type(inventory, '$."assets/library/card.jpg"') IS NOT NULL AS has_card,
    json_type(inventory, '$."assets/library/banner.jpg"') IS NOT NULL AS has_banner,
    json_type(inventory, '$."assets/library/logo.png"') IS NOT NULL AS has_logo,
    json_type(inventory, '$."assets/library/list-logo.png"') IS NOT NULL AS has_list_logo,
    json_type(inventory, '$."assets/library/list-logo-dark.png"') IS NOT NULL AS has_dark_list_logo,
    (SELECT json_group_array(key) FROM json_each(releases.inventory)
     WHERE key GLOB 'assets/library/subsystems/*.png') AS subsystem_logos,
    (SELECT json_group_array(key) FROM json_each(releases.inventory)
     WHERE key GLOB 'assets/library/badges/*.svg'
        OR key GLOB 'legions/*.svg' OR key GLOB 'allegiances/*.svg'
        OR key GLOB 'assets/legions/*.svg' OR key GLOB 'assets/allegiances/*.svg') AS badges
    FROM releases"#;

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
struct RegistryRow {
    digest: String,
    manifest: DbJson<Manifest>,
    enabled: bool,
    has_card: bool,
    has_banner: bool,
    has_logo: bool,
    has_list_logo: bool,
    has_dark_list_logo: bool,
    subsystem_logos: DbJson<Vec<String>>,
    badges: DbJson<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    source_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    source_file: Option<String>,
    installed_at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Release {
    #[serde(flatten)]
    row: RegistryRow,
    available: bool,
    asset_base: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    migration: Option<upgrades::Progress>,
}

// Build metadata identifies bytes but has no precedence in SemVer.
pub(crate) fn precedence(epoch: u32, version: &str) -> (u32, Version) {
    let mut v = Version::parse(version).expect("validated manifest version");
    v.build = semver::BuildMetadata::EMPTY;
    (epoch, v)
}

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Options {
    update: Option<String>,
    expected: Option<String>,
    file: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Comparison {
    installed_version: Option<String>,
    newer: bool,
    installed: bool,
    enabled: bool,
    automatic: bool,
    list_count: i64,
    archived_count: i64,
}

#[derive(Serialize)]
pub struct Preview {
    manifest: Manifest,
    digest: String,
    #[serde(flatten)]
    comparison: Comparison,
}

pub(crate) struct Reviewed {
    staged: Staged,
    validator: Option<downloads::Validator>,
    created: std::time::Instant,
}

impl Host {
    pub(crate) fn module_root(&self) -> PathBuf {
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
            migration: None,
        }
    }

    async fn registry(&self, all: bool) -> Result<Json<Vec<Release>>> {
        let mut rows = sqlx::query_as::<_, RegistryRow>(&format!(
            "{REGISTRY} WHERE enabled OR ? ORDER BY installed_at DESC, rowid DESC"
        ))
        .bind(all)
        .fetch_all(&self.db)
        .await?;
        rows.sort_by_cached_key(|r| {
            (
                r.manifest.id.clone(),
                Reverse(precedence(r.manifest.epoch, &r.manifest.version)),
            )
        });
        let mut releases = Vec::new();
        for mut row in rows {
            if !all {
                row.source_url = None;
                row.source_file = None;
            }
            releases.push(self.describe(row).await);
        }
        Ok(Json(releases))
    }

    async fn release(&self, digest: &str) -> Result<Release> {
        let row = sqlx::query_as(&format!("{REGISTRY} WHERE digest=?"))
            .bind(digest)
            .fetch_one(&self.db)
            .await?;
        Ok(self.describe(row).await)
    }

    async fn inspect_package(&self, staged: &Staged, options: &Options) -> Result<Comparison> {
        if options
            .expected
            .as_ref()
            .is_some_and(|hash| hash != &staged.digest)
        {
            return Err(Error::conflict(
                "The package changed since you checked it. Check again before installing.",
            ));
        }
        let versions: Vec<(String, String, u32, bool)> = sqlx::query_as(
            "SELECT digest,version,coalesce(json_extract(manifest,'$.epoch'),0),enabled FROM releases WHERE system_id=? ORDER BY installed_at DESC, rowid DESC"
        ).bind(&staged.manifest.id).fetch_all(&self.db).await?;
        if let Some(target) = &options.update
            && !versions.iter().any(|(digest, ..)| digest == target)
        {
            return Err(Error::conflict(
                "Choose a package for the same installed game system.",
            ));
        }
        let known:Option<String>=sqlx::query_scalar("SELECT digest FROM system_history WHERE system_id=? AND version=? AND digest IS NOT NULL")
            .bind(&staged.manifest.id).bind(&staged.manifest.version).fetch_optional(&self.db).await?;
        if known.is_some_and(|hash| hash != staged.digest) {
            return Err(Error::conflict(
                "This version has different contents. Increment the package version.",
            ));
        }
        let existing = versions
            .iter()
            .find(|(digest, ..)| digest == &staged.digest);
        let installed = existing.is_some();
        // New installs are enabled. Repairing an existing package preserves its state.
        let enabled = existing.is_none_or(|row| row.3);
        let latest = versions
            .iter()
            .rev()
            .max_by_key(|(_, v, e, _)| precedence(*e, v));
        let installed_version = latest.map(|(_, v, ..)| v.clone());
        let target_order = precedence(staged.manifest.epoch, &staged.manifest.version);
        let newer = latest.is_none_or(|(_, v, e, _)| target_order > precedence(*e, v));
        let automatic = enabled
            && staged
                .manifest
                .capabilities
                .iter()
                .any(|c| c == "auto-migrate")
            && (newer
                || (installed && installed_version.as_ref() == Some(&staged.manifest.version)));
        let (mut list_count, mut archived_count) = (0i64, 0i64);
        if automatic {
            for (digest, v, e, _) in &versions {
                if precedence(*e, v) >= target_order {
                    continue;
                }
                let (n, a): (i64, i64) = sqlx::query_as(
                    "SELECT count(*),coalesce(sum(archived),0) FROM rosters WHERE release_digest=?",
                )
                .bind(digest)
                .fetch_one(&self.db)
                .await?;
                list_count += n;
                archived_count += a;
            }
        }
        Ok(Comparison {
            installed_version,
            newer,
            installed,
            enabled,
            automatic,
            list_count,
            archived_count,
        })
    }

    async fn publish(
        &self,
        _lock: tokio::sync::OwnedMutexGuard<()>,
        mut staged: Staged,
        url: Option<String>,
        options: Options,
        demo: bool,
    ) -> Result<Release> {
        let comparison = self.inspect_package(&staged, &options).await?;
        if options.update.is_some() && !comparison.newer {
            return Err(Error::conflict(
                "This package is not newer than the installed release.",
            ));
        }
        let _operation = crate::backup::operation(&self.config.data_dir)
            .map_err(|_| Error::conflict("Library maintenance in progress."))?;
        let updating = comparison.newer && comparison.installed_version.is_some();
        if updating {
            crate::backup::before_system_update(self).await?;
        }
        let digest = staged.digest.clone();
        let manifest = &staged.manifest;
        let system = manifest.id.clone();
        let version = manifest.version.clone();
        let epoch = manifest.epoch;
        let manifest = serde_json::to_string(&staged.manifest).map_err(Error::internal)?;
        let history = std::mem::take(&mut staged.manifest.history);
        let inventory = serde_json::to_string(&staged.inventory).map_err(Error::internal)?;
        // The filesystem becomes ready first. Until commit no asset route can
        // see a new directory. A crash here leaves a harmless, reusable orphan.
        let target = self.module_root().join(&digest);
        task::spawn_blocking(move || promote(staged, &target)).await??;
        let mut tx = self.db.begin_with("BEGIN IMMEDIATE").await?;
        // An identical repair must never undo a deliberate disable or lose a saved URL.
        if !comparison.installed {
            sqlx::query("INSERT INTO releases(digest,system_id,version,manifest,inventory,enabled,source_url,source_file) VALUES(?,?,?,?,?,1,?,?)")
                .bind(&digest).bind(&system).bind(&version).bind(manifest).bind(inventory)
                .bind(url).bind(options.file).execute(&mut *tx).await?;
        } else if url.is_some() {
            sqlx::query("UPDATE releases SET source_url=?, source_file=NULL WHERE digest=?")
                .bind(url)
                .bind(&digest)
                .execute(&mut *tx)
                .await?;
        } else if options.file.is_some() {
            sqlx::query("UPDATE releases SET source_file=? WHERE digest=? AND source_url IS NULL")
                .bind(options.file)
                .bind(&digest)
                .execute(&mut *tx)
                .await?;
        }
        sqlx::query("INSERT INTO system_history(system_id,version,digest,epoch) VALUES(?,?,?,?) ON CONFLICT(system_id,version) DO UPDATE SET digest=excluded.digest,epoch=excluded.epoch")
            .bind(&system).bind(&version).bind(&digest).bind(epoch).execute(&mut *tx).await?;
        for entry in history {
            sqlx::query("INSERT INTO system_history(system_id,version,notes,epoch) VALUES(?,?,?,?) ON CONFLICT(system_id,version) DO UPDATE SET notes=excluded.notes WHERE notes=''")
                .bind(&system).bind(entry.version).bind(entry.notes).bind(entry.epoch).execute(&mut *tx).await?;
        }
        if demo {
            sqlx::query("INSERT OR IGNORE INTO settings(key,value) VALUES('demo',?)")
                .bind(&digest)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        let mut release = self.release(&digest).await?;
        if comparison.automatic {
            release.migration = Some(upgrades::run(self, &digest, &system, epoch, &version, updating).await?);
        }
        Ok(release)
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
            let root = self.module_root();
            let staged = task::spawn_blocking(move || packages::stage(&root, &bytes))
                .await?
                .map_err(|e| e.1)?;
            let lock = self.install_lock.clone().lock_owned().await;
            self.publish(lock, staged, None, Options::default(), true)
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

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Link {
    url: String,
}

async fn package(
    host: &Host,
    confirming: bool,
    headers: &HeaderMap,
    bytes: Bytes,
    options: &Options,
) -> Result<(Reviewed, Option<String>)> {
    let json = headers
        .get(header::CONTENT_TYPE)
        .and_then(|h| h.to_str().ok())
        .is_some_and(|s| {
            s.split(';')
                .next()
                .unwrap_or("")
                .trim()
                .eq_ignore_ascii_case("application/json")
        });
    if let Some(name) = &options.file
        && (json
            || name.len() > 1024
            || name.contains(['/', '\\'])
            || name.chars().any(char::is_control)
            || !name.to_ascii_lowercase().ends_with(".lwmod"))
    {
        return Err(Error::invalid("Supply only the .lwmod file name."));
    }
    let start = std::time::Instant::now();
    let cached = if confirming && let Some(expected) = &options.expected {
        host.reviewed
            .lock()
            .await
            .take_if(|r| &r.staged.digest == expected)
    } else {
        None
    };
    let (bytes, url, validator) = if json {
        let link: Link =
            serde_json::from_slice(&bytes).map_err(|_| Error::invalid("Provide a package URL."))?;
        let (download, url) = downloads::package(
            &link.url,
            cached.as_ref().and_then(|r| r.validator.as_ref()),
        )
        .await?;
        (download.bytes, Some(url), download.validator)
    } else {
        (Some(bytes), None, None)
    };
    let transfer = start.elapsed();
    let root = host.module_root();
    let (staged, reused) = task::spawn_blocking(move || {
        // Confirm both the supplied archive and the contents of the temporary
        // directory before promotion. Re-run registry checks under install_lock.
        if let Some(r) = cached
            && bytes
                .as_ref()
                .is_none_or(|b| packages::hash(b) == r.staged.digest)
            && r.staged.inventory.iter().all(|(name, hash)| {
                fs::read(r.staged.temp.path().join(name)).is_ok_and(|b| packages::hash(&b) == *hash)
            })
        {
            return Ok((r.staged, true));
        }
        let bytes = bytes
            .ok_or_else(|| Error::conflict("The preview changed. Check the package again."))?;
        packages::stage(&root, &bytes).map(|s| (s, false))
    })
    .await??;
    eprintln!(
        "Package confirming={confirming} reused={reused} download_ms={} validation_ms={}",
        transfer.as_millis(),
        start.elapsed().saturating_sub(transfer).as_millis()
    );
    Ok((
        Reviewed {
            staged,
            validator,
            created: std::time::Instant::now(),
        },
        url,
    ))
}

pub async fn check(
    State(host): State<Host>,
    Query(options): Query<Options>,
    headers: HeaderMap,
    bytes: Bytes,
) -> Result<Json<Preview>> {
    let (review, _) = package(&host, false, &headers, bytes, &options).await?;
    let _lock = host.install_lock.lock().await;
    let comparison = host.inspect_package(&review.staged, &options).await?;
    let preview = Preview {
        manifest: review.staged.manifest.clone(),
        digest: review.staged.digest.clone(),
        comparison,
    };
    let created = review.created;
    let previous = host.reviewed.lock().await.replace(review);
    if let Some(old) = previous {
        task::spawn_blocking(move || drop(old));
    }
    let cache = std::sync::Arc::downgrade(&host.reviewed);
    task::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(300)).await;
        if let Some(cache) = cache.upgrade() {
            let expired = cache.lock().await.take_if(|r| r.created == created);
            if let Some(old) = expired {
                task::spawn_blocking(move || drop(old));
            }
        }
    });
    Ok(Json(preview))
}

pub async fn install(
    State(host): State<Host>,
    Query(options): Query<Options>,
    headers: HeaderMap,
    bytes: Bytes,
) -> Result<Json<Release>> {
    let (review, url) = package(&host, true, &headers, bytes, &options).await?;
    // Dropping an HTTP connection must not cancel an accepted installation.
    let lock = host.install_lock.clone().lock_owned().await;
    Ok(Json(
        task::spawn(async move { host.publish(lock, review.staged, url, options, false).await })
            .await??,
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Update {
    action: Action,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Action {
    Enable,
    Disable,
}

pub async fn change(
    State(host): State<Host>,
    Path(digest): Path<String>,
    Json(update): Json<Update>,
) -> Result<Json<Release>> {
    let _lock = host.install_lock.lock().await;
    let release = host.release(&digest).await?;
    let enabled = matches!(update.action, Action::Enable);
    if enabled && !release.available {
        return Err(Error::conflict(
            "Missing release files. Reinstall the identical package first.",
        ));
    }
    sqlx::query("UPDATE releases SET enabled=? WHERE digest=?")
        .bind(enabled)
        .bind(&digest)
        .execute(&host.db)
        .await?;
    Ok(Json(host.release(&digest).await?))
}

pub async fn remove(State(host): State<Host>, Path(digest): Path<String>) -> Result<StatusCode> {
    let _lock = host.install_lock.lock().await;
    let _operation = crate::backup::operation(&host.config.data_dir)
        .map_err(|_| Error::conflict("Library maintenance is in progress."))?;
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
        return Err(Error::conflict("Saved lists still use this release."));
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
