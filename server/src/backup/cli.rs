use super::*;
use clap::{Parser, Subcommand};

#[derive(Parser)]
#[command(
    name = "little-wars backup",
    about = "Back up or recover an ALW library. Restore defaults to preview."
)]
struct Args {
    #[arg(long, global = true)]
    data_dir: Option<PathBuf>,
    #[arg(long, global = true)]
    destination: Option<PathBuf>,
    #[arg(long, global = true)]
    key_file: Option<PathBuf>,
    #[arg(long, global = true)]
    json: bool,
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Capture, verify and rehearse a complete installation
    Create {
        #[arg(value_parser=["full"])]
        profile: String,
        #[arg(long,default_value="manual",value_parser=["manual","scheduled","upgrade","system","import"])]
        reason: String,
        #[arg(long)]
        require_encryption: bool,
        #[arg(long)]
        require_mirror: bool,
        #[arg(long)]
        require_rehearsal: bool,
        /// Also export a verified copy to a new file outside the library
        #[arg(long)]
        export: Option<PathBuf>,
        #[arg(long)]
        mirror: Option<PathBuf>,
    },
    List,
    Status {
        /// Override the configured age limit for this health query.
        #[arg(long, value_parser=clap::value_parser!(u64).range(1..))]
        max_age_seconds: Option<u64>,
    },
    Capabilities,
    Settings,
    Configure {
        file: PathBuf,
    },
    Keygen {
        file: PathBuf,
    },
    Inspect {
        source: String,
    },
    Verify {
        source: String,
    },
    Restore {
        source: String,
        #[arg(long, conflicts_with = "replace")]
        to: Option<PathBuf>,
        #[arg(long, requires = "confirm")]
        replace: bool,
        #[arg(long, requires = "replace")]
        confirm: bool,
    },
    Rollback {
        id: String,
        #[arg(long, required = true)]
        replace: bool,
        #[arg(long, required = true)]
        confirm: bool,
    },
    RecoverSwitch,
    Mirror {
        id: String,
        #[arg(long)]
        mirror: Option<PathBuf>,
    },
    Prune {
        #[arg(long)]
        apply: bool,
    },
}

fn source(store: &Store, s: &str) -> Result<(PathBuf, Option<String>)> {
    if valid_id(s) {
        Ok((store.source(s)?, Some(s.into())))
    } else {
        let path = PathBuf::from(s);
        ensure!(
            path.is_file(),
            "Expected an archive file or known recovery point ID"
        );
        Ok((path, None))
    }
}

pub(super) async fn restore_to(
    store: &Store,
    path: &Path,
    id: Option<&str>,
    target: &Path,
) -> Result<Value> {
    // Validate before touching the destination. Then recheck while staging on
    // its filesystem, including when the destination is itself a volume.
    let preview = scratch(&store.root)?;
    let expected = store.unpack(path, id, preview.path()).await?;
    drop(preview);
    private_dir(target)?;
    ensure!(
        fs::read_dir(target)?.next().is_none() || switch::incomplete(target)?,
        "Recovery requires an empty directory"
    );
    let target = fs::canonicalize(target)?;
    ensure!(
        (!target.starts_with(&store.root)
            || target.starts_with(store.root.join(CONTROL).join("recovered")))
            && !target.starts_with(&store.dest),
        "Choose a separate destination outside the library and backups"
    );
    let _service = exclusive(&target)?;
    let _operation = operation(&target)?;
    for item in fs::read_dir(&target)? {
        ensure!(item?.file_name() == CONTROL, "Recovery destination changed");
    }
    switch::begin_empty(&target)?;
    let stage = scratch(&target)?;
    let m = store.unpack(path, id, stage.path()).await?;
    ensure!(m.id == expected.id, "Source changed during restore");
    switch::promote(&target, stage.path())?;
    Ok(json!({"id":m.id,"restored":true,"destination":target,"alw":m.alw}))
}

async fn run(args: Args, default: Option<PathBuf>, name: &str) -> Result<Value> {
    use Command::*;
    if matches!(args.command, Capabilities) {
        return Ok(json!({"app":APP,"version":VERSION,"build":BUILD,"format":1,
            "profiles":["full"],"encryption":"ALWBAK1","online":true,"rehearsal":"always",
            "mirror":true,"schedule":"external","restore":["preview","to","replace","rollback"]}));
    }
    let root = args.data_dir.or(default).context("Set --data-dir")?;
    private_dir(&root)?;
    let root = fs::canonicalize(root)?;
    let _guard = operation(&root)?;
    if matches!(args.command, RecoverSwitch) {
        let _service = exclusive(&root)?;
        return Ok(json!({"recovered":switch::recover(&root)?}));
    }
    if switch::pending(&root)? {
        let incomplete = switch::incomplete(&root)?;
        if matches!(args.command, Status { .. }) {
            // Do not create a catalog in an otherwise empty recovery target.
            return Ok(json!({"healthy":false,"switchPending":true,
                "recoveryIncomplete":incomplete,"entries":[],"rollbacks":[]}));
        }
        ensure!(!incomplete, "Incomplete first restore. Retry restore --to from the source library");
        bail!("Interrupted restore. Run backup recover-switch");
    }
    // Undo from the saved local generation even if the repository, mirror,
    // recovery key or policy file is unavailable.
    if let Rollback {
        id,
        replace: true,
        confirm: true,
    } = &args.command
    {
        let _service = exclusive(&root)?;
        return tracked(&root, name, async {
            let stage = scratch(&root)?;
            switch::rollback(&root, id, stage.path()).await
        })
        .await;
    }
    let mut settings = super::Settings::load(&root)?;
    match args.command {
        Settings => return Ok(serde_json::to_value(settings)?),
        Configure { file } => {
            let next: super::Settings = read_json(&file)?;
            next.validate()?;
            ensure!(
                !next.require_mirror || next.mirror.is_some(),
                "Configure a mirror path"
            );
            Store::open(&root, next.clone(), args.key_file)?.validate_policy()?;
            write_json(&root.join(CONTROL).join("settings.json"), &next)?;
            return Ok(serde_json::to_value(next)?);
        }
        Keygen { file } => {
            let parent = fs::canonicalize(
                std::path::absolute(&file)?
                    .parent()
                    .context("Invalid key path")?,
            )?;
            ensure!(
                !parent.starts_with(&root),
                "Keep the recovery key outside the library"
            );
            for dir in settings
                .destination
                .iter()
                .chain(settings.mirror.iter())
                .chain(args.destination.iter())
            {
                if dir.exists() {
                    ensure!(
                        !parent.starts_with(fs::canonicalize(dir)?),
                        "Keep keys separate from backups"
                    );
                }
            }
            crypto::generate(&file)?;
            return Ok(json!({"generated":true}));
        }
        _ => {}
    }
    if let Some(dir) = args.destination {
        settings.destination = Some(std::path::absolute(dir)?)
    }
    let job = async {
        match &args.command {
            Create {
                require_encryption,
                require_mirror,
                require_rehearsal,
                mirror,
                ..
            } => {
                settings.require_encryption |= *require_encryption;
                settings.require_mirror |= *require_mirror;
                settings.require_rehearsal |= *require_rehearsal;
                if let Some(path) = mirror {
                    settings.mirror = Some(std::path::absolute(path)?);
                }
            }
            Mirror {
                mirror: Some(path), ..
            } => settings.mirror = Some(std::path::absolute(path)?),
            _ => {}
        }
        let store = Store::open(&root, settings, args.key_file)?;
        match args.command {
            List => Ok(json!(store.list()?)),
            Status { max_age_seconds } => store.status(max_age_seconds),
            Create { reason, export, .. } => {
                let entry = store.create(&reason).await?;
                if let Some(target) = export {
                    store
                        .export(&entry, &target)
                        .with_context(|| Retained(entry["id"].as_str().unwrap().into()))?;
                }
                Ok(entry)
            }
            Mirror { id, .. } => store.check(&store.source(&id)?, Some(&id), true).await,
            Prune { apply } => store.prune(apply).await,
            Verify { source: s } => {
                let (path, id) = source(&store, &s)?;
                store.check(&path, id.as_deref(), false).await
            }
            Inspect { source: s }
            | Restore {
                source: s,
                to: None,
                replace: false,
                ..
            } => {
                let (path, id) = source(&store, &s)?;
                let stage = scratch(&root)?;
                let m = store.unpack(&path, id.as_deref(), stage.path()).await?;
                Ok(json!({"preview":true,"manifest":m,"sha256":hash_file(&path)?}))
            }
            Restore {
                source: s,
                to: Some(dir),
                ..
            } => {
                let (path, id) = source(&store, &s)?;
                restore_to(&store, &path, id.as_deref(), &dir).await
            }
            Restore {
                source: s,
                replace: true,
                confirm: true,
                ..
            } => {
                let _service = exclusive(&root)?;
                let (path, id) = source(&store, &s)?;
                let stage = scratch(&root)?;
                let m = store.unpack(&path, id.as_deref(), stage.path()).await?;
                Ok(
                    json!({"id":m.id,"restored":true,"alw":m.alw,"rollbackId":switch::promote(&root,stage.path())?}),
                )
            }
            _ => bail!("Explicit --replace --confirm required"),
        }
    };
    if matches!(name, "status" | "list" | "inspect") {
        job.await
    } else {
        tracked(&root, name, job).await
    }
}

pub async fn cli(args: impl Iterator<Item = String>, default: Option<PathBuf>) -> i32 {
    let args: Vec<_> = std::iter::once("little-wars backup".to_owned())
        .chain(args)
        .collect();
    let json = args.iter().any(|s| s == "--json");
    use clap::{CommandFactory, FromArgMatches};
    let parsed = Args::command()
        .try_get_matches_from(args)
        .and_then(|matches| {
            Ok((
                matches.subcommand_name().unwrap_or_default().to_owned(),
                Args::from_arg_matches(&matches)?,
            ))
        });
    let (name, args) = match parsed {
        Ok(a) => a,
        Err(e) => {
            if !json || e.exit_code() == 0 {
                let _ = e.print();
            } else {
                println!(
                    "{}",
                    json!({"api":1,"ok":false,"code":2,"command":null,"error":e.to_string()})
                );
            }
            return e.exit_code();
        }
    };
    let (code, value) = match run(args, default, &name).await {
        Ok(data) => (
            0,
            json!({"api":1,"command":name,"ok":true,"code":0,"data":data}),
        ),
        Err(e) => {
            let message = format!("{e:#}");
            let code = if e.is::<Busy>() { 3 } else { 1 };
            (
                code,
                json!({"api":1,"command":name,"ok":false,"code":code,"error":message,"retainedId":retained(&e)}),
            )
        }
    };
    if json {
        println!("{value}")
    } else {
        println!("{value:#}")
    }
    code
}
