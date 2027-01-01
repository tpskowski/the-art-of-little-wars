use super::*;
use archive::Manifest;

#[derive(Clone, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct Settings {
    pub destination: Option<PathBuf>,
    pub mirror: Option<PathBuf>,
    pub keep: usize,
    pub max_age_seconds: Option<u64>,
    pub require_encryption: bool,
    pub require_mirror: bool,
    pub require_rehearsal: bool,
    pub before_system_update: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            destination: None,
            mirror: None,
            keep: 7,
            max_age_seconds: None,
            require_encryption: false,
            require_mirror: false,
            require_rehearsal: false,
            before_system_update: true,
        }
    }
}

impl Settings {
    pub fn load(root: &Path) -> Result<Self> {
        let path = root.join(CONTROL).join("settings.json");
        let settings: Self = if path.try_exists()? {
            read_json(&path)?
        } else {
            Self::default()
        };
        settings.validate()?;
        Ok(settings)
    }
    pub fn validate(&self) -> Result<()> {
        ensure!(
            self.max_age_seconds != Some(0),
            "maxAgeSeconds must be positive"
        );
        ensure!(
            self.keep > 0,
            "Retention must preserve at least one verified recovery point"
        );
        for path in self.destination.iter().chain(self.mirror.iter()) {
            ensure!(
                path.is_absolute(),
                "Configure absolute destination and mirror paths"
            );
        }
        Ok(())
    }
}

pub struct Store {
    pub root: PathBuf,
    pub dest: PathBuf,
    pub key: Option<PathBuf>,
    pub settings: Settings,
    pub instance: String,
}

fn separate(a: &Path, b: &Path) -> Result<()> {
    ensure!(
        !a.starts_with(b)
            && !b.starts_with(a)
            && (!b.try_exists()? || !same_file::is_same_file(a, b)?),
        "Backup paths must be separate"
    );
    Ok(())
}

// An offline mount can be configured before it exists. Resolve all existing
// ancestors now and revalidate the actual directory on every subsequent use.
fn resolved_path(path: &Path) -> Result<PathBuf> {
    let mut ancestor = path;
    while !ancestor.try_exists()? {
        ensure!(ancestor.file_name().is_some(), "Invalid mirror path");
        ancestor = ancestor.parent().context("Missing mirror parent")?;
    }
    Ok(fs::canonicalize(ancestor)?.join(path.strip_prefix(ancestor)?))
}

impl Store {
    pub fn open(root: &Path, settings: Settings, key: Option<PathBuf>) -> Result<Self> {
        settings.validate()?;
        let root = fs::canonicalize(root)?;
        let dest = settings
            .destination
            .clone()
            .unwrap_or_else(|| root.join("alw-backups"));
        private_dir(&dest)?;
        let dest = fs::canonicalize(dest)?;
        ensure!(
            dest != root
                && !dest.starts_with(root.join(CONTROL))
                && !dest.starts_with(root.join("modules")),
            "Invalid backup destination"
        );
        let key = key.or_else(|| std::env::var_os("LW_BACKUP_KEY_FILE").map(PathBuf::from));
        if let Some(path) = &key
            && path.exists()
        {
            let file = fs::canonicalize(path)?;
            separate(&file, &root)?;
            separate(&file, &dest)?;
        }
        let control = root.join(CONTROL);
        private_dir(&control.join("records"))?;
        let identity = control.join("instance.json");
        let instance: String = if identity.try_exists()? {
            read_json(&identity)?
        } else {
            let id = new_id();
            write_json(&identity, &id)?;
            id
        };
        ensure!(valid_id(&instance), "Invalid installation identity");
        Ok(Self {
            root,
            dest,
            key,
            settings,
            instance,
        })
    }

    fn record_path(&self, id: &str) -> PathBuf {
        self.root
            .join(CONTROL)
            .join("records")
            .join(format!("{id}.json"))
    }

    pub fn source(&self, id: &str) -> Result<PathBuf> {
        ensure!(valid_id(id), "Expected a backup ID");
        let plain = self.dest.join(format!("{id}.alwbackup.zip"));
        let enc = self.dest.join(format!("{id}.alwbackup.zip.enc"));
        ensure!(
            plain.try_exists()? != enc.try_exists()?,
            "Missing or ambiguous recovery point"
        );
        let path = if enc.exists() { enc } else { plain };
        ensure!(
            path.symlink_metadata()?.is_file(),
            "Expected a regular archive"
        );
        Ok(path)
    }

    pub fn validate_policy(&self) -> Result<()> {
        if self.settings.mirror.is_some() {
            self.mirror_dir(false)?;
        }
        Ok(())
    }

    fn mirror_dir(&self, mounted: bool) -> Result<PathBuf> {
        let folder = self
            .settings
            .mirror
            .as_ref()
            .context("No mirror configured")?;
        let mirror = resolved_path(folder)?;
        if mounted || mirror.try_exists()? {
            ensure!(mirror.is_dir(), "Mount the mirror destination first");
        }
        separate(&self.dest, &mirror)?;
        separate(&self.root, &mirror)?;
        if let Some(key) = &self.key
            && key.try_exists()?
        {
            separate(&fs::canonicalize(key)?, &mirror)?;
        }
        Ok(mirror)
    }

    fn mirror_stamp(&self, path: &Path, digest: Option<&str>) -> Result<String> {
        let target = self
            .mirror_dir(true)?
            .join(path.file_name().context("Invalid archive name")?);
        let meta = target.symlink_metadata()?;
        ensure!(
            meta.is_file()
                && meta.len() == path.metadata()?.len()
                && !same_file::is_same_file(path, &target)?,
            "Expected a separate mirror file"
        );
        if let Some(expected) = digest {
            ensure!(hash_file(&target)? == expected, "Mirror checksum mismatch");
        }
        Ok(crate::packages::hash(
            format!("{}:{}", target.display(), modified(&meta)?).as_bytes(),
        ))
    }

    fn mirror_to(&self, path: &Path, digest: &str) -> Result<()> {
        let mirror = self.mirror_dir(true)?;
        let _mirror = lock(&mirror, ".alw.lock")?;
        self.copy_checked(path, digest, &mirror.join(path.file_name().unwrap()), true)
    }

    pub fn export(&self, entry: &Value, target: &Path) -> Result<()> {
        let id = entry["id"].as_str().context("Missing backup ID")?;
        let path = self.source(id)?;
        let dir = fs::canonicalize(
            std::path::absolute(target)?
                .parent()
                .context("Invalid export path")?,
        )?;
        ensure!(
            !dir.starts_with(&self.root) && !target.try_exists()?,
            "Choose a new file outside the library"
        );
        ensure!(
            (target.extension().is_some_and(|ext| ext == "enc")) == (entry["encrypted"] == true),
            "Use .enc only for encrypted exports"
        );
        self.copy_checked(
            &path,
            entry["sha256"].as_str().context("Missing digest")?,
            target,
            false,
        )
    }

    // Only under the destination lock. Never remove another installation's
    // partial uploads, completed files, or arbitrary system temporary files.
    fn partial(&self, dir: &Path) -> Result<NamedTempFile> {
        let prefix = format!(".alw-{}-", self.instance);
        for entry in fs::read_dir(dir)? {
            let item = entry?;
            let name = item.file_name();
            let name = name.to_string_lossy();
            if name.starts_with(&prefix)
                && name.ends_with(".partial")
                && item.file_type()?.is_file()
            {
                fs::remove_file(item.path())?;
            }
        }
        Ok(tempfile::Builder::new()
            .prefix(&prefix)
            .suffix(".partial")
            .tempfile_in(dir)?)
    }

    fn copy_checked(&self, path: &Path, digest: &str, target: &Path, managed: bool) -> Result<()> {
        let mirror = std::path::absolute(target)?;
        let mirror = mirror.parent().context("Missing destination directory")?;
        if !target.try_exists()? {
            let mut out = if managed {
                self.partial(mirror)?
            } else {
                NamedTempFile::new_in(mirror)?
            };
            io::copy(&mut File::open(path)?, &mut out)?;
            out.as_file().sync_all()?;
            ensure!(hash_file(out.path())? == digest, "Mirror checksum mismatch");
            out.persist_noclobber(target)?;
            sync_dir(mirror)?;
        }
        ensure!(
            target.symlink_metadata()?.is_file() && hash_file(target)? == digest,
            "Conflicting mirror contents"
        );
        Ok(())
    }

    pub fn list(&self) -> Result<Vec<Value>> {
        let mut entries = Vec::new();
        let schema = library::schema_version();
        for item in fs::read_dir(&self.dest)? {
            let item = item?;
            if !item.file_type()?.is_file() {
                continue;
            }
            let name = item.file_name();
            let Some(name) = name.to_str() else { continue };
            let Some(id) = name
                .strip_suffix(".enc")
                .unwrap_or(name)
                .strip_suffix(".alwbackup.zip")
            else {
                continue;
            };
            if !valid_id(id) {
                continue;
            }
            let mut value = read_json::<Value>(&self.record_path(id))
                .unwrap_or_else(|_| json!({"id":id,"verified":false}));
            let meta = item.metadata()?;
            // Verification by a previous schema cannot qualify a point for
            // health or retention. Keep the file and allow explicit verification.
            if value["verifiedSchema"] != schema
                || value["bytes"] != meta.len()
                || value["file"] != name
                || value["modified"] != modified(&meta)?
                || value["id"] != id
            {
                value["id"] = id.into();
                value["verified"] = false.into();
                value["rehearsed"] = false.into();
                value["mirrored"] = false.into();
            } else if value["mirrored"] == true {
                value["mirrored"] = json!(
                    self.mirror_stamp(&item.path(), None)
                        .is_ok_and(|stamp| value["mirrorStamp"] == stamp)
                );
            }
            value["file"] = name.into();
            value["encrypted"] = name.ends_with(".enc").into();
            entries.push(value);
        }
        entries.sort_by_cached_key(|v| {
            std::cmp::Reverse(v["created"].as_str().unwrap_or("").to_owned())
        });
        Ok(entries)
    }

    pub fn status(&self, max_age: Option<u64>) -> Result<Value> {
        let control = self.root.join(CONTROL);
        let last = control.join("last.json");
        let last: Value = if last.try_exists()? {
            read_json(&last)?
        } else {
            Value::Null
        };
        let mut rollbacks = vec![];
        if control.join("rollback").is_dir() {
            for dir in fs::read_dir(control.join("rollback"))? {
                let dir = dir?;
                if dir.path().join(library::DB).is_file() && dir.file_type()?.is_dir() {
                    rollbacks.push(dir.file_name().to_string_lossy().to_string());
                }
            }
        }
        let entries = self.list()?;
        let pending = switch::pending(&self.root)?;
        let max_age = max_age.or(self.settings.max_age_seconds);
        let newest = entries.iter().find(|v| {
            v["verified"] == true
                && v["instance"] == self.instance
                && (!self.settings.require_encryption || v["encrypted"] == true)
                && (!self.settings.require_mirror || v["mirrored"] == true)
        });
        let age = newest
            .and_then(|v| v["created"].as_str())
            .and_then(|stamp| {
                time::OffsetDateTime::parse(stamp, &time::format_description::well_known::Rfc3339)
                    .ok()
            })
            .and_then(|t| {
                u64::try_from(i128::from(crate::millis()) - t.unix_timestamp_nanos() / 1_000_000)
                    .ok()
            });
        let stale =
            max_age.is_some_and(|limit| age.is_none_or(|ms| ms > limit.saturating_mul(1000)));
        let healthy = !pending
            && !stale
            && age.is_some()
            && last["state"] != "failed"
            && last["state"] != "pending";
        Ok(
            json!({"instance":self.instance,"version":VERSION,"build":BUILD,"healthy":healthy,
            "maxAgeSeconds":max_age, "ageSeconds":age.map(|ms|ms/1000), "stale":stale,
            "recoveryIncomplete":switch::incomplete(&self.root)?,
            "last":last,"switchPending":pending,"rollbacks":rollbacks,"entries":entries,
            "keep":self.settings.keep,"keyConfigured":self.key.is_some(),"mirrorConfigured":self.settings.mirror.is_some()}),
        )
    }

    pub async fn create(&self, reason: &str) -> Result<Value> {
        let encrypted = self.key.is_some();
        ensure!(
            encrypted || !self.settings.require_encryption,
            "Encryption required. Supply a recovery key"
        );
        let _repo = lock(&self.dest, ".alw.lock")?;
        let work = scratch(&self.root)?;
        let stage = work.path();
        let desc = library::capture(&self.root, stage).await?;
        let mut tmp = self.partial(&self.dest)?;
        let m = if let Some(key) = &self.key {
            let mut plain = tempfile::tempfile_in(stage)?;
            let m = archive::pack(stage, desc, self.instance.clone(), reason, &mut plain)?;
            crypto::transform(plain, tmp.as_file_mut(), key, true)?;
            m
        } else {
            archive::pack(
                stage,
                desc,
                self.instance.clone(),
                reason,
                tmp.as_file_mut(),
            )?
        };
        tmp.as_file().sync_all()?;
        let file = format!(
            "{}.alwbackup.zip{}",
            m.id,
            if encrypted { ".enc" } else { "" }
        );
        let path = self.dest.join(file);
        drop(work);
        // Publish only a complete archive. If rehearsal or replication fails,
        // leave the completed bytes discoverable for diagnosis and repair.
        tmp.persist_noclobber(&path)?;
        sync_dir(&self.dest).with_context(|| Retained(m.id.clone()))?;
        self.check(
            &path,
            Some(&m.id),
            self.settings.mirror.is_some() || self.settings.require_mirror,
        )
        .await
        .with_context(|| Retained(m.id.clone()))
    }

    pub async fn unpack(&self, path: &Path, id: Option<&str>, stage: &Path) -> Result<Manifest> {
        let encrypted = path.extension().is_some_and(|e| e == "enc");
        ensure!(
            encrypted || !self.settings.require_encryption,
            "Encrypted archive required"
        );
        let m = archive::verify(path, encrypted, self.key.as_deref(), stage).await?;
        if let Some(id) = id {
            ensure!(id == m.id, "Backup ID does not match manifest");
            let record = self.record_path(id);
            if record.try_exists()? {
                ensure!(
                    read_json::<Value>(&record)?["sha256"] == hash_file(path)?,
                    "Archive changed since verification"
                );
            }
        }
        Ok(m)
    }

    pub async fn check(&self, path: &Path, id: Option<&str>, mirror: bool) -> Result<Value> {
        let stage = scratch(&self.root)?;
        let digest = hash_file(path)?;
        let m = self.unpack(path, id, stage.path()).await?;
        let meta = path.metadata()?;
        ensure!(
            hash_file(path)? == digest,
            "Archive changed during verification"
        );
        let mut entry = json!({"id":m.id,"version":m.version,"created":m.created,"instance":m.instance,"reason":m.reason,
            "alw":m.alw,"sha256":digest,"verified":true,"rehearsed":true,"verifiedAt":crate::millis(),
            "verifiedSchema":library::schema_version(),
            "file":path.file_name().unwrap().to_string_lossy(),"bytes":meta.len(),"modified":modified(&meta)?,
            "encrypted":path.extension().is_some_and(|e|e=="enc"),"mirrored":false});
        let record = self.record_path(&m.id);
        if let Ok(stamp) = self.mirror_stamp(path, Some(&digest)) {
            entry["mirrorStamp"] = stamp.into();
            entry["mirrored"] = true.into();
        }
        if id.is_some() {
            write_json(&record, &entry)?;
        }
        if mirror {
            self.mirror_to(path, &digest)?;
            entry["mirrorStamp"] = self.mirror_stamp(path, Some(&digest))?.into();
            entry["mirrored"] = true.into();
            if id.is_some() {
                write_json(&record, &entry)?;
            }
        }
        Ok(entry)
    }

    pub async fn prune(&self, apply: bool) -> Result<Value> {
        self.validate_policy()?;
        if self.settings.require_mirror {
            self.mirror_dir(true)?;
        }
        let _repo = lock(&self.dest, ".alw.lock")?;
        let mut keep = self.settings.keep;
        let mut candidates = vec![];
        for entry in self.list()? {
            if entry["instance"] != self.instance || entry["verified"] != true {
                continue;
            }
            let id = entry["id"].as_str().context("Invalid catalog ID")?;
            let path = self.source(id)?;
            // Validate survivors again before allowing the first deletion.
            let result = self.check(&path, Some(id), false).await?;
            if self.settings.require_mirror && result["mirrored"] != true {
                continue;
            }
            if keep > 0 {
                keep -= 1;
            } else {
                candidates.push(id.to_owned());
            }
        }
        if apply {
            for id in &candidates {
                fs::remove_file(self.source(id)?)?;
                fs::remove_file(self.record_path(id))?;
            }
            sync_dir(&self.dest)?;
        }
        Ok(json!({"applied":apply,"candidates":candidates}))
    }
}

fn modified(meta: &fs::Metadata) -> Result<u64> {
    Ok(meta
        .modified()?
        .duration_since(std::time::UNIX_EPOCH)?
        .as_millis() as u64)
}
