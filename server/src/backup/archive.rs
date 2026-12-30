use super::*;
use crate::packages::{hash, safe_path};
use library::DB;
use std::{
    collections::BTreeMap,
    io::{self, Read, Seek, Write},
};
use zip::{ZipArchive, ZipWriter, write::SimpleFileOptions};

const MAX_MANIFEST: u64 = 32 << 20;
const MAX_BYTES: u64 = 16 << 30;
pub const MAX_ZIP: u64 = MAX_BYTES + (256 << 20);

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Entry {
    path: String,
    size: u64,
    hash: String,
    from: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Manifest {
    format: u32,
    app: String,
    pub id: String,
    pub created: String,
    profile: String,
    pub version: String,
    build: String,
    schema: String,
    pub instance: String,
    pub reason: String,
    dependencies: Vec<String>,
    files: Vec<Entry>,
    pub alw: Value,
}

impl Manifest {
    fn validate(&self) -> Result<()> {
        ensure!(
            self.format == 1
                && self.app == APP
                && self.profile == "full"
                && self.dependencies.is_empty(),
            "Unsupported backup application, format or dependencies"
        );
        ensure!(
            valid_id(&self.id)
                && valid_id(&self.instance)
                && hex_digest(&self.schema)
                && self.files.len() <= 200_000,
            "Invalid backup manifest"
        );
        let v = semver::Version::parse(&self.version)?;
        let current = semver::Version::parse(VERSION)?;
        ensure!(
            v.major == current.major && v <= current,
            "Use a compatible ALW version (archive {})",
            self.version
        );
        let mut total = 0;
        let mut names = std::collections::HashSet::new();
        for f in &self.files {
            let module = f
                .path
                .strip_prefix("modules/")
                .and_then(|p| p.split_once('/'))
                .is_some_and(|(digest, name)| hex_digest(digest) && safe_path(name));
            ensure!(
                (f.path == DB || module)
                    && f.from == "archive"
                    && hex_digest(&f.hash)
                    && names.insert(f.path.to_ascii_lowercase()),
                "Invalid or duplicate inventory path"
            );
            ensure!(f.size <= MAX_BYTES - total, "Backup size limit exceeded");
            total += f.size;
        }
        ensure!(names.contains(DB), "Missing database");
        Ok(())
    }
}

pub fn pack(
    root: &Path,
    desc: library::Description,
    instance: String,
    reason: &str,
    mut output: &mut File,
) -> Result<Manifest> {
    let mut all = desc.inventory;
    all.insert(DB.to_owned(), hash_file(&root.join(DB))?);
    let mut files = vec![];
    for (path, hash) in all {
        let size = fs::metadata(root.join(&path))?.len();
        files.push(Entry {
            path,
            size,
            hash,
            from: "archive".into(),
        });
    }
    let manifest = Manifest {
        format: 1,
        app: APP.into(),
        id: new_id(),
        created: desc.created,
        profile: "full".into(),
        version: VERSION.into(),
        build: BUILD.into(),
        schema: desc.schema,
        instance,
        reason: reason.into(),
        dependencies: vec![],
        files,
        alw: desc.details,
    };
    manifest.validate()?;
    let mut bytes = serde_json::to_vec_pretty(&manifest)?;
    bytes.push(b'\n');
    ensure!(bytes.len() as u64 <= MAX_MANIFEST, "Manifest too large");
    let mut zip = ZipWriter::new(&mut output);
    let options = SimpleFileOptions::default().unix_permissions(0o600);
    zip.start_file("manifest.json", options)?;
    zip.write_all(&bytes)?;
    zip.start_file("manifest.sha256", options)?;
    zip.write_all(hash(&bytes).as_bytes())?;
    for entry in &manifest.files {
        zip.start_file(&entry.path, options.large_file(entry.size >= 0xffff_ffff))?;
        io::copy(&mut File::open(root.join(&entry.path))?, &mut zip)?;
    }
    zip.finish()?;
    output.rewind()?;
    Ok(manifest)
}

fn small(zip: &mut ZipArchive<File>, name: &str, max: u64) -> Result<Vec<u8>> {
    let file = zip.by_name(name)?;
    ensure!(
        file.is_file() && file.size() <= max,
        "Invalid manifest entry"
    );
    let mut bytes = Vec::new();
    file.take(max + 1).read_to_end(&mut bytes)?;
    ensure!(bytes.len() as u64 <= max, "Manifest size limit exceeded");
    Ok(bytes)
}

fn unpack(input: File, stage: &Path) -> Result<Manifest> {
    ensure!(input.metadata()?.len() <= MAX_ZIP, "Archive too large");
    let mut zip = ZipArchive::new(input)?;
    ensure!(
        zip.len() <= 200_002 && !zip.has_overlapping_files()?,
        "Invalid ZIP layout"
    );
    let bytes = small(&mut zip, "manifest.json", MAX_MANIFEST)?;
    ensure!(
        small(&mut zip, "manifest.sha256", 64)? == hash(&bytes).as_bytes(),
        "Manifest checksum mismatch"
    );
    let manifest: Manifest = serde_json::from_slice(&bytes)?;
    manifest.validate()?;
    ensure!(
        zip.len() == manifest.files.len() + 2,
        "Unexpected archive contents"
    );
    fs::create_dir(stage.join("modules"))?;
    // Use only the validated, portable inventory paths. Never extract ZIP paths directly.
    for entry in &manifest.files {
        let item = zip.by_name(&entry.path)?;
        ensure!(
            item.is_file() && item.size() == entry.size,
            "Invalid entry: {}",
            entry.path
        );
        let path = stage.join(&entry.path);
        fs::create_dir_all(path.parent().unwrap())?;
        let mut file = private_file(&path)?;
        ensure!(
            io::copy(&mut item.take(entry.size + 1), &mut file)? == entry.size
                && hash_file(&path)? == entry.hash,
            "Checksum or length mismatch: {}",
            entry.path
        );
        file.sync_all()?;
    }
    Ok(manifest)
}

pub async fn verify(
    file: &Path,
    encrypted: bool,
    key: Option<&Path>,
    stage: &Path,
) -> Result<Manifest> {
    let mut input = File::open(file)?;
    ensure!(input.metadata()?.is_file(), "Expected a regular file");
    if encrypted {
        let mut tmp = tempfile::tempfile_in(stage)?;
        crypto::transform(
            input,
            &mut tmp,
            key.context("Supply LW_BACKUP_KEY_FILE or --key-file")?,
            false,
        )?;
        input = tmp;
    }
    let m = unpack(input, stage)?;
    let desc = library::describe(stage).await?;
    let registered: BTreeMap<_, _> = m
        .files
        .iter()
        .filter(|e| e.path != DB)
        .map(|e| (e.path.clone(), e.hash.clone()))
        .collect();
    ensure!(
        desc.inventory == registered && desc.schema == m.schema && desc.details == m.alw,
        "Database, registry and manifest disagree"
    );
    library::rehearse(stage).await?;
    Ok(m)
}
