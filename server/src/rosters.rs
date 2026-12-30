//! Game documents are opaque to this layer. Only the common envelope, access,
//! release identity and revision are checked here.
use crate::{
    Host,
    accounts::Account,
    error::{Error, Result},
    millis,
    packages::Manifest,
    releases::precedence,
};
use axum::{
    Extension, Json,
    extract::{Path, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{SqliteConnection, types::Json as DbJson};
use uuid::Uuid;

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
enum Verdict {
    Valid,
    Incomplete,
    Invalid,
    NeedsReview,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Cost {
    unit: String,
    scale: u32,
    known: i64,
    total: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    target: Option<i64>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Summary {
    name: String,
    #[serde(default)]
    description: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    subsystem: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    accent: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    count: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    status: Option<Verdict>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cost: Option<Cost>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Edit {
    document: Value,
    summary: Summary,
}

impl Edit {
    fn checked(self) -> Result<(String, String)> {
        let s = self.summary;
        if !self.document.is_object() {
            return Err(Error::invalid("A document must be a JSON object."));
        }
        if s.name.trim().is_empty()
            || s.name.len() > 512
            || s.name.chars().any(char::is_control)
            || s.description.len() > 2048
            || s.subsystem.as_ref().is_some_and(|title| {
                title.trim().is_empty() || title.len() > 96 || title.chars().any(char::is_control)
            })
            || s.accent.as_ref().is_some_and(|color| {
                color.len() != 7
                    || !color.starts_with('#')
                    || !color.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
            })
            || s.cost
                .as_ref()
                .is_some_and(|c| c.scale == 0 || c.unit.trim().is_empty() || c.unit.len() > 32)
        {
            return Err(Error::invalid("Invalid library summary."));
        }
        let document = serde_json::to_string(&self.document).map_err(Error::internal)?;
        if document.len() > 1024 * 1024 {
            return Err(Error::invalid("A document must fit within 1 MiB."));
        }
        Ok((
            document,
            serde_json::to_string(&s).map_err(Error::internal)?,
        ))
    }
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Source {
    #[default]
    New,
    Backup,
    Copy,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Create {
    release_digest: String,
    #[serde(default)]
    source: Source,
    document: Value,
    summary: Summary,
}

#[derive(sqlx::FromRow)]
struct Stored {
    id: String,
    release_digest: String,
    created_version: String,
    manifest: DbJson<Manifest>,
    summary: DbJson<Value>,
    revision: i64,
    updated_at: i64,
    archived: bool,
}

impl Stored {
    fn info(&self) -> Value {
        let m = &self.manifest;
        json!({
            "id": self.id,
            "summary": self.summary,
            "revision": self.revision,
            "updatedAt": self.updated_at,
            "archived": self.archived,
            "createdVersion": self.created_version,
            "release": {
                "digest": self.release_digest,
                "id": m.id,
                "title": m.title,
                "version": m.version,
                "documentSchema": m.document_schema
            }
        })
    }
}

const SELECT_INFO: &str = "SELECT r.*,p.manifest FROM rosters r
    JOIN releases p ON r.release_digest=p.digest WHERE owner_id=?";

pub async fn list(
    State(host): State<Host>,
    Extension(user): Extension<Account>,
) -> Result<Json<Vec<Value>>> {
    let rows = sqlx::query_as::<_, Stored>(&format!("{SELECT_INFO} ORDER BY updated_at DESC,id"))
        .bind(user.id)
        .fetch_all(&host.db)
        .await?;
    Ok(Json(rows.iter().map(Stored::info).collect()))
}

async fn read(host: &Host, owner: &str, id: &str) -> Result<(Stored, DbJson<Value>)> {
    // Keep the head and its body on the same SQLite snapshot, even if
    // another edit prunes older versions during a read.
    let mut tx = host.db.begin().await?;
    let item: Stored = sqlx::query_as(&format!("{SELECT_INFO} AND r.id=?"))
        .bind(owner)
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
    let doc = sqlx::query_scalar("SELECT document FROM revisions WHERE roster_id=? AND revision=?")
        .bind(id)
        .bind(item.revision)
        .fetch_one(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok((item, doc))
}

fn tagged(status: StatusCode, revision: i64, value: Value) -> Response {
    (
        status,
        [(header::ETAG, format!("\"{revision}\""))],
        Json(value),
    )
        .into_response()
}

pub async fn open(
    State(host): State<Host>,
    Extension(user): Extension<Account>,
    Path(id): Path<String>,
) -> Result<Response> {
    let (row, doc) = read(&host, &user.id, &id).await?;
    let mut info = row.info();
    info["document"] = doc.0;
    Ok(tagged(StatusCode::OK, row.revision, info))
}

pub async fn backup(
    State(host): State<Host>,
    Extension(user): Extension<Account>,
    Path(id): Path<String>,
) -> Result<Response> {
    let (row, doc) = read(&host, &user.id, &id).await?;
    let file = json!({"format":"little-wars-roster","version":1,"release":row.info()["release"],"document":doc});
    Ok((
        [(
            header::CONTENT_DISPOSITION,
            format!("attachment; filename=\"roster-{}.json\"", row.id),
        )],
        Json(file),
    )
        .into_response())
}

fn unavailable() -> Error {
    Error::conflict(
        "The pinned release is disabled or missing. Your saved data is still available.",
    )
}

async fn append(
    db: &mut SqliteConnection,
    id: &str,
    revision: i64,
    schema: u32,
    document: &str,
    summary: &str,
    at: i64,
) -> Result<()> {
    sqlx::query(
        "INSERT INTO revisions(roster_id,revision,document_schema,document,summary,saved_at)
         VALUES(?,?,?,?,?,?)",
    )
    .bind(id)
    .bind(revision)
    .bind(schema)
    .bind(document)
    .bind(summary)
    .bind(at)
    .execute(&mut *db)
    .await?;
    sqlx::query("DELETE FROM revisions WHERE roster_id=? AND revision<?")
        .bind(id)
        .bind(revision - 10)
        .execute(db)
        .await?;
    Ok(())
}

// Recheck the registry under the writer lock. An administrator may have
// installed another update while the browser was calculating the list.
async fn require_latest(
    host: &Host,
    db: &mut SqliteConnection,
    digest: &str,
    manifest: &Manifest,
) -> Result<()> {
    let others: Vec<(String, DbJson<Manifest>)> = sqlx::query_as(
        "SELECT digest,manifest FROM releases WHERE system_id=? AND enabled AND digest<>?",
    )
    .bind(&manifest.id)
    .bind(digest)
    .fetch_all(db)
    .await?;
    let version = precedence(manifest.epoch, &manifest.version);
    for (other, candidate) in others {
        if precedence(candidate.epoch, &candidate.version) > version
            && host.available(&other, &candidate).await
        {
            return Err(Error::conflict(
                "A newer version is available. Refresh your library.",
            ));
        }
    }
    Ok(())
}

pub async fn create(
    State(host): State<Host>,
    Extension(user): Extension<Account>,
    Json(input): Json<Create>,
) -> Result<Response> {
    let (doc, summary) = Edit {
        document: input.document,
        summary: input.summary,
    }
    .checked()?;
    let digest = input.release_digest;
    let mut tx = host.db.begin_with("BEGIN IMMEDIATE").await?;
    let (manifest, enabled): (DbJson<Manifest>, bool) =
        sqlx::query_as("SELECT manifest,enabled FROM releases WHERE digest=?")
            .bind(&digest)
            .fetch_one(&mut *tx)
            .await?;
    if !enabled || !host.available(&digest, &manifest).await {
        return Err(unavailable());
    }
    if matches!(input.source, Source::New) {
        require_latest(&host, &mut tx, &digest, &manifest).await?;
    }
    let id = Uuid::new_v4().to_string();
    let at = millis();
    sqlx::query("INSERT INTO rosters(id,owner_id,release_digest,revision,summary,updated_at,created_version) VALUES(?,?,?,1,?,?,?)")
        .bind(&id).bind(&user.id).bind(&digest).bind(&summary).bind(at).bind(&manifest.version).execute(&mut *tx).await?;
    append(
        &mut tx,
        &id,
        1,
        manifest.document_schema,
        &doc,
        &summary,
        at,
    )
    .await?;
    tx.commit().await?;
    Ok(tagged(
        StatusCode::CREATED,
        1,
        json!({"id":id,"revision":1,"updatedAt":at}),
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Restore {
    revision: i64,
}

enum Change {
    Save(String, String),
    Migrate {
        batch: bool,
        from: String,
        to: String,
        document: String,
        summary: String,
        changes: Vec<String>,
    },
    Delete,
    Restore(i64),
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Migration {
    from_digest: String,
    release_digest: String,
    edit: Edit,
    changes: Vec<String>,
}

pub async fn migrate(
    State(host): State<Host>,
    Extension(user): Extension<Account>,
    Path(id): Path<String>,
    headers: HeaderMap,
    Json(input): Json<Migration>,
) -> Result<Response> {
    apply_migration(host, user.id, id, headers, input, false).await
}

pub(crate) async fn commit_upgrade(
    host: &Host,
    owner: String,
    id: String,
    revision: i64,
    from: String,
    to: String,
    bytes: &[u8],
) -> Result<()> {
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Converted {
        edit: Edit,
        changes: Vec<String>,
    }
    let result: Converted =
        serde_json::from_slice(bytes).map_err(|_| Error::invalid("Invalid migration output."))?;
    let mut headers = HeaderMap::new();
    headers.insert(header::IF_MATCH, format!("\"{revision}\"").parse().unwrap());
    let migration = Migration {
        from_digest: from,
        release_digest: to,
        edit: result.edit,
        changes: result.changes,
    };
    apply_migration(host.clone(), owner, id, headers, migration, true).await?;
    Ok(())
}

async fn apply_migration(
    host: Host,
    owner: String,
    id: String,
    headers: HeaderMap,
    input: Migration,
    batch: bool,
) -> Result<Response> {
    if input.changes.len() > 50
        || input
            .changes
            .iter()
            .any(|line| line.trim().is_empty() || line.len() > 2048)
        || input.edit.summary.status.is_none()
    {
        return Err(Error::invalid("Invalid system update report."));
    }
    let (document, summary) = input.edit.checked()?;
    write(
        host,
        owner,
        id,
        headers,
        Change::Migrate {
            batch,
            from: input.from_digest,
            to: input.release_digest,
            document,
            summary,
            changes: input.changes,
        },
    )
    .await
}

pub async fn save(
    State(host): State<Host>,
    Extension(user): Extension<Account>,
    Path(id): Path<String>,
    headers: HeaderMap,
    Json(input): Json<Edit>,
) -> Result<Response> {
    let (doc, summary) = input.checked()?;
    write(host, user.id, id, headers, Change::Save(doc, summary)).await
}

pub async fn delete(
    State(host): State<Host>,
    Extension(user): Extension<Account>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Result<Response> {
    write(host, user.id, id, headers, Change::Delete).await
}

pub async fn restore(
    State(host): State<Host>,
    Extension(user): Extension<Account>,
    Path(id): Path<String>,
    headers: HeaderMap,
    Json(input): Json<Restore>,
) -> Result<Response> {
    write(host, user.id, id, headers, Change::Restore(input.revision)).await
}

#[derive(sqlx::FromRow)]
struct Head {
    release_digest: String,
    revision: i64,
    manifest: DbJson<Manifest>,
    enabled: bool,
}

async fn write(
    host: Host,
    owner: String,
    id: String,
    headers: HeaderMap,
    change: Change,
) -> Result<Response> {
    // Acquire the writer lock before checking the version. Only one request
    // with a given ETag can get past the check, including delete and restore.
    let mut tx = host.db.begin_with("BEGIN IMMEDIATE").await?;
    let row: Head = sqlx::query_as(
        "SELECT release_digest,revision,manifest,enabled FROM rosters r
         JOIN releases p ON p.digest=r.release_digest WHERE r.id=? AND r.owner_id=?",
    )
    .bind(&id)
    .bind(owner)
    .fetch_one(&mut *tx)
    .await?;
    let expected = headers.get(header::IF_MATCH).ok_or_else(|| {
        Error(
            StatusCode::PRECONDITION_REQUIRED,
            "Supply the current revision in If-Match.".into(),
        )
    })?;
    if expected != format!("\"{}\"", row.revision).as_str() {
        return Err(Error(
            StatusCode::PRECONDITION_FAILED,
            "Another session saved a newer revision.".into(),
        ));
    }
    if matches!(change, Change::Delete) {
        // The owner and revision were checked under the writer lock. Foreign keys
        // cascade to every saved revision and outstanding update notice.
        sqlx::query("DELETE FROM rosters WHERE id=?")
            .bind(&id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        return Ok(StatusCode::NO_CONTENT.into_response());
    }
    if !matches!(change, Change::Migrate { batch: true, .. })
        && (!row.enabled || !host.available(&row.release_digest, &row.manifest).await)
    {
        return Err(unavailable());
    }
    let mut digest = row.release_digest;
    let mut schema = row.manifest.document_schema;
    let mut migration = None;
    let (doc, summary) = match change {
        Change::Save(doc, summary) => (doc, summary),
        Change::Migrate {
            batch: _,
            from,
            to,
            document,
            summary,
            changes,
        } => {
            if from != digest {
                return Err(Error::conflict("This list changed releases."));
            }
            let target: DbJson<Manifest> = sqlx::query_scalar(
                "SELECT manifest FROM releases WHERE digest=? AND enabled AND system_id=?",
            )
            .bind(&to)
            .bind(&row.manifest.id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| Error::conflict("The target release is unavailable for this system."))?;
            if precedence(target.epoch, &target.version)
                <= precedence(row.manifest.epoch, &row.manifest.version)
                || !target.capabilities.iter().any(|c| c == "auto-migrate")
                || !host.available(&to, &target).await
            {
                return Err(Error::conflict("The target cannot upgrade this list."));
            }
            require_latest(&host, &mut tx, &to, &target).await?;
            schema = target.document_schema;
            digest = to;
            migration = Some(DbJson(json!({
                "from": row.manifest.version, "to": target.version, "changes": changes
            })));
            (document, summary)
        }
        Change::Delete => unreachable!(),
        Change::Restore(source) => {
            let crossed: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM revisions WHERE roster_id=? AND revision>? AND migration IS NOT NULL)",
            )
            .bind(&id)
            .bind(source)
            .fetch_one(&mut *tx)
            .await?;
            if crossed {
                return Err(Error::conflict(
                    "This revision predates the last system update.",
                ));
            }
            sqlx::query_as(
                "SELECT document,summary FROM revisions WHERE roster_id=? AND revision=?",
            )
            .bind(&id)
            .bind(source)
            .fetch_one(&mut *tx)
            .await?
        }
    };
    let next = row.revision + 1;
    let at = millis();
    append(&mut tx, &id, next, schema, &doc, &summary, at).await?;
    if let Some(report) = migration {
        if report["changes"].as_array().is_some_and(|c| !c.is_empty()) {
            sqlx::query("INSERT INTO update_notices(roster_id,revision,report) VALUES(?,?,?)")
                .bind(&id)
                .bind(next)
                .bind(&report)
                .execute(&mut *tx)
                .await?;
        }
        sqlx::query("UPDATE revisions SET migration=? WHERE roster_id=? AND revision=?")
            .bind(report)
            .bind(&id)
            .bind(next)
            .execute(&mut *tx)
            .await?;
    }
    sqlx::query("UPDATE rosters SET release_digest=?,revision=?,summary=?,updated_at=? WHERE id=?")
        .bind(digest)
        .bind(next)
        .bind(summary)
        .bind(at)
        .bind(&id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(tagged(
        StatusCode::OK,
        next,
        json!({"id":id,"revision":next,"updatedAt":at}),
    ))
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Revision {
    revision: i64,
    saved_at: i64,
    summary: DbJson<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    migration: Option<DbJson<Value>>,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Notice {
    revision: i64,
    report: DbJson<Value>,
}

pub async fn notices(
    State(host): State<Host>,
    Extension(user): Extension<Account>,
    Path(id): Path<String>,
) -> Result<Json<Vec<Notice>>> {
    let mut tx = host.db.begin().await?;
    let head: i64 = sqlx::query_scalar("SELECT revision FROM rosters WHERE id=? AND owner_id=?")
        .bind(&id)
        .bind(user.id)
        .fetch_one(&mut *tx)
        .await?;
    let reports = sqlx::query_as(
        "SELECT revision,report FROM update_notices WHERE roster_id=? AND revision<=? ORDER BY revision",
    ).bind(id).bind(head).fetch_all(&mut *tx).await?;
    tx.commit().await?;
    Ok(Json(reports))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Seen {
    revision: i64,
}

pub async fn seen(
    State(host): State<Host>,
    Extension(user): Extension<Account>,
    Path(id): Path<String>,
    Json(input): Json<Seen>,
) -> Result<StatusCode> {
    // A stale tab can acknowledge only the report it actually displayed.
    let mut tx = host.db.begin_with("BEGIN IMMEDIATE").await?;
    sqlx::query("SELECT id FROM rosters WHERE id=? AND owner_id=?")
        .bind(&id)
        .bind(user.id)
        .fetch_one(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM update_notices WHERE roster_id=? AND revision=?")
        .bind(id)
        .bind(input.revision)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn history(
    State(host): State<Host>,
    Extension(user): Extension<Account>,
    Path(id): Path<String>,
) -> Result<Json<Vec<Revision>>> {
    let items = sqlx::query_as(
        "SELECT v.revision,v.saved_at,v.summary,v.migration FROM revisions v
         JOIN rosters r ON v.roster_id=r.id WHERE r.id=? AND r.owner_id=?
         ORDER BY v.revision DESC",
    )
    .bind(id)
    .bind(user.id)
    .fetch_all(&host.db)
    .await?;
    if items.is_empty() {
        return Err(Error::missing());
    }
    Ok(Json(items))
}
