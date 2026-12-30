//! Recoverable payload exchange. The mount itself and the control directory
//! stay in place. Every rename is on the same filesystem.
use super::*;
const PAYLOAD: [&str; 5] = [
    "library.sqlite",
    "library.sqlite-wal",
    "library.sqlite-shm",
    "library.sqlite-journal",
    "modules",
];

#[derive(Serialize, Deserialize)]
struct Journal {
    id: String,
    originals: Vec<String>,
}

fn marker(root: &Path) -> PathBuf {
    root.join(CONTROL).join("switch.json")
}

fn incomplete_marker(root: &Path) -> PathBuf {
    root.join(CONTROL).join("incomplete.json")
}

pub fn incomplete(root: &Path) -> Result<bool> {
    Ok(incomplete_marker(root).try_exists()?)
}

// Retain this independently of the rename journal. Undoing a first restore
// returns to an empty directory, which must never be treated as first run.
pub fn begin_empty(root: &Path) -> Result<()> {
    write_json(&incomplete_marker(root), &json!({"awaitingRestore":true}))
}

pub fn pending(root: &Path) -> Result<bool> {
    Ok(marker(root).try_exists()? || incomplete(root)?)
}

fn move_entry(from: &Path, to: &Path) -> Result<()> {
    ensure!(!to.try_exists()?, "Recovery path already occupied");
    fs::rename(from, to)?;
    sync_dir(to.parent().unwrap())?;
    sync_dir(from.parent().unwrap())
}

// Repeating recovery after any single rename is safe. Never replace a saved
// original or interpret an absent original as a partially promoted new file.
pub fn recover(root: &Path) -> Result<bool> {
    if !marker(root).try_exists()? {
        return Ok(false);
    }
    let j: Journal = read_json(&marker(root))?;
    ensure!(
        valid_id(&j.id) && j.originals.iter().all(|s| PAYLOAD.contains(&s.as_str())),
        "Invalid recovery journal"
    );
    let old = root.join(CONTROL).join("rollback").join(&j.id);
    ensure!(old.is_dir(), "Missing rollback directory");
    if !j.originals.iter().any(|s| s == library::DB) {
        begin_empty(root)?;
    }
    for name in PAYLOAD {
        let prior = old.join(name);
        let current = root.join(name);
        if !prior.try_exists()? && j.originals.iter().any(|s| s == name) {
            ensure!(current.try_exists()?, "Missing original during recovery");
            continue;
        }
        if current.try_exists()? {
            move_entry(&current, &old.join(format!("rejected-{name}")))?;
        }
        if prior.try_exists()? {
            move_entry(&prior, &current)?;
        }
    }
    fs::remove_file(marker(root))?;
    sync_dir(&root.join(CONTROL))?;
    Ok(true)
}

pub fn promote(root: &Path, stage: &Path) -> Result<Option<String>> {
    ensure!(
        !marker(root).try_exists()?,
        "Interrupted restore needs recovery"
    );
    let mut j = Journal {
        id: new_id(),
        originals: vec![],
    };
    for name in PAYLOAD {
        if root.join(name).try_exists()? {
            j.originals.push(name.to_owned());
        }
    }
    let rollback = root.join(CONTROL).join("rollback");
    private_dir(&rollback)?;
    let old = rollback.join(&j.id);
    fs::create_dir(&old)?;
    sync_dir(&rollback)?;
    write_json(&marker(root), &j)?;
    let result = (|| -> Result<()> {
        for name in &j.originals {
            move_entry(&root.join(name), &old.join(name))?;
        }
        for name in PAYLOAD {
            if stage.join(name).try_exists()? {
                move_entry(&stage.join(name), &root.join(name))?;
            }
        }
        if incomplete(root)? {
            fs::remove_file(incomplete_marker(root))?;
        }
        fs::remove_file(marker(root))?;
        Ok(())
    })();
    if let Err(err) = result {
        recover(root)
            .context("Restore interrupted. Run backup recover-switch before starting ALW")?;
        return Err(err);
    }
    sync_dir(&root.join(CONTROL))?;
    Ok((!j.originals.is_empty()).then_some(j.id))
}

pub async fn rollback(root: &Path, id: &str, stage: &Path) -> Result<Value> {
    ensure!(valid_id(id), "Expected a rollback ID");
    let saved = root.join(CONTROL).join("rollback").join(id);
    let desc = library::capture(&saved, stage).await?;
    fs::create_dir_all(stage.join("modules"))?;
    library::rehearse(stage).await?;
    Ok(json!({"restored":id,"alw":desc.details,"rollbackId":promote(root,stage)?}))
}
