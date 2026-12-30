use super::*;
use std::io::{Read, Seek};

#[test]
fn operations_exclude_other_jobs_and_release_on_drop() {
    let dir = tempfile::tempdir().unwrap();
    let (server, guard) = startup(dir.path()).unwrap();
    assert!(operation(dir.path()).is_err());
    drop(guard);
    assert!(operation(dir.path()).is_ok());
    assert!(exclusive(dir.path()).is_err());
    drop(server);
    assert!(startup(dir.path()).is_ok());
}

#[test]
fn authenticated_transport_covers_all_chunks_and_rejects_truncation_and_trailing_bytes()
-> Result<()> {
    let dir = tempfile::tempdir()?;
    let key = dir.path().join("test.alwkey");
    crypto::generate(&key)?;
    let expected = vec![5; (2 << 20) + 3];
    let input = dir.path().join("plain");
    let output = dir.path().join("encrypted");
    fs::write(&input, &expected)?;
    let mut sealed = private_file(&output)?;
    crypto::transform(File::open(&input)?, &mut sealed, &key, true)?;
    let mut decrypted = tempfile::tempfile()?;
    crypto::transform(File::open(&output)?, &mut decrypted, &key, false)?;
    let mut bytes = vec![];
    decrypted.read_to_end(&mut bytes)?;
    assert_eq!(bytes, expected);
    let len = sealed.metadata()?.len();
    for offset in [0, 10, 47, 100, (1 << 20) + 123, len - 1] {
        let mut modified = fs::read(&output)?;
        modified[offset as usize] ^= 1;
        let mut file = tempfile::tempfile()?;
        file.write_all(&modified)?;
        file.rewind()?;
        assert!(crypto::transform(file, &mut tempfile::tempfile()?, &key, false).is_err());
    }
    for n in [len + 1, len - 1] {
        sealed.set_len(n)?;
        assert!(
            crypto::transform(
                File::open(&output)?,
                &mut tempfile::tempfile()?,
                &key,
                false
            )
            .is_err()
        );
    }
    Ok(())
}
