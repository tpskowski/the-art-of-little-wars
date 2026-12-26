fn main() {
    // sqlx::migrate! embeds the directory at compile time. Pick up new files too.
    println!("cargo:rerun-if-changed=migrations");
}
