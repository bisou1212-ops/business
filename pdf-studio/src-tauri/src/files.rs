//! File access for the UI. Every write goes to a temporary file in the target folder,
//! is flushed and read back, and only then replaces the target, so a failure part-way
//! leaves any existing file untouched.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use tauri::http::HeaderMap;
use tauri::ipc::{InvokeBody, Request, Response};

const EXTENSIONS: [&str; 8] = ["pdf", "png", "jpg", "jpeg", "zip", "docx", "xlsx", "pptx"];

/// Read, but never written.
const READ_ONLY: [&str; 18] = [
    "doc", "dot", "docm", "dotx", "dotm", "xls", "xlt", "xlsm", "xltx", "xltm", "ppt", "pps", "pot", "pptm", "potx",
    "potm", "ppsx", "ppsm",
];

/// PDFs and Office files passed on the command line ("Open with" / file association).
#[tauri::command]
pub fn startup_files() -> Vec<String> {
    std::env::args()
        .skip(1)
        .filter(|a| {
            let ext = Path::new(a).extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
            (ext == "pdf" || crate::office::kind(&ext).is_some()) && Path::new(a).is_file()
        })
        .collect()
}

#[tauri::command]
pub async fn read_file(path: String) -> Result<Response, String> {
    let path = with_ending(&path, |e| EXTENSIONS.contains(&e) || READ_ONLY.contains(&e))?;
    fs::read(&path).map(Response::new).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn path_exists(path: String) -> bool {
    Path::new(&path).exists()
}

/// Body: raw bytes. Headers: `path` (percent-encoded), `overwrite` ("1" to replace).
#[tauri::command]
pub async fn save_file(request: Request<'_>) -> Result<(), String> {
    let path = checked(&percent_decode(header(request.headers(), "path")?)?)?;
    let overwrite = header(request.headers(), "overwrite")? == "1";
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw bytes".into());
    };
    write_atomic(&path, bytes, overwrite)
}

fn header<'a>(headers: &'a HeaderMap, name: &str) -> Result<&'a str, String> {
    headers
        .get(name)
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| format!("missing header: {name}"))
}

fn checked(path: &str) -> Result<PathBuf, String> {
    with_ending(path, |e| EXTENSIONS.contains(&e))
}

fn with_ending(path: &str, known: impl Fn(&str) -> bool) -> Result<PathBuf, String> {
    let path = PathBuf::from(path);
    let ok = path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| known(e.to_lowercase().as_str()));
    if !path.is_absolute() || !ok {
        return Err("unsupported path".into());
    }
    Ok(path)
}

fn percent_decode(s: &str) -> Result<String, String> {
    let src = s.as_bytes();
    let mut out = Vec::with_capacity(src.len());
    let mut i = 0;
    while i < src.len() {
        if src[i] == b'%' {
            let hex = src.get(i + 1..i + 3).ok_or("bad path encoding")?;
            let hex = std::str::from_utf8(hex).map_err(|e| e.to_string())?;
            out.push(u8::from_str_radix(hex, 16).map_err(|e| e.to_string())?);
            i += 3;
        } else {
            out.push(src[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|e| e.to_string())
}

fn write_atomic(path: &Path, bytes: &[u8], overwrite: bool) -> Result<(), String> {
    let dir = path.parent().ok_or("no parent folder")?;
    let mut tmp = tempfile::Builder::new()
        .prefix(".pdfstudio-")
        .suffix(".tmp")
        .tempfile_in(dir)
        .map_err(|e| e.to_string())?;
    tmp.write_all(bytes).map_err(|e| e.to_string())?;
    tmp.as_file().sync_all().map_err(|e| e.to_string())?;
    if fs::read(tmp.path()).map_err(|e| e.to_string())? != bytes {
        return Err("verification of the written file failed".into());
    }
    if overwrite {
        tmp.persist(path).map_err(|e| e.error.to_string())?;
    } else {
        tmp.persist_noclobber(path).map_err(|e| e.error.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_and_replaces_only_when_allowed() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("한글 문서.pdf");
        write_atomic(&path, b"one", false).unwrap();
        assert!(write_atomic(&path, b"two", false).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"one");
        write_atomic(&path, b"two", true).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"two");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1, "no temp files left");
    }

    #[test]
    fn rejects_other_file_types_and_relative_paths() {
        assert!(checked("relative.pdf").is_err());
        assert!(checked("/etc/passwd").is_err());
        assert!(checked("/tmp/a.PDF").is_ok() || cfg!(windows));
        assert!(checked("/tmp/표.xlsx").is_ok() || cfg!(windows));
        assert!(checked("/tmp/a.docm").is_err());
    }

    #[test]
    fn decodes_korean_paths() {
        assert_eq!(percent_decode("%ED%95%9C%20a.pdf").unwrap(), "한 a.pdf");
        assert!(percent_decode("%E").is_err());
    }
}
