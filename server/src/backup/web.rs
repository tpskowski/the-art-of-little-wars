use super::*;
use crate::error::{Error, Result as ApiResult};
use axum::{Json, extract::State};

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase", deny_unknown_fields)]
pub(crate) enum Action {
    Create,
    Inspect { id: String },
    Verify { id: String },
    Mirror { id: String },
    Recover { id: String, confirm: String },
    Prune { confirm: String },
}

pub(crate) async fn dashboard(State(host): State<Host>) -> ApiResult<Json<Value>> {
    execute(host, None).await
}

pub(crate) async fn action(
    State(host): State<Host>,
    Json(action): Json<Action>,
) -> ApiResult<Json<Value>> {
    execute(host, Some(action)).await
}

async fn execute(host: Host, action: Option<Action>) -> ApiResult<Json<Value>> {
    let runtime = tokio::runtime::Handle::current();
    let root = host.config.data_dir;
    tokio::task::spawn_blocking(move || {
        let _guard = operation(&root).map_err(|_| {
            Error::conflict("A library operation is in progress. Try again shortly.")
        })?;
        runtime
            .block_on(handle(&root, action))
            .map(Json)
            .map_err(|err| {
                eprintln!("Backup operation failed: {err:#}");
                Error::conflict(
                    "Backup operation failed. Check server logs, storage and recovery key.",
                )
            })
    })
    .await?
}

async fn handle(root: &Path, action: Option<Action>) -> Result<Value> {
    let store = Store::open(root, Settings::load(root)?, None)?;
    let Some(action) = action else {
        let mut status = store.status(None)?;
        if let Some(last) = status["last"].as_object_mut() {
            last.remove("detail");
        }
        return Ok(status);
    };
    let name = match &action {
        Action::Create => "create",
        Action::Verify { .. } => "verify",
        Action::Mirror { .. } => "mirror",
        Action::Recover { .. } => "recover",
        Action::Prune { .. } => "prune",
        Action::Inspect { .. } => "inspect",
    };
    let job = async {
        match action {
            Action::Create => store.create("manual").await,
            Action::Inspect { id } => {
                let stage = scratch(root)?;
                let m = store
                    .unpack(&store.source(&id)?, Some(&id), stage.path())
                    .await?;
                Ok(
                    json!({"id":m.id,"alw":m.alw,"version":m.version,"created":m.created,"reason":m.reason}),
                )
            }
            Action::Verify { id } => store.check(&store.source(&id)?, Some(&id), false).await,
            Action::Mirror { id } => store.check(&store.source(&id)?, Some(&id), true).await,
            Action::Recover { id, confirm } => {
                ensure!(confirm == id, "Confirmation required");
                let recovery = new_id();
                let path = root.join(CONTROL).join("recovered").join(&recovery);
                cli::restore_to(&store, &store.source(&id)?, Some(&id), &path).await?;
                Ok(json!({"id":id,"recovery":recovery}))
            }
            Action::Prune { confirm } => {
                ensure!(confirm == "PRUNE", "Confirmation required");
                store.prune(true).await
            }
        }
    };
    if name == "inspect" {
        job.await
    } else {
        tracked(root, name, job).await
    }
}
