use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::{engine::general_purpose::STANDARD as BASE64_STANDARD, Engine as _};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use tauri::{Manager, State};
use url::{Host, Url};

const MAX_IMAGE_BYTES: usize = 20 * 1024 * 1024; // 20 MB

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrinterDevice {
    pub id: String,
    pub name: String,
    pub driver: String, // "cups" | "windows" | "browser" | "simulator"
    pub status: String, // "ready" | "busy" | "offline"
    pub is_default: bool,
    pub note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrinterDiscoveryResponse {
    pub printers: Vec<PrinterDevice>,
    pub platform: String,
    pub photos_dir: String,
    pub default_external_qr_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintJob {
    pub id: String,
    pub session_id: String,
    pub frame_name: String,
    pub printer_id: String,
    pub printer_name: String,
    pub paper_size: String,
    pub copies: u32,
    pub borderless: bool,
    pub is_test_page: bool,
    pub status: String, // "queued" | "spooling" | "printing" | "completed" | "failed"
    pub progress: u8,
    pub thumbnail_url: String,
    pub created_at: String,
    pub updated_at: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
struct PrintJobInternal {
    public: PrintJob,
    file_path: PathBuf,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionMeta {
    pub session_id: String,
    pub frame_id: String,
    pub frame_name: String,
    pub created_at: String,
    pub cuts: Vec<String>,
    pub final_file: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchivedSessionResponse {
    pub session_id: String,
    pub frame_id: String,
    pub frame_name: String,
    pub created_at: String,
    pub cuts: Vec<String>,
    pub final_file: Option<String>,
    pub final_url: Option<String>,
    pub cut_urls: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveListResponse {
    pub sessions: Vec<ArchivedSessionResponse>,
    pub photos_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QrUploadResponse {
    pub id: String,
    pub download_url: String,
    pub file_url: String,
    pub expires_at: String,
    pub target: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QrTestResponse {
    pub ok: bool,
    pub target: String,
    pub status_code: u16,
    pub latency_ms: u64,
    pub active_photos: Option<u64>,
    pub sample_download_url: Option<String>,
    pub message: String,
}

struct AppState {
    photos_root: PathBuf,
    allowed_printers: HashMap<String, PrinterDevice>,
    print_jobs: Vec<PrintJobInternal>,
    job_counter: u64,
}

struct SharedState {
    inner: Arc<(Mutex<AppState>, Condvar)>,
}

fn is_safe_id(value: &str) -> bool {
    let len = value.len();
    (3..=64).contains(&len)
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn is_safe_filename(value: &str) -> bool {
    let len = value.len();
    (3..=80).contains(&len)
        && !value.contains("..")
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-' || b == b'.')
}

fn ensure_contained_path(base_dir: &Path, target_path: &Path) -> Result<PathBuf, String> {
    fs::create_dir_all(base_dir).map_err(|e| format!("저장 폴더 생성 실패: {}", e))?;
    let canon_base = fs::canonicalize(base_dir)
        .map_err(|e| format!("기본 저장 경로 확인 실패: {}", e))?;

    let parent = target_path
        .parent()
        .ok_or_else(|| "유효하지 않은 대상 경로입니다.".to_string())?;
    fs::create_dir_all(parent).map_err(|e| format!("하위 폴더 생성 실패: {}", e))?;
    let canon_parent = fs::canonicalize(parent)
        .map_err(|e| format!("대상 폴더 경로 확인 실패: {}", e))?;

    if !canon_parent.starts_with(&canon_base) {
        return Err("허용되지 않은 파일 경로 접근입니다.".to_string());
    }

    let file_name = target_path
        .file_name()
        .ok_or_else(|| "파일 이름이 올바르지 않습니다.".to_string())?;
    Ok(canon_parent.join(file_name))
}

fn decode_image_data_url(data_url: &str) -> Result<(Vec<u8>, &'static str), String> {
    let (header, b64_payload) = data_url
        .split_once(',')
        .ok_or_else(|| "올바른 이미지 데이터 URL 형식이 아닙니다.".to_string())?;

    if header != "data:image/png;base64"
        && header != "data:image/jpeg;base64"
        && header != "data:image/jpg;base64"
    {
        return Err("PNG 또는 JPEG 형식의 이미지만 허용됩니다.".to_string());
    }

    let bytes = BASE64_STANDARD
        .decode(b64_payload)
        .map_err(|_| "이미지 Base64 디코딩에 실패했습니다.".to_string())?;

    if bytes.is_empty() || bytes.len() > MAX_IMAGE_BYTES {
        return Err("이미지 크기가 제한(20MB)을 초과했습니다.".to_string());
    }

    let is_png = bytes.len() >= 8 && bytes[..8] == [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
    let is_jpg = bytes.len() >= 3 && bytes[..3] == [0xFF, 0xD8, 0xFF];

    if !is_png && !is_jpg {
        return Err("유효한 PNG/JPEG 파일 시그니처가 아닙니다.".to_string());
    }

    Ok((bytes, if is_png { "png" } else { "jpg" }))
}

fn read_file_as_data_url(path: &Path) -> Option<String> {
    let bytes = fs::read(path).ok()?;
    let mime = match path.extension().and_then(|e| e.to_str()) {
        Some("png") => "image/png",
        _ => "image/jpeg",
    };
    Some(format!(
        "data:{};base64,{}",
        mime,
        BASE64_STANDARD.encode(&bytes)
    ))
}

fn is_blocked_external_host(url: &Url) -> bool {
    match url.host() {
        Some(Host::Domain(domain)) => {
            let lower = domain.to_ascii_lowercase();
            lower == "metadata.google.internal" || lower == "metadata.goog"
        }
        Some(Host::Ipv4(ip)) => {
            ip.is_link_local() || ip.is_unspecified() || ip.is_broadcast() || ip.is_multicast()
        }
        Some(Host::Ipv6(ip)) => {
            let seg0 = ip.segments()[0];
            let is_link_local = (seg0 & 0xffc0) == 0xfe80;
            ip.is_unspecified() || ip.is_multicast() || is_link_local
        }
        None => true,
    }
}

#[cfg(target_os = "windows")]
fn discover_os_printers_impl() -> Vec<PrinterDevice> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    let mut printers = Vec::new();
    let output = Command::new("powershell.exe")
        .creation_flags(CREATE_NO_WINDOW)
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "Get-Printer | Select-Object Name, PrinterStatus, Default | ConvertTo-Json -Compress",
        ])
        .output();

    if let Ok(out) = output {
        if out.status.success() {
            let raw = String::from_utf8_lossy(&out.stdout);
            let trimmed = raw.trim();
            if !trimmed.is_empty() {
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) {
                    let items: Vec<&serde_json::Value> = match &val {
                        serde_json::Value::Array(arr) => arr.iter().collect(),
                        serde_json::Value::Object(_) => vec![&val],
                        _ => Vec::new(),
                    };
                    for item in items {
                        if let Some(name) = item.get("Name").and_then(|v| v.as_str()) {
                            let clean = name.trim();
                            if !clean.is_empty() {
                                let is_default = item
                                    .get("Default")
                                    .and_then(|v| v.as_bool())
                                    .unwrap_or(false);
                                printers.push(PrinterDevice {
                                    id: format!("win:{}", clean),
                                    name: clean.to_string(),
                                    driver: "windows".to_string(),
                                    status: "ready".to_string(),
                                    is_default,
                                    note: "Windows 네이티브 비동기 프린터 스풀러".to_string(),
                                });
                            }
                        }
                    }
                }
            }
        }
    }

    printers
}

#[cfg(not(target_os = "windows"))]
fn discover_os_printers_impl() -> Vec<PrinterDevice> {
    let mut printers = Vec::new();
    let output = Command::new("lpstat").args(["-p", "-d"]).output();

    if let Ok(out) = output {
        if out.status.success() {
            let raw = String::from_utf8_lossy(&out.stdout);
            let mut default_name = String::new();
            for line in raw.lines() {
                if let Some(rest) = line.strip_prefix("system default destination:") {
                    default_name = rest.trim().to_string();
                }
            }
            for line in raw.lines() {
                if let Some(rest) = line.strip_prefix("printer ") {
                    let mut parts = rest.split_whitespace();
                    if let Some(name) = parts.next() {
                        let lower = line.to_ascii_lowercase();
                        let status = if lower.contains("disabled") {
                            "offline"
                        } else {
                            "ready"
                        };
                        printers.push(PrinterDevice {
                            id: format!("cups:{}", name),
                            name: name.to_string(),
                            driver: "cups".to_string(),
                            status: status.to_string(),
                            is_default: name == default_name,
                            note: "macOS / CUPS 네이티브 비동기 프린터".to_string(),
                        });
                    }
                }
            }
        }
    }

    printers
}

#[cfg(target_os = "windows")]
fn dispatch_windows_print(
    verified_printer_name: &str,
    file_path: &Path,
    copies: u32,
    borderless: bool,
) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;

    // Static PowerShell script reading verified values strictly from environment variables (zero string interpolation)
    let ps_script = r#"
Add-Type -AssemblyName System.Drawing
$filePath = $env:FOURCUT_PRINT_FILE
$printerName = $env:FOURCUT_PRINTER_NAME
$copies = [int]$env:FOURCUT_COPIES
$borderless = ($env:FOURCUT_BORDERLESS -eq '1')

$img = [System.Drawing.Image]::FromFile($filePath)
try {
    $doc = New-Object System.Drawing.Printing.PrintDocument
    $doc.PrinterSettings.PrinterName = $printerName
    $doc.PrinterSettings.Copies = [int16][Math]::Max(1, [Math]::Min(10, $copies))
    $doc.DefaultPageSettings.Landscape = $false
    if ($borderless) {
        $doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(0, 0, 0, 0)
    }
    $doc.add_PrintPage({
        param($sender, $e)
        $e.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $bounds = if ($borderless) { $e.PageBounds } else { $e.MarginBounds }
        $scaleX = $bounds.Width / $img.Width
        $scaleY = $bounds.Height / $img.Height
        $scale = if ($borderless) { [Math]::Max($scaleX, $scaleY) } else { [Math]::Min($scaleX, $scaleY) }
        $drawW = [int]([Math]::Round($img.Width * $scale))
        $drawH = [int]([Math]::Round($img.Height * $scale))
        $drawX = $bounds.Left + [int](($bounds.Width - $drawW) / 2)
        $drawY = $bounds.Top + [int](($bounds.Height - $drawH) / 2)
        $e.Graphics.DrawImage($img, $drawX, $drawY, $drawW, $drawH)
        $e.HasMorePages = $false
    })
    $doc.Print()
} finally {
    $img.Dispose()
}
"#;

    let output = Command::new("powershell.exe")
        .creation_flags(CREATE_NO_WINDOW)
        .env("FOURCUT_PRINT_FILE", file_path.as_os_str())
        .env("FOURCUT_PRINTER_NAME", verified_printer_name)
        .env("FOURCUT_COPIES", copies.to_string())
        .env("FOURCUT_BORDERLESS", if borderless { "1" } else { "0" })
        .args(["-NoProfile", "-NonInteractive", "-STA", "-Command", ps_script])
        .output()
        .map_err(|e| format!("Windows 인쇄 프로세스 실행 실패: {}", e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("Windows 프린터 오류: {}", stderr.trim()));
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn dispatch_cups_print(
    verified_printer_name: &str,
    file_path: &Path,
    copies: u32,
    paper_size: &str,
    borderless: bool,
) -> Result<(), String> {
    let media = match paper_size {
        "a4" => "A4",
        _ => "4x6",
    };
    let fit_opt = if borderless {
        "fit-to-page"
    } else {
        "scaling=96"
    };

    let output = Command::new("lp")
        .args([
            "-d",
            verified_printer_name,
            "-n",
            &copies.to_string(),
            "-o",
            &format!("media={}", media),
            "-o",
            fit_opt,
        ])
        .arg(file_path)
        .output()
        .map_err(|e| format!("CUPS(lp) 명령 실행 실패: {}", e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("CUPS 프린터 오류: {}", stderr.trim()));
    }
    Ok(())
}

fn spawn_print_worker(shared: Arc<(Mutex<AppState>, Condvar)>) {
    thread::spawn(move || loop {
        let next_task = {
            let (lock, cvar) = &*shared;
            let mut state = match lock.lock() {
                Ok(g) => g,
                Err(_) => return,
            };

            loop {
                if let Some(pos) = state
                    .print_jobs
                    .iter()
                    .rposition(|j| j.public.status == "queued")
                {
                    state.print_jobs[pos].public.status = "spooling".to_string();
                    state.print_jobs[pos].public.progress = 25;
                    state.print_jobs[pos].public.updated_at = Utc::now().to_rfc3339();
                    let job = state.print_jobs[pos].clone();
                    let allowed = state.allowed_printers.get(&job.public.printer_id).cloned();
                    break Some((job, allowed));
                }
                state = match cvar.wait(state) {
                    Ok(g) => g,
                    Err(_) => return,
                };
            }
        };

        let Some((job, allowed_printer)) = next_task else {
            continue;
        };

        // Mark printing
        {
            let (lock, _) = &*shared;
            if let Ok(mut state) = lock.lock() {
                if let Some(item) = state
                    .print_jobs
                    .iter_mut()
                    .find(|j| j.public.id == job.public.id)
                {
                    item.public.status = "printing".to_string();
                    item.public.progress = 68;
                    item.public.updated_at = Utc::now().to_rfc3339();
                }
            }
        }

        // Execute OS printer command outside the mutex lock so UI stays completely non-blocking
        let result: Result<(), String> = if job.public.printer_id == "virtual:async-spooler" {
            thread::sleep(Duration::from_millis(1200));
            Ok(())
        } else if let Some(verified) = allowed_printer {
            #[cfg(target_os = "windows")]
            {
                if verified.driver == "windows" {
                    dispatch_windows_print(
                        &verified.name,
                        &job.file_path,
                        job.public.copies,
                        job.public.borderless,
                    )
                } else {
                    Err("지원되지 않는 프린터 드라이버입니다.".to_string())
                }
            }
            #[cfg(not(target_os = "windows"))]
            {
                if verified.driver == "cups" {
                    dispatch_cups_print(
                        &verified.name,
                        &job.file_path,
                        job.public.copies,
                        &job.public.paper_size,
                        job.public.borderless,
                    )
                } else {
                    Err("지원되지 않는 프린터 드라이버입니다.".to_string())
                }
            }
        } else {
            Err("OS에 등록되지 않은 프린터입니다. 프린터 목록을 새로고침하세요.".to_string())
        };

        // Commit completion/error state
        {
            let (lock, _) = &*shared;
            if let Ok(mut state) = lock.lock() {
                if let Some(item) = state
                    .print_jobs
                    .iter_mut()
                    .find(|j| j.public.id == job.public.id)
                {
                    match result {
                        Ok(()) => {
                            item.public.status = "completed".to_string();
                            item.public.progress = 100;
                            item.public.error = None;
                        }
                        Err(msg) => {
                            item.public.status = "failed".to_string();
                            item.public.progress = 0;
                            item.public.error = Some(msg);
                        }
                    }
                    item.public.updated_at = Utc::now().to_rfc3339();
                }
            }
        }
    });
}

#[tauri::command]
fn discover_printers(state: State<'_, SharedState>) -> Result<PrinterDiscoveryResponse, String> {
    let os_printers = discover_os_printers_impl();

    let mut all_printers = os_printers.clone();
    all_printers.push(PrinterDevice {
        id: "virtual:async-spooler".to_string(),
        name: "로컬 비동기 스풀러 (테스트 / 파일 저장)".to_string(),
        driver: "simulator".to_string(),
        status: "ready".to_string(),
        is_default: os_printers.is_empty(),
        note: "물리 프린터 없이 비동기 출력 대기열과 PNG 스풀링을 테스트합니다".to_string(),
    });
    all_printers.push(PrinterDevice {
        id: "browser:dialog".to_string(),
        name: "시스템 인쇄 대화상자 (4×6 인치)".to_string(),
        driver: "browser".to_string(),
        status: "ready".to_string(),
        is_default: false,
        note: "OS 인쇄 설정 창을 직접 열어 출력합니다".to_string(),
    });

    let (lock, _) = &*state.inner;
    let mut guard = lock.lock().map_err(|_| "앱 상태 잠금 오류".to_string())?;
    guard.allowed_printers.clear();
    for p in &os_printers {
        guard.allowed_printers.insert(p.id.clone(), p.clone());
    }

    Ok(PrinterDiscoveryResponse {
        printers: all_printers,
        platform: std::env::consts::OS.to_string(),
        photos_dir: guard.photos_root.to_string_lossy().to_string(),
        default_external_qr_url: std::env::var("EXTERNAL_QR_SERVER_URL").unwrap_or_default(),
    })
}

#[tauri::command]
fn set_photos_dir(path: String, state: State<'_, SharedState>) -> Result<String, String> {
    let candidate = PathBuf::from(path.trim());
    if candidate.as_os_str().is_empty() {
        return Err("유효한 폴더 경로를 선택해주세요.".to_string());
    }
    fs::create_dir_all(&candidate).map_err(|e| format!("폴더 접근 실패: {}", e))?;
    let canon = fs::canonicalize(&candidate).map_err(|e| format!("폴더 경로 확인 실패: {}", e))?;

    let (lock, _) = &*state.inner;
    let mut guard = lock.lock().map_err(|_| "앱 상태 잠금 오류".to_string())?;
    guard.photos_root = canon.clone();
    Ok(canon.to_string_lossy().to_string())
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
fn enqueue_print_job(
    image_data_url: String,
    thumbnail_data_url: String,
    printer_id: String,
    printer_name: String,
    paper_size: String,
    copies: u32,
    borderless: bool,
    session_id: String,
    frame_name: String,
    is_test_page: bool,
    state: State<'_, SharedState>,
) -> Result<PrintJob, String> {
    let (bytes, ext) = decode_image_data_url(&image_data_url)?;
    let safe_copies = copies.clamp(1, 10);
    let safe_paper = match paper_size.as_str() {
        "4x6" | "2x6-double" | "a4" => paper_size,
        _ => "4x6".to_string(),
    };
    let safe_session = if is_safe_id(&session_id) {
        session_id
    } else {
        format!(
            "session_{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0)
        )
    };

    let (lock, cvar) = &*state.inner;
    let mut guard = lock.lock().map_err(|_| "앱 상태 잠금 오류".to_string())?;

    if printer_id != "virtual:async-spooler" && !guard.allowed_printers.contains_key(&printer_id) {
        return Err("등록된 OS 프린터 목록에서 프린터를 다시 선택해주세요.".to_string());
    }

    guard.job_counter += 1;
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let job_id = format!("job_{}_{}", ts, guard.job_counter);

    let spool_dir = guard.photos_root.join("_print_spool");
    let target_file = ensure_contained_path(&spool_dir, &spool_dir.join(format!("{}.{}", job_id, ext)))?;
    fs::write(&target_file, &bytes).map_err(|e| format!("스풀 파일 저장 실패: {}", e))?;

    let now_iso = Utc::now().to_rfc3339();
    let public_job = PrintJob {
        id: job_id,
        session_id: safe_session,
        frame_name: frame_name.chars().take(80).collect(),
        printer_id,
        printer_name: printer_name.chars().take(100).collect(),
        paper_size: safe_paper,
        copies: safe_copies,
        borderless,
        is_test_page,
        status: "queued".to_string(),
        progress: 5,
        thumbnail_url: if thumbnail_data_url.starts_with("data:image/") {
            thumbnail_data_url
        } else {
            image_data_url
        },
        created_at: now_iso.clone(),
        updated_at: now_iso,
        error: None,
    };

    guard.print_jobs.insert(
        0,
        PrintJobInternal {
            public: public_job.clone(),
            file_path: target_file,
        },
    );
    if guard.print_jobs.len() > 50 {
        guard.print_jobs.truncate(50);
    }

    cvar.notify_one();
    Ok(public_job)
}

#[tauri::command]
fn get_print_jobs(state: State<'_, SharedState>) -> Result<Vec<PrintJob>, String> {
    let (lock, _) = &*state.inner;
    let guard = lock.lock().map_err(|_| "앱 상태 잠금 오류".to_string())?;
    Ok(guard.print_jobs.iter().map(|j| j.public.clone()).collect())
}

#[tauri::command]
fn retry_print_job(job_id: String, state: State<'_, SharedState>) -> Result<PrintJob, String> {
    let (lock, cvar) = &*state.inner;
    let mut guard = lock.lock().map_err(|_| "앱 상태 잠금 오류".to_string())?;
    let item = guard
        .print_jobs
        .iter_mut()
        .find(|j| j.public.id == job_id)
        .ok_or_else(|| "출력 작업을 찾을 수 없습니다.".to_string())?;

    item.public.status = "queued".to_string();
    item.public.progress = 5;
    item.public.error = None;
    item.public.updated_at = Utc::now().to_rfc3339();
    let cloned = item.public.clone();
    cvar.notify_one();
    Ok(cloned)
}

#[tauri::command]
fn archive_cut(
    session_id: String,
    cut_index: u8,
    image_data_url: String,
    frame_id: String,
    frame_name: String,
    state: State<'_, SharedState>,
) -> Result<String, String> {
    if !is_safe_id(&session_id) {
        return Err("올바르지 않은 세션 ID입니다.".to_string());
    }
    if !(1..=4).contains(&cut_index) {
        return Err("컷 번호는 1~4 사이여야 합니다.".to_string());
    }
    let (bytes, ext) = decode_image_data_url(&image_data_url)?;

    let photos_root = {
        let (lock, _) = &*state.inner;
        lock.lock()
            .map_err(|_| "앱 상태 잠금 오류".to_string())?
            .photos_root
            .clone()
    };

    let session_dir = photos_root.join(&session_id);
    let filename = format!("cut_{}.{}", cut_index, ext);
    let target_file = ensure_contained_path(&photos_root, &session_dir.join(&filename))?;
    fs::write(&target_file, &bytes).map_err(|e| format!("개별 컷 저장 실패: {}", e))?;

    let meta_path = ensure_contained_path(&photos_root, &session_dir.join("meta.json"))?;
    let mut meta = fs::read_to_string(&meta_path)
        .ok()
        .and_then(|s| serde_json::from_str::<SessionMeta>(&s).ok())
        .unwrap_or(SessionMeta {
            session_id: session_id.clone(),
            frame_id: frame_id.chars().take(64).collect(),
            frame_name: frame_name.chars().take(80).collect(),
            created_at: Utc::now().to_rfc3339(),
            cuts: Vec::new(),
            final_file: None,
        });

    if !meta.cuts.contains(&filename) {
        meta.cuts.push(filename.clone());
        meta.cuts.sort();
    }
    if !frame_id.is_empty() {
        meta.frame_id = frame_id.chars().take(64).collect();
    }
    if !frame_name.is_empty() {
        meta.frame_name = frame_name.chars().take(80).collect();
    }

    let meta_json = serde_json::to_string_pretty(&meta).map_err(|e| e.to_string())?;
    fs::write(&meta_path, meta_json).map_err(|e| format!("메타데이터 저장 실패: {}", e))?;

    Ok(target_file.to_string_lossy().to_string())
}

#[tauri::command]
fn archive_final(
    session_id: String,
    image_data_url: String,
    frame_id: String,
    frame_name: String,
    state: State<'_, SharedState>,
) -> Result<String, String> {
    if !is_safe_id(&session_id) {
        return Err("올바르지 않은 세션 ID입니다.".to_string());
    }
    let (bytes, ext) = decode_image_data_url(&image_data_url)?;

    let photos_root = {
        let (lock, _) = &*state.inner;
        lock.lock()
            .map_err(|_| "앱 상태 잠금 오류".to_string())?
            .photos_root
            .clone()
    };

    let session_dir = photos_root.join(&session_id);
    let filename = format!("final_4cut.{}", ext);
    let target_file = ensure_contained_path(&photos_root, &session_dir.join(&filename))?;
    fs::write(&target_file, &bytes).map_err(|e| format!("최종 사진 저장 실패: {}", e))?;

    let meta_path = ensure_contained_path(&photos_root, &session_dir.join("meta.json"))?;
    let mut meta = fs::read_to_string(&meta_path)
        .ok()
        .and_then(|s| serde_json::from_str::<SessionMeta>(&s).ok())
        .unwrap_or(SessionMeta {
            session_id: session_id.clone(),
            frame_id: frame_id.chars().take(64).collect(),
            frame_name: frame_name.chars().take(80).collect(),
            created_at: Utc::now().to_rfc3339(),
            cuts: Vec::new(),
            final_file: Some(filename.clone()),
        });

    meta.final_file = Some(filename);
    if !frame_id.is_empty() {
        meta.frame_id = frame_id.chars().take(64).collect();
    }
    if !frame_name.is_empty() {
        meta.frame_name = frame_name.chars().take(80).collect();
    }

    let meta_json = serde_json::to_string_pretty(&meta).map_err(|e| e.to_string())?;
    fs::write(&meta_path, meta_json).map_err(|e| format!("메타데이터 저장 실패: {}", e))?;

    Ok(target_file.to_string_lossy().to_string())
}

#[tauri::command]
fn list_archived_sessions(state: State<'_, SharedState>) -> Result<ArchiveListResponse, String> {
    let photos_root = {
        let (lock, _) = &*state.inner;
        lock.lock()
            .map_err(|_| "앱 상태 잠금 오류".to_string())?
            .photos_root
            .clone()
    };

    fs::create_dir_all(&photos_root).ok();
    let mut raw_metas: Vec<(SessionMeta, PathBuf)> = Vec::new();

    if let Ok(entries) = fs::read_dir(&photos_root) {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let dir_name = entry.file_name().to_string_lossy().to_string();
            if dir_name.starts_with('_') || !is_safe_id(&dir_name) {
                continue;
            }
            let meta_path = path.join("meta.json");
            if let Ok(content) = fs::read_to_string(&meta_path) {
                if let Ok(meta) = serde_json::from_str::<SessionMeta>(&content) {
                    raw_metas.push((meta, path));
                }
            }
        }
    }

    raw_metas.sort_by(|a, b| b.0.created_at.cmp(&a.0.created_at));
    raw_metas.truncate(20);

    let mut sessions = Vec::new();
    for (meta, dir) in raw_metas {
        let final_url = meta
            .final_file
            .as_ref()
            .filter(|f| is_safe_filename(f))
            .and_then(|f| read_file_as_data_url(&dir.join(f)));

        let cut_urls = meta
            .cuts
            .iter()
            .filter(|f| is_safe_filename(f))
            .filter_map(|f| read_file_as_data_url(&dir.join(f)))
            .collect();

        sessions.push(ArchivedSessionResponse {
            session_id: meta.session_id,
            frame_id: meta.frame_id,
            frame_name: meta.frame_name,
            created_at: meta.created_at,
            cuts: meta.cuts,
            final_file: meta.final_file,
            final_url,
            cut_urls,
        });
    }

    Ok(ArchiveListResponse {
        sessions,
        photos_dir: photos_root.to_string_lossy().to_string(),
    })
}

fn resolve_external_download_url(
    configured_base: &str,
    returned_url: Option<&str>,
    id: Option<&str>,
    kind: &str,
) -> String {
    let clean_base = configured_base.trim_end_matches('/');
    let fallback = match id {
        Some(photo_id) if !photo_id.is_empty() => format!("{}/{}/{}", clean_base, kind, photo_id),
        _ => clean_base.to_string(),
    };
    let Some(ret_str) = returned_url else {
        return fallback;
    };
    if ret_str.contains("your-public-domain.example.com") {
        return fallback;
    }
    if let (Ok(cfg), Ok(ret)) = (Url::parse(clean_base), Url::parse(ret_str)) {
        let is_local_host = |u: &Url| match u.host() {
            Some(Host::Domain(d)) => d.eq_ignore_ascii_case("localhost"),
            Some(Host::Ipv4(ip)) => ip.is_loopback() || ip.is_private(),
            Some(Host::Ipv6(ip)) => ip.is_loopback(),
            None => false,
        };
        if is_local_host(&cfg) && !is_local_host(&ret) {
            return ret_str.to_string();
        }
        let cfg_prefix = cfg.path().trim_end_matches('/');
        if id.is_some()
            && (ret.origin() != cfg.origin()
                || (!cfg_prefix.is_empty() && !ret.path().starts_with(cfg_prefix)))
        {
            return fallback;
        }
        return ret_str.to_string();
    }
    fallback
}

#[tauri::command]
fn upload_qr_external(
    image_data_url: String,
    frame_name: String,
    external_server_url: String,
    external_api_key: String,
) -> Result<QrUploadResponse, String> {
    // Validate PNG/JPEG data URL before leaving the device
    let _ = decode_image_data_url(&image_data_url)?;

    let trimmed = external_server_url.trim();
    if trimmed.is_empty() {
        return Err(
            "데스크톱 앱에서 QR 코드를 생성하려면 1단계 [장비 테스트]에서 외부 독립 QR 서버 주소를 입력해주세요."
                .to_string(),
        );
    }

    let parsed = Url::parse(trimmed)
        .map_err(|_| "외부 QR 서버 URL 형식이 올바르지 않습니다.".to_string())?;
    if parsed.scheme() != "https" && parsed.scheme() != "http" {
        return Err("외부 QR 서버 주소는 http 또는 https여야 합니다.".to_string());
    }
    if is_blocked_external_host(&parsed) {
        return Err(
            "허용되지 않은 메타데이터/링크로컬 주소입니다."
                .to_string(),
        );
    }

    let base = trimmed.trim_end_matches('/');
    let upload_url = format!("{}/api/upload", base);
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| format!("HTTP 클라이언트 초기화 실패: {}", e))?;

    let mut req = client.post(&upload_url).json(&serde_json::json!({
        "imageDataUrl": image_data_url,
        "frameName": frame_name.chars().take(80).collect::<String>(),
    }));

    let key = external_api_key.trim();
    if !key.is_empty() {
        req = req.header("x-api-key", key);
    }

    let resp = req
        .send()
        .map_err(|e| format!("외부 QR 서버 연결 실패: {}", e))?;

    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let body = resp.text().unwrap_or_default();
        return Err(format!(
            "외부 QR 서버 오류 ({}): {}",
            code,
            body.chars().take(140).collect::<String>()
        ));
    }

    let payload: serde_json::Value = resp
        .json()
        .map_err(|_| "외부 QR 서버 응답 JSON을 파싱할 수 없습니다.".to_string())?;

    let photo_id = payload.get("id").and_then(|v| v.as_str());
    let raw_download = payload.get("downloadUrl").and_then(|v| v.as_str());
    let raw_file = payload.get("fileUrl").and_then(|v| v.as_str());
    if raw_download.is_none() && photo_id.is_none() {
        return Err("외부 QR 서버가 downloadUrl을 반환하지 않았습니다.".to_string());
    }

    let download_url = resolve_external_download_url(base, raw_download, photo_id, "d");
    let file_url = resolve_external_download_url(base, raw_file, photo_id, "file");

    Ok(QrUploadResponse {
        id: photo_id.unwrap_or("external").to_string(),
        file_url,
        download_url,
        expires_at: payload
            .get("expiresAt")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        target: "external".to_string(),
    })
}

#[tauri::command]
fn test_qr_server(
    external_server_url: String,
    external_api_key: String,
) -> Result<QrTestResponse, String> {
    let started = std::time::Instant::now();
    let trimmed = external_server_url.trim();
    if trimmed.is_empty() {
        return Err("테스트할 QR 서버 주소를 먼저 입력해주세요 (예: http://localhost:4100).".to_string());
    }

    let parsed = Url::parse(trimmed)
        .map_err(|_| "QR 서버 URL 형식이 올바르지 않습니다.".to_string())?;
    if parsed.scheme() != "https" && parsed.scheme() != "http" {
        return Err("QR 서버 주소는 http 또는 https여야 합니다.".to_string());
    }
    if is_blocked_external_host(&parsed) {
        return Err("허용되지 않은 메타데이터/링크로컬 주소입니다.".to_string());
    }

    let base = trimmed.trim_end_matches('/');
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|e| format!("HTTP 클라이언트 초기화 실패: {}", e))?;

    // 1. Health check
    let health_resp = client
        .get(format!("{}/health", base))
        .send()
        .map_err(|e| format!("서버 연결 실패 (/health): {}", e))?;

    if !health_resp.status().is_success() {
        return Err(format!(
            "/health 응답 오류 (HTTP {})",
            health_resp.status().as_u16()
        ));
    }
    let active_photos = health_resp
        .json::<serde_json::Value>()
        .ok()
        .and_then(|v| v.get("activePhotos").and_then(|n| n.as_u64()));

    // 2. Upload + API key verification with tiny 1x1 PNG
    const TINY_TEST_PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    let mut upload_req = client
        .post(format!("{}/api/upload", base))
        .json(&serde_json::json!({
            "imageDataUrl": TINY_TEST_PNG,
            "frameName": "API 연결 테스트",
        }));

    let key = external_api_key.trim();
    if !key.is_empty() {
        upload_req = upload_req.header("x-api-key", key);
    }

    let upload_resp = upload_req
        .send()
        .map_err(|e| format!("업로드 API 요청 실패: {}", e))?;

    let status_code = upload_resp.status().as_u16();
    let latency_ms = started.elapsed().as_millis() as u64;

    if !upload_resp.status().is_success() {
        if status_code == 401 {
            return Err("API 키(x-api-key)가 서버의 UPLOAD_API_KEY와 일치하지 않습니다.".to_string());
        }
        let body = upload_resp.text().unwrap_or_default();
        return Err(format!(
            "업로드 API 오류 (HTTP {}): {}",
            status_code,
            body.chars().take(120).collect::<String>()
        ));
    }

    let payload = upload_resp.json::<serde_json::Value>().ok();
    let photo_id = payload
        .as_ref()
        .and_then(|v| v.get("id").and_then(|s| s.as_str()));
    let raw_download = payload
        .as_ref()
        .and_then(|v| v.get("downloadUrl").and_then(|s| s.as_str()));
    let sample_download_url = Some(resolve_external_download_url(
        base,
        raw_download,
        photo_id,
        "d",
    ));

    Ok(QrTestResponse {
        ok: true,
        target: "external".to_string(),
        status_code,
        latency_ms,
        active_photos,
        sample_download_url,
        message: "QR 서버 연결 및 업로드 인증 확인 완료".to_string(),
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let default_dir = app
                .path()
                .picture_dir()
                .map(|p| p.join("FourCutStudio"))
                .unwrap_or_else(|_| PathBuf::from("./saved_photos"));
            let _ = fs::create_dir_all(&default_dir);

            let shared = Arc::new((
                Mutex::new(AppState {
                    photos_root: default_dir,
                    allowed_printers: HashMap::new(),
                    print_jobs: Vec::new(),
                    job_counter: 0,
                }),
                Condvar::new(),
            ));

            spawn_print_worker(Arc::clone(&shared));
            app.manage(SharedState { inner: shared });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            discover_printers,
            set_photos_dir,
            enqueue_print_job,
            get_print_jobs,
            retry_print_job,
            archive_cut,
            archive_final,
            list_archived_sessions,
            upload_qr_external,
            test_qr_server,
        ])
        .run(tauri::generate_context!())
        .expect("error while running FourCut Studio Tauri application");
}
