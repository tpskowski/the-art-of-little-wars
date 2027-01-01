//! The ALW adapter. Only the SQLite snapshot and files named by its registry
//! constitute the recoverable payload. Never walk a live modules directory.
use super::*;
use crate::packages::{self, Inventory};
use sqlx::{
    Connection, SqliteConnection,
    sqlite::{SqliteConnectOptions, SqlitePoolOptions},
};
use std::collections::BTreeMap;

pub const DB: &str = "library.sqlite";
static MIGRATIONS: sqlx::migrate::Migrator = sqlx::migrate!();

pub fn schema_version() -> i64 {
    MIGRATIONS
        .iter()
        .last()
        .expect("missing host schema")
        .version
}

pub struct Description {
    pub inventory: Inventory,
    pub schema: String,
    pub details: Value,
    pub created: String,
}

pub async fn capture(source: &Path, stage: &Path) -> Result<Description> {
    let mut db = SqliteConnection::connect_with(
        &SqliteConnectOptions::new()
            .filename(source.join(DB))
            .busy_timeout(std::time::Duration::from_secs(10)),
    )
    .await?;
    // VACUUM INTO uses a SQLite read transaction, including committed WAL pages.
    sqlx::query("VACUUM INTO ?")
        .bind(
            stage
                .join(DB)
                .to_str()
                .context("Non-UTF8 stage")?
                .to_owned(),
        )
        .execute(&mut db)
        .await?;
    db.close().await?;
    let desc = describe(stage).await?;
    let modules = source.join("modules");
    if !desc.inventory.is_empty() {
        ensure!(
            modules.symlink_metadata()?.is_dir()
                && fs::canonicalize(&modules)? == fs::canonicalize(source)?.join("modules"),
            "Expected a private module directory"
        );
    }
    for (path, expected) in &desc.inventory {
        let file = source.join(path);
        ensure!(
            file.symlink_metadata().is_ok_and(|m| m.is_file())
                && fs::canonicalize(&file)? == fs::canonicalize(source)?.join(path),
            "Missing or invalid module file: {path}"
        );
        let target = stage.join(path);
        fs::create_dir_all(target.parent().unwrap())?;
        fs::copy(&file, &target)?;
        ensure!(
            hash_file(&target)? == *expected,
            "Registered module file changed: {path}"
        );
    }
    Ok(desc)
}

pub async fn describe(root: &Path) -> Result<Description> {
    let opts = SqliteConnectOptions::new()
        .filename(root.join(DB))
        .read_only(true);
    let mut db = SqliteConnection::connect_with(&opts).await?;
    sqlx::query("PRAGMA trusted_schema=OFF")
        .execute(&mut db)
        .await?;
    let integrity: String = sqlx::query_scalar("PRAGMA integrity_check")
        .fetch_one(&mut db)
        .await?;
    ensure!(
        integrity == "ok"
            && sqlx::query("PRAGMA foreign_key_check")
                .fetch_optional(&mut db)
                .await?
                .is_none(),
        "Database integrity failure"
    );
    let migrations: Vec<(i64, Vec<u8>)> = sqlx::query_as(
        "SELECT version,checksum FROM _sqlx_migrations WHERE success ORDER BY version",
    )
    .fetch_all(&mut db)
    .await?;
    ensure!(
        migrations
            .iter()
            .map(|m| m.0)
            .eq(MIGRATIONS.iter().map(|m| m.version)),
        "Incompatible schema. Use the matching ALW build"
    );
    let schema = packages::hash(&serde_json::to_vec(&migrations)?);
    let created: String = sqlx::query_scalar("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')")
        .fetch_one(&mut db)
        .await?;
    let (accounts,rosters,revisions,reports): (i64,i64,i64,i64) = sqlx::query_as(
        "SELECT (SELECT count(*) FROM accounts), (SELECT count(*) FROM rosters), count(*), count(migration) FROM revisions"
    ).fetch_one(&mut db).await?;
    ensure!(sqlx::query("SELECT 1 FROM rosters r LEFT JOIN revisions v ON v.roster_id=r.id AND v.revision=r.revision WHERE v.roster_id IS NULL LIMIT 1").fetch_optional(&mut db).await?.is_none(), "A saved revision is missing");
    let rows: Vec<(String, String, String, String, String, bool)> = sqlx::query_as(
        "SELECT digest,system_id,version,manifest,inventory,enabled FROM releases ORDER BY digest",
    )
    .fetch_all(&mut db)
    .await?;
    let mut inventory = BTreeMap::new();
    let mut systems = Vec::new();
    for (digest, id, version, manifest, files, enabled) in rows {
        let game: packages::Manifest = serde_json::from_str(&manifest)?;
        let history: Option<(String, u32)> = sqlx::query_as(
            "SELECT digest,epoch FROM system_history WHERE system_id=? AND version=?",
        )
        .bind(&id)
        .bind(&version)
        .fetch_optional(&mut db)
        .await?;
        ensure!(
            history
                .as_ref()
                .is_some_and(|(d, e)| d == &digest && *e == game.epoch),
            "Release history mismatch"
        );
        let files: Inventory = serde_json::from_str(&files)?;
        ensure!(
            hex_digest(&digest) && game.id == id && game.version == version && game.host_api == 1,
            "Invalid game release identity"
        );
        for name in [
            "manifest.json",
            &game.rules,
            &game.catalog,
            &game.ui,
            &game.styles,
        ] {
            ensure!(
                files.contains_key(name),
                "Required game file missing from registry"
            );
        }
        for (name, hash) in files {
            ensure!(
                packages::safe_path(&name) && hex_digest(&hash),
                "Invalid game inventory"
            );
            inventory.insert(format!("modules/{digest}/{name}"), hash);
        }
        systems.push(
            json!({"digest":digest,"id":id,"version":version,"epoch":game.epoch,"enabled":enabled}),
        );
    }
    db.close().await?;
    Ok(Description {
        created,
        schema,
        inventory,
        details: json!({"hostApi":1,"systems":systems,
        "counts":{"accounts":accounts,"rosters":rosters,"revisions":revisions,"migrationReports":reports}}),
    })
}

// Run the actual migration validator on a private copy. Invalidate all sessions
// before any recovered database becomes accessible to a server.
pub async fn rehearse(root: &Path) -> Result<()> {
    let db = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(
            SqliteConnectOptions::new()
                .filename(root.join(DB))
                .foreign_keys(true),
        )
        .await?;
    let result: Result<()> = async {
        sqlx::query("PRAGMA trusted_schema=OFF")
            .execute(&db)
            .await?;
        crate::migrate(&db).await?;
        sqlx::query("DELETE FROM sessions").execute(&db).await?;
        sqlx::query("DELETE FROM player_invitations")
            .execute(&db)
            .await?;
        sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)")
            .execute(&db)
            .await?;
        Ok(())
    }
    .await;
    db.close().await;
    result?;
    describe(root).await?;
    Ok(())
}
