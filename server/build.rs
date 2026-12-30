fn main() {
    println!("cargo:rerun-if-env-changed=ALW_BUILD_REVISION");
    let revision = std::env::var("ALW_BUILD_REVISION").unwrap_or_default();
    let build = if revision.is_empty() {
        "unknown"
    } else {
        assert!(revision.len() == 40 && revision.bytes().all(|b| b.is_ascii_hexdigit()));
        &revision
    };
    println!("cargo:rustc-env=ALW_BUILD_REVISION={build}");
    // sqlx::migrate! embeds the directory at compile time. Pick up new files too.
    println!("cargo:rerun-if-changed=migrations");
}
