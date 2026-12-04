//! Exported files (images, a copy of the diagram) written where the user chose in the save
//! dialog. The web app sends the bytes as the raw request body and the path in a header,
//! percent-encoded because header values are ASCII.

use std::fs;
use std::path::{Path, PathBuf};

/// Header holding the percent-encoded target path.
pub const PATH_HEADER: &str = "path";

/// Decodes `%XX` escapes (as `encodeURIComponent` writes them) into a path.
pub fn decode_path(encoded: &str) -> Option<PathBuf> {
    let bytes = encoded.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    let path = PathBuf::from(String::from_utf8(out).ok()?);
    path.is_absolute().then_some(path)
}

/// Writes `data` to `path`, replacing the file (the save dialog asked).
pub fn write(path: &Path, data: &[u8]) -> Result<(), String> {
    fs::write(path, data).map_err(|e| format!("Could not save {}: {e}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_encoded_paths() {
        let root = if cfg!(windows) { "C:%5C" } else { "%2F" };
        let decoded = decode_path(&format!("{root}d%20x%2FCaf%C3%A9.svg")).unwrap();
        assert!(decoded.ends_with("d x/Café.svg"), "{decoded:?}");
        assert_eq!(decode_path("%2"), None, "truncated escape");
        assert_eq!(decode_path("%zz"), None, "not hex");
        assert_eq!(decode_path("relative.svg"), None, "not absolute");
    }

    #[test]
    fn writes_the_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("out é.png");
        write(&path, &[0x89, b'P', b'N', b'G']).unwrap();
        assert_eq!(fs::read(&path).unwrap(), [0x89, b'P', b'N', b'G']);
        assert!(write(&dir.path().join("missing/x.png"), b"x").is_err());
    }
}
