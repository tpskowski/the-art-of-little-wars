//! Validate the package before publication or isolated conversion.
use crate::error::{Error, Result};
use serde::{
    Deserialize, Serialize,
    de::{self, MapAccess, Visitor},
};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashSet},
    fmt, fs,
    io::{Cursor, Read},
    path::Path,
};
use tempfile::TempDir;
use zip::ZipArchive;

pub const ARCHIVE_LIMIT: usize = 24 * 1024 * 1024;
const EXPANDED_LIMIT: u64 = 64 * 1024 * 1024;
const FILE_LIMIT: u64 = 12 * 1024 * 1024;
const ENTRY_LIMIT: usize = 2048;
fn is_zero(value: &u32) -> bool {
    *value == 0
}
pub type Inventory = BTreeMap<String, String>;

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Manifest {
    pub id: String,
    pub title: String,
    pub version: String,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub epoch: u32,
    pub host_api: u32,
    pub document_schema: u32,
    pub rules: String,
    pub catalog: String,
    pub ui: String,
    pub styles: String,
    pub labels: Labels,
    #[serde(default)]
    pub examples: Vec<String>,
    #[serde(default)]
    pub capabilities: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub history: Vec<HistoryEntry>,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct HistoryEntry {
    pub version: String,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub epoch: u32,
    pub notes: String,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Labels {
    pub singular: String,
    pub plural: String,
    pub count: String,
}

pub struct Staged {
    pub temp: TempDir,
    pub digest: String,
    pub manifest: Manifest,
    pub inventory: Inventory,
}

pub fn hash(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

fn invalid_zip(_: zip::result::ZipError) -> Error {
    Error::invalid("Could not read the ZIP archive. Repack this module with the SDK.")
}

// Only simple portable paths under the release directory. The same check is
// used before extracting files and resolving a request for a public asset.
pub fn safe_path(path: &str) -> bool {
    if path.is_empty() || path.len() > 192 {
        return false;
    }
    path.split('/').all(|part| {
        let stem = part.split('.').next().unwrap_or("").to_ascii_uppercase();
        let device = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
            || (stem.len() == 4
                && (stem.starts_with("COM") || stem.starts_with("LPT"))
                && stem.as_bytes()[3].is_ascii_digit());
        !device
            && !part.is_empty()
            && !part.starts_with('.')
            && !part.ends_with('.')
            && part
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'.' | b'_'))
    })
}

pub fn media_type(name: &str) -> Option<&'static str> {
    Some(match name.rsplit_once('.')?.1 {
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "woff2" => "font/woff2",
        "txt" => "text/plain; charset=utf-8",
        _ => return None,
    })
}

pub fn valid_system_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && !id.starts_with('-')
        && !id.ends_with('-')
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn validate(manifest: &Manifest, inventory: &Inventory) -> Result<()> {
    let m = manifest;
    if m.host_api != 1 || m.document_schema == 0 {
        return Err(Error::invalid(
            "This server supports host API 1 and positive document schema versions.",
        ));
    }
    if !valid_system_id(&m.id)
        || m.version.len() > 64
        || semver::Version::parse(&m.version).is_err()
    {
        return Err(Error::invalid(
            "The system ID or release version is invalid.",
        ));
    }
    let mut seen = HashSet::new();
    for entry in &m.history {
        if entry.version.len() > 64
            || semver::Version::parse(&entry.version).is_err()
            || !seen.insert(&entry.version)
            || entry.notes.trim().is_empty()
            || entry.notes.chars().count() > 4096
            || (entry.version == m.version && entry.epoch != m.epoch)
            || crate::releases::precedence(entry.epoch, &entry.version)
                > crate::releases::precedence(m.epoch, &m.version)
        {
            return Err(Error::invalid("Invalid game version history."));
        }
    }
    if !seen.is_empty() && !seen.contains(&m.version) {
        return Err(Error::invalid(
            "Include release notes for the current version.",
        ));
    }
    for field in [
        &m.title,
        &m.labels.singular,
        &m.labels.plural,
        &m.labels.count,
    ] {
        if field.trim().is_empty() || field.len() > 96 || field.chars().any(char::is_control) {
            return Err(Error::invalid(
                "A label in the manifest is missing or invalid.",
            ));
        }
    }
    if m.capabilities.iter().any(|s| {
        !matches!(
            s.as_str(),
            "print" | "settings" | "migrate" | "auto-migrate"
        )
    }) {
        return Err(Error::invalid("Unsupported module capability."));
    }
    for values in [&m.capabilities, &m.examples] {
        if values.iter().collect::<HashSet<_>>().len() != values.len() {
            return Err(Error::invalid(
                "Duplicate capability or example in manifest.",
            ));
        }
    }
    for (path, suffix) in [
        (&m.catalog, ".json"),
        (&m.rules, ".mjs"),
        (&m.ui, ".mjs"),
        (&m.styles, ".css"),
    ]
    .into_iter()
    .chain(m.examples.iter().map(|p| (p, ".json")))
    {
        if !inventory.contains_key(path) || !path.ends_with(suffix) || path == "manifest.json" {
            return Err(Error::invalid(format!(
                "Missing or invalid module file: {path}"
            )));
        }
    }
    Ok(())
}

// Duplicate keys must not silently replace earlier checksums.
struct Checksums;
impl<'de> Visitor<'de> for Checksums {
    type Value = Inventory;
    fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("a path-to-SHA256 map")
    }
    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> std::result::Result<Inventory, A::Error> {
        let mut files = Inventory::new();
        while let Some((name, hash)) = map.next_entry::<String, String>()? {
            if files.insert(name, hash).is_some() {
                return Err(de::Error::custom("duplicate file"));
            }
        }
        Ok(files)
    }
}

// The SDK emits a standard single-disk ZIP with no comment. Checking the
// entry count separately matters because zip indexes equal names only once.
fn count_entries(bytes: &[u8]) -> Result<usize> {
    let bad = || Error::invalid("Use a single-disk ZIP without a comment.");
    let footer = bytes
        .get(bytes.len().checked_sub(22).ok_or_else(bad)?..)
        .ok_or_else(bad)?;
    if &footer[..8] != b"PK\x05\x06\0\0\0\0"
        || footer[8..10] != footer[10..12]
        || footer[20..] != [0, 0]
    {
        return Err(bad());
    }
    let count = u16::from_le_bytes([footer[10], footer[11]]) as usize;
    if count == 0 || count > ENTRY_LIMIT {
        return Err(Error::invalid("A package must contain 1–2048 entries."));
    }
    Ok(count)
}

pub fn stage(root: &Path, bytes: &[u8]) -> Result<Staged> {
    if bytes.len() > ARCHIVE_LIMIT {
        return Err(Error::invalid("The archive exceeds 24 MiB."));
    }
    let count = count_entries(bytes)?;
    let mut zip = ZipArchive::new(Cursor::new(bytes)).map_err(invalid_zip)?;
    if zip.len() != count
        || zip.offset() != 0
        || zip.has_overlapping_files().map_err(invalid_zip)?
    {
        return Err(Error::invalid(
            "The ZIP contains duplicate or overlapping entries.",
        ));
    }
    let temp = tempfile::Builder::new()
        .prefix(".incoming-")
        .tempdir_in(root)?;
    let mut inventory = Inventory::new();
    let mut paths = HashSet::new();
    let mut directories = HashSet::new();
    let mut total = 0;
    let mut declared = None;
    let mut manifest = None;
    for i in 0..zip.len() {
        let file = zip.by_index(i).map_err(invalid_zip)?;
        let name = file.name().to_owned();
        let folded = name.to_ascii_lowercase();
        if !safe_path(&name)
            || name.as_bytes() != file.name_raw()
            || directories.contains(&folded)
            || !paths.insert(folded.clone())
            || file.encrypted()
            || !file.is_file()
            || file.is_symlink()
            || media_type(&name).is_none()
            || file
                .unix_mode()
                .is_some_and(|mode| !matches!(mode & 0o170000, 0 | 0o100000))
        {
            return Err(Error::invalid(
                "Unsafe, duplicated or unsupported file in package.",
            ));
        }
        for (end, _) in folded.match_indices('/') {
            let directory = &folded[..end];
            if paths.contains(directory) {
                return Err(Error::invalid("A file cannot also be a package directory."));
            }
            directories.insert(directory.to_owned());
        }
        let limit = match name.as_str() {
            "manifest.json" => 64 * 1024,
            "checksums.json" => 1024 * 1024,
            _ => FILE_LIMIT,
        }
        .min(EXPANDED_LIMIT - total);
        let expected = file.size();
        if expected > limit {
            return Err(Error::invalid(
                "A file or the expanded package exceeds its size limit.",
            ));
        }
        let mut data = Vec::new();
        file.take(limit + 1)
            .read_to_end(&mut data)
            .map_err(|_| Error::invalid("Damaged ZIP entry."))?;
        if data.len() as u64 != expected {
            return Err(Error::invalid("ZIP entry size mismatch."));
        }
        total += expected;
        if name == "checksums.json" {
            let mut parser = serde_json::Deserializer::from_slice(&data);
            declared = Some(
                serde::Deserializer::deserialize_map(&mut parser, Checksums)
                    .and_then(|value| parser.end().map(|_| value))
                    .map_err(|_| Error::invalid("Invalid checksums.json."))?,
            );
            continue;
        }
        if name.ends_with(".json") && name != "manifest.json" {
            serde_json::from_slice::<serde::de::IgnoredAny>(&data)
                .map_err(|_| Error::invalid(format!("Unreadable JSON file: {name}")))?;
        }
        if name == "manifest.json" {
            manifest = Some(
                serde_json::from_slice::<Manifest>(&data)
                    .map_err(|e| Error::invalid(format!("Invalid manifest: {e}")))?,
            );
        }
        let path = temp.path().join(&name);
        if let Some(dir) = path.parent() {
            fs::create_dir_all(dir)?;
        }
        fs::write(path, &data)?;
        inventory.insert(name, hash(&data));
    }
    let manifest = manifest.ok_or_else(|| Error::invalid("Missing manifest.json."))?;
    if declared.as_ref() != Some(&inventory) {
        return Err(Error::invalid("The archive does not match checksums.json."));
    }
    validate(&manifest, &inventory)?;
    Ok(Staged {
        temp,
        digest: hash(bytes),
        manifest,
        inventory,
    })
}
