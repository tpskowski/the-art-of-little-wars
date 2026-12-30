//! Authenticated, bounded-memory transport. The ZIP itself is independent of encryption.
use super::*;
use rand::{RngCore, rngs::OsRng};
use ring::{aead, hkdf};
use std::io::{Read, Seek, Write};

const MAGIC: &[u8; 8] = b"ALWBAK1\n";
const CHUNK: usize = 1024 * 1024;

pub fn generate(path: &Path) -> Result<()> {
    let mut file = private_file(path)?;
    let mut bytes = [0u8; 32];
    OsRng
        .try_fill_bytes(&mut bytes)
        .map_err(|_| anyhow!("Random source unavailable"))?;
    writeln!(file, "{}", hex::encode(bytes))?;
    file.sync_all()?;
    Ok(())
}

pub fn transform(mut input: File, output: &mut File, key_path: &Path, encrypt: bool) -> Result<()> {
    let key = fs::read_to_string(key_path).context("Cannot read recovery key")?;
    let mut raw = [0u8; 32];
    hex::decode_to_slice(key.trim(), &mut raw)
        .context("Expected a hex-encoded 32-byte recovery key")?;
    let mut salt = [0u8; 32];
    let mut len = input.metadata()?.len();
    if encrypt {
        OsRng
            .try_fill_bytes(&mut salt)
            .map_err(|_| anyhow!("Random source unavailable"))?;
        output.write_all(MAGIC)?;
        output.write_all(&salt)?;
        output.write_all(&len.to_be_bytes())?;
    } else {
        let mut magic = [0; 8];
        input.read_exact(&mut magic)?;
        ensure!(&magic == MAGIC, "Unrecognized encrypted archive");
        input.read_exact(&mut salt)?;
        let mut size = [0; 8];
        input.read_exact(&mut size)?;
        len = u64::from_be_bytes(size);
    }
    ensure!(
        len > 0 && len <= super::archive::MAX_ZIP,
        "Invalid encrypted archive size"
    );
    let prk = hkdf::Salt::new(hkdf::HKDF_SHA256, &salt).extract(&raw);
    let okm = prk
        .expand(&[MAGIC], &aead::AES_256_GCM)
        .map_err(|_| anyhow!("Key derivation failed"))?;
    let key = aead::LessSafeKey::new(aead::UnboundKey::from(okm));
    let aad = [MAGIC.as_slice(), &len.to_be_bytes()].concat();
    let mut buf = Vec::with_capacity(CHUNK + 16);
    for index in 0..len.div_ceil(CHUNK as u64) {
        let mut nonce = [0u8; 12];
        nonce[4..].copy_from_slice(&index.to_be_bytes());
        let nonce = aead::Nonce::assume_unique_for_key(nonce);
        let size = (len - index * CHUNK as u64).min(CHUNK as u64) as usize;
        buf.resize(if encrypt { size } else { size + 16 }, 0);
        input.read_exact(&mut buf)?;
        let aad = aead::Aad::from(&aad);
        if encrypt {
            key.seal_in_place_append_tag(nonce, aad, &mut buf)
                .map_err(|_| anyhow!("Encryption failed"))?;
            output.write_all(&buf)?;
        } else {
            let bytes = key
                .open_in_place(nonce, aad, &mut buf)
                .map_err(|_| anyhow!("Authentication failed. Check key and archive."))?;
            output.write_all(bytes)?;
        }
    }
    ensure!(
        input.stream_position()? == input.metadata()?.len(),
        "Trailing archive bytes"
    );
    output.rewind()?;
    Ok(())
}
