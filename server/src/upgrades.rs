use crate::{
    Host,
    error::Result,
    packages::{Inventory, Manifest},
    releases::precedence,
    rosters,
    worker::{Package, Worker},
};
use axum::{
    Json,
    extract::{Path, State},
};
use serde::Serialize;
use serde_json::{Value, json};
use sqlx::types::Json as DbJson;
use std::{sync::Arc, time::Instant};

#[derive(Default, Clone, Serialize)]
pub(crate) struct Progress {
    pub digest: String,
    pub total: usize,
    pub archived: usize,
    pub completed: usize,
    pub failed: usize,
    pub done: bool,
}

pub async fn progress(
    State(host): State<Host>,
    Path(digest): Path<String>,
) -> Json<Option<Progress>> {
    let state = host.progress.lock().await;
    Json((state.digest == digest).then(|| state.clone()))
}

pub async fn history(State(host): State<Host>, Path(id): Path<String>) -> Result<Json<Vec<Value>>> {
    let mut versions: Vec<(String, String, u32)> =
        sqlx::query_as("SELECT version,notes,epoch FROM system_history WHERE system_id=?")
            .bind(id)
            .fetch_all(&host.db)
            .await?;
    versions.sort_by_cached_key(|(version, _, e)| std::cmp::Reverse(precedence(*e, version)));
    Ok(Json(
        versions
            .into_iter()
            .map(|(version, notes, _)| json!({"version":version,"notes":notes}))
            .collect(),
    ))
}

#[derive(sqlx::FromRow)]
struct PackageRow {
    manifest: DbJson<Manifest>,
    inventory: DbJson<Inventory>,
    enabled: bool,
}

async fn load(host: &Host, digest: &str) -> Result<(DbJson<Manifest>, Option<Package>)> {
    let row: PackageRow =
        sqlx::query_as("SELECT manifest,inventory,enabled FROM releases WHERE digest=?")
            .bind(digest)
            .fetch_one(&host.db)
            .await?;
    let dir = host.module_root().join(digest);
    Ok(tokio::task::spawn_blocking(move || {
        let package = Package::read(&dir, &row.manifest, &row.inventory, row.enabled);
        (row.manifest, package)
    })
    .await?)
}

#[derive(sqlx::FromRow)]
struct Item {
    id: String,
    owner_id: String,
    revision: i64,
    archived: bool,
    release_digest: String,
}

async fn convert(
    worker: &mut Worker,
    host: &Host,
    item: Item,
    from: &Value,
    source: &Package,
    target: &Package,
    digest: &str,
) -> Result<bool> {
    let row: Option<(DbJson<Value>, DbJson<Value>)> =
        sqlx::query_as("SELECT document,summary FROM revisions WHERE roster_id=? AND revision=?")
            .bind(&item.id)
            .bind(item.revision)
            .fetch_optional(&host.db)
            .await?;
    let Some((document, summary)) = row else {
        return Ok(false);
    };
    let Some(bytes) = worker
        .convert(source, target, from, document.0, summary.0)
        .await
    else {
        return Ok(false);
    };
    Ok(rosters::commit_upgrade(
        host,
        item.owner_id,
        item.id,
        item.revision,
        item.release_digest,
        digest.to_owned(),
        &bytes,
    )
    .await
    .is_ok())
}

// Called under install_lock. Never keep a database transaction open across JS.
// The revision check prevents a concurrent player edit being overwritten.
pub(crate) async fn run(
    host: &Host,
    digest: &str,
    system: &str,
    epoch: u32,
    version: &str,
    checked_before_install: bool,
) -> Result<Progress> {
    let releases: Vec<(String, String,u32)> =
        sqlx::query_as("SELECT digest,version,coalesce(json_extract(manifest,'$.epoch'),0) FROM releases WHERE system_id=?")
            .bind(system)
            .fetch_all(&host.db)
            .await?;
    let older: Vec<_> = releases
        .into_iter()
        .filter(|(_, v, e)| precedence(*e, v) < precedence(epoch, version))
        .collect();
    let mut items:Vec<Item>=sqlx::query_as("SELECT r.id,r.owner_id,r.revision,r.archived,r.release_digest
        FROM rosters r JOIN releases p ON p.digest=r.release_digest WHERE p.system_id=? ORDER BY r.release_digest")
        .bind(system).fetch_all(&host.db).await?;
    items.retain(|row| older.iter().any(|(d, _, _)| d == &row.release_digest));
    // A repair may have restored the missing files needed to take a snapshot.
    // Use the actual worker batch, since imports can arrive after preview.
    if !checked_before_install && !items.is_empty() {
        crate::backup::before_system_update(host).await?;
    }
    let mut state = Progress {
        digest: digest.into(),
        total: items.len(),
        archived: items.iter().filter(|r| r.archived).count(),
        ..Default::default()
    };
    *host.progress.lock().await = state.clone();
    let start = Instant::now();
    let mut starts = 0;
    let mut peak = 0;
    let target = if items.is_empty() {
        None
    } else {
        load(host, digest).await?.1.map(Arc::new)
    };
    let mut remaining = items.into_iter().peekable();
    while let Some(item) = remaining.peek() {
        let key = item.release_digest.clone();
        let (m, source) = load(host, &key).await?;
        let from = json!({"digest":key,"version":m.version,"title":m.title,"documentSchema":m.document_schema,"id":m.id});
        let group: Vec<_> =
            std::iter::from_fn(|| remaining.next_if(|it| it.release_digest == key)).collect();
        let (Some(source), Some(target)) = (source, target.as_ref()) else {
            state.completed += group.len();
            state.failed += group.len();
            *host.progress.lock().await = state.clone();
            continue;
        };
        // Limit concurrent package copies to 64 MiB (at least one worker).
        // Each worker runs only one 128 MiB QuickJS runtime at a time.
        let count = std::thread::available_parallelism()
            .map_or(1, usize::from)
            .min(4)
            .min(group.len())
            .min((64 * 1024 * 1024 / (source.size() + target.size()).max(1)).max(1));
        peak = peak.max(count);
        let source = Arc::new(source);
        let queue = Arc::new(tokio::sync::Mutex::new(group.into_iter()));
        let mut tasks = tokio::task::JoinSet::new();
        for _ in 0..count {
            let (host, queue, source, target, from, digest) = (
                host.clone(),
                queue.clone(),
                source.clone(),
                target.clone(),
                from.clone(),
                digest.to_owned(),
            );
            tasks.spawn(async move {
                let mut worker = Worker::new();
                loop {
                    let Some(item) = queue.lock().await.next() else {
                        break;
                    };
                    let success =
                        convert(&mut worker, &host, item, &from, &source, &target, &digest).await?;
                    let mut progress = host.progress.lock().await;
                    progress.completed += 1;
                    progress.failed += usize::from(!success);
                }
                Ok::<_, crate::error::Error>(worker.starts)
            });
        }
        while let Some(result) = tasks.join_next().await {
            starts += result??;
        }
        state = host.progress.lock().await.clone();
    }
    // Offline drafts aren't visible in SQLite. Only explicit administrator
    // removal can retire the source package needed to recover those drafts.
    eprintln!(
        "Update {system} lists={} failed={} concurrency={peak} worker_starts={starts} migration_ms={}",
        state.total,
        state.failed,
        start.elapsed().as_millis()
    );
    state.done = true;
    *host.progress.lock().await = state.clone();
    Ok(state)
}
