//! Turns Office files into PDF with the Office program installed on this computer. The file is
//! copied to a temporary folder first, so the original is never opened, and macros stay off.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use tauri::ipc::{InvokeBody, Request, Response};

const LIMIT: Duration = Duration::from_secs(120);

#[cfg(windows)]
const SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
$in = $env:PDFSTUDIO_IN; $out = $env:PDFSTUDIO_OUT
$app = $null; $doc = $null; $quit = $true
try {
  switch ($env:PDFSTUDIO_KIND) {
    'word' {
      $app = New-Object -ComObject Word.Application
      $app.Visible = $false; $app.DisplayAlerts = 0; $app.AutomationSecurity = 3
      $doc = $app.Documents.Open($in, $false, $true, $false, '?')
      $doc.ExportAsFixedFormat($out, 17)
    }
    'excel' {
      $app = New-Object -ComObject Excel.Application
      $app.Visible = $false; $app.DisplayAlerts = $false; $app.EnableEvents = $false; $app.AutomationSecurity = 3
      $doc = $app.Workbooks.Open($in, 0, $true, 5, '?')
      if ($env:PDFSTUDIO_FIT -eq '1') {
        foreach ($s in $doc.Worksheets) {
          try {
            if ($s.PageSetup.Zoom -ne $false -and $s.UsedRange.Width -lt 1250) {
              $s.PageSetup.Zoom = $false; $s.PageSetup.FitToPagesWide = 1; $s.PageSetup.FitToPagesTall = $false
            }
          } catch {}
        }
      }
      $doc.ExportAsFixedFormat(0, $out)
    }
    'powerpoint' {
      $app = New-Object -ComObject PowerPoint.Application
      # PowerPoint runs once for everyone: leave it open when the user has it open.
      $quit = $app.Presentations.Count -eq 0
      $app.AutomationSecurity = 3
      $doc = $app.Presentations.Open($in, -1, 0, 0)
      $doc.SaveAs($out, 32)
    }
  }
} finally {
  if ($doc) { try { if ($env:PDFSTUDIO_KIND -eq 'powerpoint') { $doc.Close() } else { $doc.Close($false) } } catch {} }
  if ($app -and $quit) { try { $app.Quit() } catch {} }
}
"#;

/// Which program a file belongs to; also keeps the ending down to those known here.
pub fn kind(ext: &str) -> Option<&'static str> {
    match ext {
        "doc" | "dot" | "docx" | "docm" | "dotx" | "dotm" => Some("word"),
        "xls" | "xlt" | "xlsx" | "xlsm" | "xltx" | "xltm" => Some("excel"),
        "ppt" | "pps" | "pot" | "pptx" | "pptm" | "potx" | "potm" | "ppsx" | "ppsm" => Some("powerpoint"),
        _ => None,
    }
}

/// Body: raw bytes. Headers: `ext`, `fit` ("1" to make sheets one page wide). The answer starts
/// with a byte for the program (1 = Microsoft Office, 2 = LibreOffice); empty when none did it.
#[tauri::command(async)]
pub fn office_to_pdf(request: Request<'_>) -> Result<Response, String> {
    let header = |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let ext = header("ext");
    let kind = kind(&ext).ok_or("unsupported file")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw bytes".into());
    };
    Ok(Response::new(convert(bytes, &ext, kind, header("fit") == "1").map_err(|e| e.to_string())?))
}

fn convert(bytes: &[u8], ext: &str, kind: &str, fit: bool) -> std::io::Result<Vec<u8>> {
    let dir = tempfile::Builder::new().prefix("pdfstudio-").tempdir()?;
    let input = dir.path().join(format!("file.{ext}"));
    let output = dir.path().join("file.pdf");
    fs::write(&input, bytes)?;
    let result = |tag: u8| {
        fs::read(&output).ok().filter(|b| b.starts_with(b"%PDF-")).map(|b| [&[tag][..], &b].concat())
    };
    if microsoft(&input, &output, kind, fit) {
        if let Some(b) = result(1) {
            return Ok(b);
        }
    }
    let _ = fs::remove_file(&output);
    // LibreOffice has no switch for the width of sheets; the app's own converter does.
    if !(fit && kind == "excel" && ext.len() > 3) {
        if let Some(program) = libreoffice() {
            let profile = dir.path().join("profile");
            let url = format!("file://{}{}", if cfg!(windows) { "/" } else { "" }, profile.to_string_lossy().replace('\\', "/"));
            let mut c = Command::new(program);
            c.arg(format!("-env:UserInstallation={url}"))
                .args(["--headless", "--norestore", "--convert-to", "pdf", "--outdir"])
                .arg(dir.path())
                .arg(&input);
            if run(c) {
                if let Some(b) = result(2) {
                    return Ok(b);
                }
            }
        }
    }
    Ok(Vec::new())
}

#[cfg(windows)]
fn microsoft(input: &Path, output: &Path, kind: &str, fit: bool) -> bool {
    let mut c = Command::new("powershell.exe");
    c.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", SCRIPT])
        .env("PDFSTUDIO_IN", input)
        .env("PDFSTUDIO_OUT", output)
        .env("PDFSTUDIO_KIND", kind)
        .env("PDFSTUDIO_FIT", if fit { "1" } else { "0" });
    run(c)
}
#[cfg(not(windows))]
fn microsoft(_: &Path, _: &Path, _: &str, _: bool) -> bool {
    false
}

fn libreoffice() -> Option<PathBuf> {
    if cfg!(windows) {
        ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"]
            .iter()
            .filter_map(std::env::var_os)
            .map(|p| PathBuf::from(p).join("LibreOffice").join("program").join("soffice.exe"))
            .find(|p| p.is_file())
    } else {
        std::env::split_paths(&std::env::var_os("PATH")?).map(|p| p.join("soffice")).find(|p| p.is_file())
    }
}

/// Runs a program without a window, and ends it when it takes too long.
fn run(mut c: Command) -> bool {
    c.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000);
    }
    let Ok(mut child) = c.spawn() else { return false };
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return status.success(),
            Ok(None) if start.elapsed() < LIMIT => std::thread::sleep(Duration::from_millis(60)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return false;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_office_files_only() {
        assert_eq!(kind("docx"), Some("word"));
        assert_eq!(kind("xls"), Some("excel"));
        assert_eq!(kind("ppsx"), Some("powerpoint"));
        assert_eq!(kind("exe"), None);
        assert_eq!(kind("docx/../x"), None);
    }

    /// Only where LibreOffice is there: `PDFSTUDIO_SAMPLE=file.docx cargo test`.
    #[test]
    fn converts_with_the_installed_program() {
        let Some(sample) = std::env::var_os("PDFSTUDIO_SAMPLE") else { return };
        let out = convert(&fs::read(sample).unwrap(), "docx", "word", true).unwrap();
        assert_eq!(out[0], if cfg!(windows) { 1 } else { 2 });
        assert!(out[1..].starts_with(b"%PDF-"));
    }

    #[test]
    fn a_broken_file_gives_nothing_or_a_pdf() {
        let out = convert(b"PK not a document", "pptx", "powerpoint", false).unwrap();
        assert!(out.is_empty() || out[1..].starts_with(b"%PDF-"));
    }
}
