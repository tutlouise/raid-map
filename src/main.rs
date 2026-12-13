#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! Raid Map: a live map for Escape from Tarkov. Your position comes from the names the game gives
//! its screenshots; the map, quest and loot positions from tarkov.dev; quest progress from the
//! game's own log files. Nothing reads or touches the game itself.

mod data;
mod journey;
mod logs;
mod pricecheck;
mod progress;
mod screens;
mod taskread;

use std::borrow::Cow;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::mpsc;
use std::sync::Arc;

use global_hotkey::hotkey::{Code, HotKey, Modifiers};
use global_hotkey::{GlobalHotKeyEvent, GlobalHotKeyManager, HotKeyState};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tao::dpi::{PhysicalPosition, PhysicalSize};
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tao::platform::windows::WindowBuilderExtWindows;
use tao::window::{Icon, Window, WindowBuilder, WindowId};
use wry::http::{header::CONTENT_TYPE, Request, Response};
use wry::{WebContext, WebView, WebViewBuilder};

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
struct Settings {
    /// x, y, width, height in physical pixels
    window: Option<[i32; 4]>,
    maximized: Option<bool>,
    on_top: Option<bool>,
    screenshots: Option<PathBuf>,
    logs: Option<PathBuf>,
    /// Page preferences (layers, filters), kept as the page sends them.
    ui: Option<Value>,
    overlay: Option<[i32; 4]>,
    overlay_shown: Option<bool>,
    overlay_locked: Option<bool>,
    /// Show the overlay while a raid runs, hide it in the menus.
    overlay_auto: Option<bool>,
    /// Start with Windows, hidden until the game starts.
    autostart: Option<bool>,
    /// Right-click an item in the game to see its price.
    price_check: Option<bool>,
    /// read quest counts off the game's Tasks screen
    quest_read: Option<bool>,
}

fn config_dir() -> PathBuf {
    dirs::config_dir().unwrap_or_else(std::env::temp_dir).join("RaidMap")
}

fn cache_dir() -> PathBuf {
    dirs::cache_dir().unwrap_or_else(std::env::temp_dir).join("RaidMap")
}

impl Settings {
    fn path() -> PathBuf {
        config_dir().join("settings.json")
    }
    fn load() -> Self {
        std::fs::read(Self::path()).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }
    fn save(&self) {
        let _ = std::fs::create_dir_all(config_dir());
        let _ = std::fs::write(Self::path(), serde_json::to_vec_pretty(self).unwrap_or_default());
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Who {
    Main,
    Overlay,
}

enum UserEvent {
    Fix(screens::Fix),
    /// Another start of the app asked this one to show itself.
    Show,
    /// A newer copy being installed asked this one to make way.
    Quit,
    /// Text read around the pointer at a right-click in the game.
    Price(Value),
    /// Quest counts read off the game's Tasks screen: [[objective id, done so far]].
    Progress(Value),
    Logs(logs::Batch),
    Ipc(Who, String),
    Hotkey(u32),
}

/// What the pages need to know; replayed in full when one (re)loads.
#[derive(Default)]
struct Live {
    mode: Option<String>,
    lang: String,
    map: Option<Value>,
    fix: Option<screens::Fix>,
    trail: Vec<screens::Fix>,
    progress: HashMap<String, progress::Progress>,
    journeys: HashMap<String, journey::Journey>,
    /// "loading" | "raid" | "menu", with the map event and times
    raid: Value,
    replayed: bool,
}

fn progress_for<'a>(live: &'a mut Live, mode: &str) -> &'a mut progress::Progress {
    live.progress.entry(mode.to_string()).or_insert_with(|| progress::Progress::load(&progress::path_for(&config_dir(), mode)))
}

fn journey_for<'a>(live: &'a mut Live, mode: &str) -> &'a mut journey::Journey {
    live.journeys.entry(mode.to_string()).or_insert_with(|| journey::Journey::load(&journey::path_for(&config_dir(), mode)))
}

fn quests_json(live: &mut Live, store: &data::Store, mode: &str) -> Value {
    let lang = live.lang.clone();
    let requires = store.get(mode, &lang, false).map(|d| d.requires.clone()).unwrap_or_default();
    let p = progress_for(live, mode);
    json!({ "mode": mode, "states": p.effective(&requires), "manual": p.manual })
}

fn state_path(mode: &str) -> PathBuf {
    config_dir().join(format!("state-{}.json", if mode == "pve" { "pve" } else { "regular" }))
}

fn load_state(mode: &str) -> Value {
    std::fs::read(state_path(mode)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(json!({}))
}

const UI: [(&str, &str, &[u8]); 7] = [
    ("/index.html", "text/html", include_bytes!("../ui/index.html")),
    ("/style.css", "text/css", include_bytes!("../ui/style.css")),
    ("/app.js", "text/javascript", include_bytes!("../ui/app.js")),
    ("/geo.js", "text/javascript", include_bytes!("../ui/geo.js")),
    ("/logic.js", "text/javascript", include_bytes!("../ui/logic.js")),
    ("/vendor/leaflet.js", "text/javascript", include_bytes!("../ui/vendor/leaflet.js")),
    ("/vendor/leaflet.css", "text/css", include_bytes!("../ui/vendor/leaflet.css")),
];

fn respond(status: u16, kind: &str, body: Vec<u8>) -> Response<Cow<'static, [u8]>> {
    Response::builder()
        .status(status)
        .header(CONTENT_TYPE, kind)
        .header("Cache-Control", "no-store")
        .body(Cow::Owned(body))
        .unwrap()
}

fn unescape(v: &str) -> String {
    let bytes = v.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => out.push(b' '),
            b'%' if i + 2 < bytes.len() => {
                if let Ok(b) = u8::from_str_radix(&v[i + 1..i + 3], 16) {
                    out.push(b);
                    i += 2;
                } else {
                    out.push(b'%');
                }
            }
            c => out.push(c),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn query(req: &Request<Vec<u8>>) -> HashMap<String, String> {
    req.uri()
        .query()
        .unwrap_or_default()
        .split('&')
        .filter_map(|kv| kv.split_once('='))
        .map(|(k, v)| (k.to_string(), unescape(v)))
        .collect()
}

fn json_or_error(r: Result<Value, String>) -> Response<Cow<'static, [u8]>> {
    match r {
        Ok(v) => respond(200, "application/json", serde_json::to_vec(&v).unwrap_or_default()),
        Err(e) => respond(503, "application/json", serde_json::to_vec(&json!({ "error": e })).unwrap_or_default()),
    }
}

fn serve(store: &data::Store, req: Request<Vec<u8>>) -> Response<Cow<'static, [u8]>> {
    let path = req.uri().path().to_string();
    let path = if path == "/" { "/index.html".to_string() } else { path };
    if let Some((_, kind, body)) = UI.iter().find(|(p, _, _)| *p == path) {
        return respond(200, kind, body.to_vec());
    }
    let q = query(&req);
    let mode = q.get("mode").map(String::as_str).unwrap_or("regular");
    let lang = q.get("lang").map(String::as_str).unwrap_or("en");
    let refresh = q.get("refresh").is_some_and(|v| v == "1");
    let arg = |k: &str| q.get(k).cloned().unwrap_or_default();
    match path.as_str() {
        "/api/overview" => json_or_error(store.get(mode, lang, refresh).map(|d| d.overview())),
        "/api/map" => match store.get(mode, lang, false).map(|d| d.map(&arg("id"))) {
            Ok(Some(m)) => respond(200, "application/json", serde_json::to_vec(&m).unwrap_or_default()),
            Ok(None) => respond(404, "application/json", b"{\"error\":\"no such map\"}".to_vec()),
            Err(e) => json_or_error(Err(e)),
        },
        "/api/search" => json_or_error(store.get(mode, lang, false).map(|d| d.search(&arg("q")))),
        "/api/item" => json_or_error(store.get(mode, lang, false).map(|d| d.item(&arg("id")))),
        p if p.starts_with("/svg/") => match store.svg(&p[5..]) {
            Ok(b) => respond(200, "image/svg+xml", b),
            Err(e) => respond(502, "text/plain", e.into_bytes()),
        },
        _ => respond(404, "text/plain", b"not found".to_vec()),
    }
}

fn icon() -> Option<Icon> {
    // A mauve disc with a dark arrow: the player marker.
    let n = 64u32;
    let mut rgba = vec![0u8; (n * n * 4) as usize];
    let c = (n as f32 - 1.0) / 2.0;
    for y in 0..n {
        for x in 0..n {
            let (dx, dy) = (x as f32 - c, y as f32 - c);
            let d = (dx * dx + dy * dy).sqrt();
            let i = ((y * n + x) * 4) as usize;
            let t = (y as f32 - 12.0) / 40.0; // 0 at the tip, 1 at the base
            let arrow = (0.0..=1.0).contains(&t) && dx.abs() <= t * 16.0 && !(t > 0.7 && dx.abs() < (t - 0.7) * 30.0);
            if d <= c {
                let (r, g, b) = if arrow { (30, 30, 46) } else { (203, 166, 247) };
                rgba[i..i + 4].copy_from_slice(&[r, g, b, 255]);
            }
        }
    }
    Icon::from_rgba(rgba, n, n).ok()
}

fn open_url(url: &str) {
    let allowed = ["https://escapefromtarkov.fandom.com/", "https://tarkov.dev/", "https://www.youtube.com/"];
    if allowed.iter().any(|a| url.starts_with(a)) && !url.contains(['"', '\'', ' ', '&', '|', '^']) {
        let _ = std::process::Command::new("explorer.exe").arg(url).spawn();
    }
}

fn push(wv: &WebView, kind: &str, payload: &Value) {
    let msg = json!({ "kind": kind, "data": payload });
    let _ = wv.evaluate_script(&format!("window.RM && RM.receive({msg})"));
}

/// Hotkeys that work while the game has focus.
/// Hotkeys that work while the game has focus: for each, the keys to try in order (another app
/// may own the first).
fn hotkeys() -> Vec<(&'static str, Vec<(HotKey, &'static str)>)> {
    let ca = Some(Modifiers::CONTROL | Modifiers::ALT);
    let cs = Some(Modifiers::CONTROL | Modifiers::SHIFT);
    vec![
        ("overlay", vec![(HotKey::new(ca, Code::KeyM), "Ctrl+Alt+M"), (HotKey::new(cs, Code::KeyM), "Ctrl+Shift+M"), (HotKey::new(ca, Code::KeyO), "Ctrl+Alt+O")]),
        ("lock", vec![(HotKey::new(ca, Code::KeyL), "Ctrl+Alt+L"), (HotKey::new(cs, Code::KeyL), "Ctrl+Shift+L"), (HotKey::new(ca, Code::KeyK), "Ctrl+Alt+K")]),
        ("zoomIn", vec![(HotKey::new(ca, Code::ArrowUp), "Ctrl+Alt+Up"), (HotKey::new(ca, Code::PageUp), "Ctrl+Alt+PgUp")]),
        ("zoomOut", vec![(HotKey::new(ca, Code::ArrowDown), "Ctrl+Alt+Down"), (HotKey::new(ca, Code::PageDown), "Ctrl+Alt+PgDn")]),
        ("exit", vec![(HotKey::new(ca, Code::KeyE), "Ctrl+Alt+E"), (HotKey::new(cs, Code::KeyE), "Ctrl+Shift+E"), (HotKey::new(ca, Code::KeyX), "Ctrl+Alt+X")]),
        ("next", vec![(HotKey::new(ca, Code::KeyN), "Ctrl+Alt+N"), (HotKey::new(cs, Code::KeyN), "Ctrl+Shift+N"), (HotKey::new(ca, Code::KeyJ), "Ctrl+Alt+J")]),
    ]
}

fn build_webview(
    window: &Window,
    ctx: &mut WebContext,
    store: Arc<data::Store>,
    proxy: EventLoopProxy<UserEvent>,
    who: Who,
) -> WebView {
    let url = if who == Who::Overlay { "http://rm.localhost/index.html?overlay=1" } else { "http://rm.localhost/index.html" };
    #[cfg(windows)]
    use wry::WebViewBuilderExtWindows;
    let builder = WebViewBuilder::new_with_web_context(ctx);
    // The page keeps drawing and its timers keep running while another window (the game) is in
    // front: Chromium counted the window as covered and stopped painting it until clicked
    // (2026-12-12). wry's own three switches are kept.
    #[cfg(windows)]
    let builder = builder.with_additional_browser_args(
        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion \
         --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling",
    );
    builder
        .with_transparent(who == Who::Overlay)
        .with_background_color(if who == Who::Overlay { (0, 0, 0, 0) } else { (17, 17, 27, 255) })
        .with_asynchronous_custom_protocol("rm".into(), move |_id, req, responder| {
            let store = store.clone();
            std::thread::spawn(move || responder.respond(serve(&store, req)));
        })
        .with_ipc_handler(move |req: Request<String>| {
            let _ = proxy.send_event(UserEvent::Ipc(who, req.into_body()));
        })
        .with_navigation_handler(|url| url.starts_with("http://rm.localhost/") || url.starts_with("rm://"))
        .with_new_window_req_handler(|url, _features| {
            open_url(&url);
            wry::NewWindowResponse::Deny
        })
        .with_devtools(cfg!(debug_assertions))
        .with_url(url)
        .build(window)
        .expect("webview")
}

/// Whether the game's window is the one in front: then we never take focus from it.
#[cfg(windows)]
fn game_in_front() -> bool {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION};
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
    unsafe {
        let mut pid = 0u32;
        GetWindowThreadProcessId(GetForegroundWindow(), &mut pid);
        if pid == 0 {
            return false;
        }
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if h.is_null() {
            return false;
        }
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(h, 0, buf.as_mut_ptr(), &mut len) != 0;
        CloseHandle(h);
        ok && String::from_utf16_lossy(&buf[..len as usize]).to_lowercase().contains("escapefromtarkov")
    }
}

/// Shows the window; over the game it comes up behind-the-scenes on its monitor without focus.
fn show(window: &tao::window::Window, focus: bool) {
    #[cfg(windows)]
    if game_in_front() {
        use tao::platform::windows::WindowExtWindows;
        use windows_sys::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOWNOACTIVATE};
        unsafe { ShowWindow(window.hwnd() as _, SW_SHOWNOACTIVATE) };
        return;
    }
    window.set_visible(true);
    window.set_minimized(false);
    if focus {
        window.set_focus();
    }
}

/// A build under target\ is a test copy, not the installed app.
fn is_dev() -> bool {
    std::env::current_exe().is_ok_and(|e| e.components().any(|c| c.as_os_str() == "target"))
}

const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";

/// Puts this exe in (or takes it out of) the per-user Run key, started with --background.
fn set_autostart(on: bool) {
    let Ok((key, _)) = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).create_subkey(RUN_KEY) else { return };
    if on {
        if let Ok(exe) = std::env::current_exe() {
            if is_dev() {
                return; // a build being tested, not the installed copy
            }
            let _ = key.set_value("Raid Map", &format!("\"{}\" --background", exe.display()));
        }
    } else {
        let _ = key.delete_value("Raid Map");
    }
}

/// One copy runs: a second start wakes the first and quits. Returns false in the second.
fn single_instance(proxy: EventLoopProxy<UserEvent>) -> bool {
    use windows_sys::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS};
    use windows_sys::Win32::System::Threading::{CreateEventW, SetEvent, WaitForSingleObject, INFINITE};
    // a build under target\ is a test copy: it must not wake (or be blocked by) the installed one
    let dev = is_dev();
    let name: Vec<u16> = if dev { "Local\\RaidMap.Show.dev\0" } else { "Local\\RaidMap.Show\0" }.encode_utf16().collect();
    // SAFETY: a named auto-reset event; the name is NUL-terminated UTF-16.
    let handle = unsafe { CreateEventW(std::ptr::null(), 0, 0, name.as_ptr()) };
    if handle.is_null() {
        return true;
    }
    if unsafe { GetLastError() } == ERROR_ALREADY_EXISTS {
        unsafe { SetEvent(handle) };
        return false;
    }
    let quit_name: Vec<u16> = if dev { "Local\\RaidMap.Quit.dev\0" } else { "Local\\RaidMap.Quit\0" }.encode_utf16().collect();
    // SAFETY: as above.
    let quit = unsafe { CreateEventW(std::ptr::null(), 0, 0, quit_name.as_ptr()) };
    let (h, q) = (handle as usize, quit as usize);
    std::thread::spawn(move || loop {
        use windows_sys::Win32::System::Threading::WaitForMultipleObjects;
        let handles = [h as windows_sys::Win32::Foundation::HANDLE, q as windows_sys::Win32::Foundation::HANDLE];
        // SAFETY: both handles stay open for the life of the process.
        let r = if q == 0 { unsafe { WaitForSingleObject(h as _, INFINITE) } } else { unsafe { WaitForMultipleObjects(2, handles.as_ptr(), 0, INFINITE) } };
        let ev = if r == 1 { UserEvent::Quit } else { UserEvent::Show };
        if proxy.send_event(ev).is_err() {
            break;
        }
    });
    true
}

/// Where a downloaded copy installs itself: %LOCALAPPDATA%\Programs\Raid Map.
fn install_dir() -> Option<PathBuf> {
    Some(dirs::data_local_dir()?.join("Programs").join("Raid Map"))
}

fn shortcut_paths() -> Vec<PathBuf> {
    let mut v = Vec::new();
    if let Some(d) = dirs::data_dir() {
        v.push(d.join("Microsoft").join("Windows").join("Start Menu").join("Programs").join("Raid Map.lnk"));
    }
    if let Some(d) = dirs::desktop_dir() {
        v.push(d.join("Raid Map.lnk"));
    }
    v
}

fn same_dir(a: &std::path::Path, b: &std::path::Path) -> bool {
    a.to_string_lossy().trim_end_matches('\\').eq_ignore_ascii_case(b.to_string_lossy().trim_end_matches('\\'))
}

/// Whether a named event exists (a copy is running).
fn event_exists(name: &str) -> bool {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{OpenEventW, EVENT_MODIFY_STATE};
    let w: Vec<u16> = name.encode_utf16().chain(std::iter::once(0)).collect();
    // SAFETY: a NUL-terminated UTF-16 name; the handle is closed at once.
    let h = unsafe { OpenEventW(EVENT_MODIFY_STATE, 0, w.as_ptr()) };
    if h.is_null() {
        return false;
    }
    unsafe { CloseHandle(h) };
    true
}

/// A copy started from anywhere but the install folder (a download) installs itself: it asks a
/// running copy to make way, puts itself in the install folder with Start menu and desktop
/// shortcuts, and starts from there. Running a newer download is how you update. Returns true
/// when this process should end.
fn self_install() -> bool {
    use windows_sys::Win32::System::Threading::{OpenEventW, SetEvent, EVENT_MODIFY_STATE};
    if is_dev() || std::env::args().any(|a| a == "--no-install") {
        return false;
    }
    let (Ok(exe), Some(dir)) = (std::env::current_exe(), install_dir()) else { return false };
    if exe.parent().is_some_and(|p| same_dir(p, &dir)) {
        return false;
    }
    if event_exists("Local\\RaidMap.Show") {
        let w: Vec<u16> = "Local\\RaidMap.Quit\0".encode_utf16().collect();
        // SAFETY: a NUL-terminated UTF-16 name.
        let h = unsafe { OpenEventW(EVENT_MODIFY_STATE, 0, w.as_ptr()) };
        if !h.is_null() {
            unsafe { SetEvent(h) };
        }
        for _ in 0..50 {
            if !event_exists("Local\\RaidMap.Show") {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
    }
    let target = dir.join("raid-map.exe");
    if std::fs::create_dir_all(&dir).is_err() {
        return false;
    }
    let mut copied = false;
    for _ in 0..20 {
        if std::fs::copy(&exe, &target).is_ok() {
            copied = true;
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(150));
    }
    if !copied {
        return false; // run from where it is
    }
    for lnk in shortcut_paths() {
        if let Ok(l) = mslnk::ShellLink::new(&target) {
            let _ = l.create_lnk(&lnk);
        }
    }
    std::process::Command::new(&target).spawn().is_ok()
}

/// Removes the installed copy: the Run value, the shortcuts, its settings and data, then (after
/// this process ends) its folder.
fn uninstall() {
    set_autostart(false);
    for lnk in shortcut_paths() {
        let _ = std::fs::remove_file(lnk);
    }
    let _ = std::fs::remove_dir_all(config_dir());
    let _ = std::fs::remove_dir_all(cache_dir());
    if let (Some(dir), Ok(exe)) = (install_dir(), std::env::current_exe()) {
        if exe.parent().is_some_and(|p| same_dir(p, &dir)) {
            use std::os::windows::process::CommandExt;
            let cmd = format!("timeout /t 2 /nobreak >nul & rmdir /s /q \"{}\"", dir.display());
            let _ = std::process::Command::new("cmd")
                .raw_arg("/c")
                .raw_arg(&cmd)
                .creation_flags(0x0800_0000)
                .spawn();
        }
    }
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn main() {
    // raid-map --read-screen X Y: what the price check reads there, the item it finds, how long
    // each took. raid-map --read-file F: the item a saved read (pricecheck-last.json) finds.
    let args: Vec<String> = std::env::args().collect();
    // raid-map --read-tasks X Y: the quest counts the whole monitor at (X, Y) shows
    if let Some(i) = args.iter().position(|a| a == "--read-tasks") {
        let n = |k: usize| args.get(i + k).and_then(|v| v.parse().ok()).unwrap_or(0);
        let t = std::time::Instant::now();
        // --read-tasks FILE.bmp: the same on a saved screen (questread-tasks.bmp)
        let saved = args.get(i + 1).filter(|a| a.ends_with(".bmp")).and_then(|f| std::fs::read(f).ok()).and_then(|b| pricecheck::read_bmp(&b));
        let (lines, px, w, h) = saved.unwrap_or_else(|| pricecheck::read_monitor(n(1), n(2)));
        let read_ms = t.elapsed().as_millis();
        let store = data::Store::new(cache_dir());
        let shot = taskread::Shot { px: &px, w, h };
        let found = store.get("regular", "en", false).map(|d| taskread::progress(&lines, d.counted(), Some(&shot))).unwrap_or_default();
        println!("{}", json!({ "read_ms": read_ms, "found": found, "lines": lines.iter().map(|l| &l.text).collect::<Vec<_>>() }));
        return;
    }
    let read_screen = args.iter().position(|a| a == "--read-screen");
    let read_file = args.iter().position(|a| a == "--read-file");
    if read_screen.is_some() || read_file.is_some() {
        let t = std::time::Instant::now();
        let (lines, cell) = match (read_screen, read_file) {
            (Some(i), _) => {
                let n = |k: usize| args.get(i + k).and_then(|v| v.parse().ok()).unwrap_or(0);
                pricecheck::read_at(n(1), n(2))
            }
            (_, Some(i)) => {
                let v: Value = args.get(i + 1).and_then(|f| std::fs::read(f).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
                let lines = serde_json::from_value(v["lines"].clone()).unwrap_or_default();
                (lines, v["cell"].as_f64().unwrap_or(f64::from(pricecheck::cell_px(1440))) as f32)
            }
            _ => unreachable!(),
        };
        let read_ms = t.elapsed().as_millis();
        let store = data::Store::new(cache_dir());
        let found = store.get("regular", "en", false).ok().map(|d| {
            let t = std::time::Instant::now();
            d.price_index();
            let index_ms = t.elapsed().as_millis();
            let t = std::time::Instant::now();
            let id = pricecheck::find(&lines, cell, d.price_index());
            json!({ "card": id.map(|id| d.price_card(&id)), "index_ms": index_ms, "find_ms": t.elapsed().as_millis() })
        });
        println!("{}", json!({ "lines": lines, "cell": cell, "read_ms": read_ms, "found": found }));
        return;
    }
    if self_install() {
        return;
    }
    let mut settings = Settings::load();
    let background = std::env::args().any(|a| a == "--background");
    let store = Arc::new(data::Store::new(cache_dir()));
    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy: EventLoopProxy<UserEvent> = event_loop.create_proxy();
    if !single_instance(proxy.clone()) {
        return;
    }
    set_autostart(settings.autostart.unwrap_or(true));

    // main window
    let mut wb = WindowBuilder::new().with_title("Raid Map").with_window_icon(icon()).with_min_inner_size(PhysicalSize::new(420, 360));
    let monitors: Vec<_> = event_loop.available_monitors().collect();
    let primary = event_loop.primary_monitor();
    // never on the main monitor when there is another: a saved place there is dropped
    let on_primary = |x: i32, y: i32| {
        primary.as_ref().is_some_and(|p| {
            let (pos, size) = (p.position(), p.size());
            x >= pos.x && y >= pos.y && x < pos.x + size.width as i32 && y < pos.y + size.height as i32
        })
    };
    let has_second = monitors.iter().any(|m| Some(m.name()) != primary.as_ref().map(|p| p.name()));
    if let Some([x, y, w, h]) = settings.window {
        if has_second && on_primary(x + w / 2, y + h / 2) {
            settings.window = None;
            settings.maximized = None;
        }
    }
    if let Some([x, y, w, h]) = settings.window {
        wb = wb.with_position(PhysicalPosition::new(x, y)).with_inner_size(PhysicalSize::new(w.max(420) as u32, h.max(360) as u32));
    } else {
        // first start: the second monitor if there is one, else most of the main one
        let pick = monitors.iter().find(|m| Some(m.name()) != primary.as_ref().map(|p| p.name())).or(primary.as_ref());
        if let Some(m) = pick {
            let (pos, size) = (m.position(), m.size());
            wb = wb
                .with_position(PhysicalPosition::new(pos.x + 40, pos.y + 40))
                .with_inner_size(PhysicalSize::new(size.width.saturating_sub(80), size.height.saturating_sub(140)));
        }
    }
    let window = wb.with_always_on_top(settings.on_top.unwrap_or(false)).with_visible(false).build(&event_loop).expect("window");
    if settings.maximized.unwrap_or(settings.window.is_none()) {
        // maximize on the monitor it belongs to: move inside it first, else Windows may pick the main one
        let home = settings
            .window
            .and_then(|[x, y, w, h]| {
                let (cx, cy) = (x + w / 2, y + h / 2);
                monitors.iter().find(|m| {
                    let (p, s) = (m.position(), m.size());
                    cx >= p.x && cy >= p.y && cx < p.x + s.width as i32 && cy < p.y + s.height as i32
                })
            })
            .or_else(|| monitors.iter().find(|m| Some(m.name()) != primary.as_ref().map(|p| p.name())))
            .or(primary.as_ref());
        if let Some(m) = home {
            let (p, s) = (m.position(), m.size());
            window.set_outer_position(PhysicalPosition::new(p.x + 40, p.y + 40));
            window.set_inner_size(PhysicalSize::new(s.width.saturating_sub(80).max(420), s.height.saturating_sub(140).max(360)));
        }
        window.set_maximized(true);
    }
    if !background {
        show(&window, true);
    }
    let mut hidden = background;
    let mut overlay_auto_shown = false;

    // overlay: a small see-through map over the game, never focused, clicks pass through when locked
    let [ox, oy, ow, oh] = settings.overlay.unwrap_or_else(|| {
        let (pos, size) = primary.as_ref().map(|p| (p.position(), p.size())).unwrap_or((PhysicalPosition::new(0, 0), PhysicalSize::new(1920, 1080)));
        let side = (size.height as i32 / 3).clamp(300, 520);
        [pos.x + size.width as i32 - side - 24, pos.y + 90, side, side + 90]
    });
    let overlay = WindowBuilder::new()
        .with_title("Raid Map overlay")
        .with_window_icon(icon())
        .with_decorations(false)
        .with_transparent(true)
        .with_always_on_top(true)
        .with_focusable(false)
        .with_focused(false)
        .with_skip_taskbar(true)
        .with_visible(false)
        .with_position(PhysicalPosition::new(ox, oy))
        .with_inner_size(PhysicalSize::new(ow.max(200) as u32, oh.max(200) as u32))
        .build(&event_loop)
        .expect("overlay window");
    let mut locked = settings.overlay_locked.unwrap_or(true);
    let _ = overlay.set_ignore_cursor_events(locked);

    // a test copy gets its own browser folder: two copies can't share one with different options
    let dev = is_dev();
    let mut web_context = WebContext::new(Some(cache_dir().join(if dev { "webview-dev" } else { "webview" })));
    let webview = build_webview(&window, &mut web_context, store.clone(), proxy.clone(), Who::Main);
    let overlay_view = build_webview(&overlay, &mut web_context, store.clone(), proxy.clone(), Who::Overlay);
    let mut overlay_shown = !background && settings.overlay_shown.unwrap_or(false);
    if overlay_shown {
        overlay.set_visible(true);
    }
    let (main_id, overlay_id): (WindowId, WindowId) = (window.id(), overlay.id());

    // hotkeys
    let hotkey_manager = GlobalHotKeyManager::new().ok();
    let mut hotkey_names: HashMap<u32, &'static str> = HashMap::new();
    let mut hotkeys_ok: Vec<Value> = Vec::new();
    if let Some(m) = &hotkey_manager {
        for (name, tries) in hotkeys() {
            if let Some((k, label)) = tries.into_iter().find(|(k, _)| m.register(*k).is_ok()) {
                hotkey_names.insert(k.id(), name);
                hotkeys_ok.push(json!([name, label]));
            }
        }
    }
    // price check on a right-click in the game
    let price_on = Arc::new(std::sync::atomic::AtomicBool::new(settings.price_check.unwrap_or(true)));
    {
        let p = proxy.clone();
        let st = store.clone();
        pricecheck::start(price_on.clone(), move |lines, cell| {
            // matched here, against every item: the page knew only quest, hideout and map items
            let data = st.last();
            let card = data.as_ref().and_then(|d| pricecheck::find(&lines, cell, d.price_index()).map(|id| d.price_card(&id)));
            if let Some(card) = card {
                let _ = p.send_event(UserEvent::Price(card));
            }
            // the last read, to see what the game showed when a check finds nothing
            let _ = std::fs::write(cache_dir().join("pricecheck-last.json"), serde_json::to_vec(&json!({ "lines": lines, "cell": cell })).unwrap_or_default());
        });
    }
    // quest progress off the Tasks screen, at a left click in the game's menus
    let quest_read_on = Arc::new(std::sync::atomic::AtomicBool::new(settings.quest_read.unwrap_or(true)));
    let in_raid = Arc::new(std::sync::atomic::AtomicBool::new(false));
    {
        let p = proxy.clone();
        let st = store.clone();
        pricecheck::start_tasks(quest_read_on.clone(), in_raid.clone(), move |lines, px, w, h| {
            let shot = taskread::Shot { px, w, h };
            let (found, matched) = st.last().map(|d| taskread::progress(&lines, d.counted(), Some(&shot))).unwrap_or_default();
            if !found.is_empty() {
                let _ = p.send_event(UserEvent::Progress(json!(found)));
            }
            let _ = std::fs::write(cache_dir().join("questread-last.json"), serde_json::to_vec(&json!({ "lines": lines, "found": found })).unwrap_or_default());
            // the last screen that showed objectives, to check the reader against
            if matched > 0 {
                let _ = std::fs::write(cache_dir().join("questread-tasks.bmp"), pricecheck::bmp(px, w, h));
            }
        });
    }
    let hp = proxy.clone();
    GlobalHotKeyEvent::set_event_handler(Some(move |e: GlobalHotKeyEvent| {
        if e.state() == HotKeyState::Pressed {
            let _ = hp.send_event(UserEvent::Hotkey(e.id()));
        }
    }));

    // screenshots
    let shots_dir = settings.screenshots.clone().or_else(screens::default_dir);
    let mut live = Live { lang: "en".into(), raid: json!({ "state": "menu" }), ..Default::default() };
    if let Some(dir) = &shots_dir {
        live.fix = screens::latest(dir);
    }
    let (fix_tx, fix_rx) = mpsc::channel();
    let _watcher = shots_dir.clone().and_then(|d| screens::watch(d, fix_tx).ok());
    let p = proxy.clone();
    std::thread::spawn(move || {
        for fix in fix_rx {
            if p.send_event(UserEvent::Fix(fix)).is_err() {
                break;
            }
        }
    });

    // logs
    let logs_dir = logs::find_logs_dir(settings.logs.as_deref());
    if let Some(dir) = logs_dir.clone() {
        let (tx, rx) = mpsc::channel();
        logs::follow(dir, tx);
        let p = proxy.clone();
        std::thread::spawn(move || {
            for batch in rx {
                if p.send_event(UserEvent::Logs(batch)).is_err() {
                    break;
                }
            }
        });
    }

    let status = json!({
        "version": VERSION,
        "screenshots": shots_dir.as_ref().map(|p| p.display().to_string()),
        "logs": logs_dir.as_ref().map(|p| p.display().to_string()),
        "hotkeys": hotkeys_ok,
    });

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        let views = [&webview, &overlay_view];
        let to_all = |kind: &str, v: &Value| {
            for wv in views {
                push(wv, kind, v);
            }
        };
        let take_fix = |live: &mut Live, fix: screens::Fix| {
            if live.trail.last().is_none_or(|l| fix.at.saturating_sub(l.at) > 45 * 60 * 1000) {
                live.trail.clear(); // a gap this long is a new raid
            }
            live.trail.push(fix.clone());
            if live.trail.len() > 400 {
                live.trail.remove(0);
            }
            live.fix = Some(fix.clone());
            to_all("fix", &json!(fix));
        };
        match event {
            Event::UserEvent(UserEvent::Fix(fix)) => take_fix(&mut live, fix),
            Event::UserEvent(UserEvent::Price(v)) => push(&webview, "price", &v),
            Event::UserEvent(UserEvent::Progress(v)) => push(&webview, "progress", &v),
            Event::UserEvent(UserEvent::Quit) => {
                settings.save();
                *control_flow = ControlFlow::Exit;
            }
            Event::UserEvent(UserEvent::Show) => {
                hidden = false;
                show(&window, true);
            }
            Event::UserEvent(UserEvent::Logs(batch)) => {
                let mode = batch.mode.clone();
                let mut changed = false;
                if batch.opened && hidden {
                    // the game just started
                    hidden = false;
                    show(&window, false);
                }
                for e in &batch.events {
                    let fresh = journey_for(&mut live, &mode).note(e).is_some();
                    match e {
                        logs::LogEvent::Task { id, status, at } => {
                            changed |= progress_for(&mut live, &mode).record(id, *status, at);
                        }
                        logs::LogEvent::MapLoading { .. } | logs::LogEvent::MapLocation { .. } => {
                            let v = json!({ "event": e, "live": batch.live });
                            if matches!(e, logs::LogEvent::MapLoading { .. }) {
                                live.raid = json!({ "state": "loading", "map": v, "loaded": e_at(e) });
                                if batch.live {
                                    live.trail.clear();
                                }
                            } else {
                                live.raid["map"] = v.clone();
                            }
                            live.map = Some(v.clone());
                            if batch.live || live.replayed {
                                to_all("map", &v);
                            }
                        }
                        logs::LogEvent::RaidStarted { at } => {
                            live.raid["state"] = json!("raid");
                            live.raid["started"] = json!(at);
                            if batch.live && settings.overlay_auto.unwrap_or(false) && !overlay_shown {
                                overlay_shown = true;
                                overlay_auto_shown = true;
                                overlay.set_visible(true);
                                to_all("overlay", &json!({ "shown": true, "locked": locked }));
                            }
                        }
                        logs::LogEvent::Position { x, y, z, .. } => {
                            if batch.live {
                                take_fix(&mut live, screens::Fix { x: *x, y: *y, z: *z, yaw: None, at: now_ms() });
                            }
                        }
                        logs::LogEvent::ProfileLoaded { at } => {
                            if live.raid["state"] == "raid" {
                                live.raid["state"] = json!("menu");
                                live.raid["ended"] = json!(at);
                                if batch.live && overlay_auto_shown {
                                    overlay_auto_shown = false;
                                    overlay_shown = false;
                                    overlay.set_visible(false);
                                    to_all("overlay", &json!({ "shown": false, "locked": locked }));
                                }
                                if batch.live && fresh {
                                    let mut r = live.raid.clone();
                                    let j = journey_for(&mut live, &mode);
                                    r["record"] = journey::raids(&j.entries).last().cloned().unwrap_or(Value::Null);
                                    to_all("raidEnd", &r);
                                }
                            } else if live.raid["state"] == "loading" && live.raid["started"].is_null() {
                                live.raid["state"] = json!("menu");
                            }
                        }
                        logs::LogEvent::MatchAborted { .. } => {
                            live.raid = json!({ "state": "menu" });
                        }
                        logs::LogEvent::Mode { .. } => {}
                    }
                }
                // no screen reading while a raid loads or runs
                let st = live.raid["state"].as_str().unwrap_or_default();
                in_raid.store(st == "raid" || st == "loading", std::sync::atomic::Ordering::Relaxed);
                if live.replayed {
                    to_all("raid", &live.raid);
                }
                let mode_changed = live.mode.as_deref() != Some(mode.as_str());
                live.mode = Some(mode.clone());
                if changed {
                    let _ = progress_for(&mut live, &mode).save(&progress::path_for(&config_dir(), &mode));
                }
                journey_for(&mut live, &mode).save(&journey::path_for(&config_dir(), &mode));
                if live.replayed && (changed || mode_changed) {
                    if mode_changed {
                        to_all("mode", &json!(mode));
                    }
                    let q = quests_json(&mut live, &store, &mode);
                    to_all("quests", &q);
                }
            }
            Event::UserEvent(UserEvent::Hotkey(id)) => match hotkey_names.get(&id).copied() {
                Some("overlay") => {
                    overlay_auto_shown = false;
                    overlay_shown = !overlay_shown;
                    overlay.set_visible(overlay_shown);
                    settings.overlay_shown = Some(overlay_shown);
                    settings.save();
                    to_all("overlay", &json!({ "shown": overlay_shown, "locked": locked }));
                }
                Some("lock") => {
                    locked = !locked;
                    let _ = overlay.set_ignore_cursor_events(locked);
                    settings.overlay_locked = Some(locked);
                    settings.save();
                    if !overlay_shown {
                        overlay_shown = true;
                        overlay.set_visible(true);
                    }
                    to_all("overlay", &json!({ "shown": overlay_shown, "locked": locked }));
                }
                Some(name) => to_all("hotkey", &json!(name)),
                None => {}
            },
            Event::UserEvent(UserEvent::Ipc(who, body)) => {
                let Ok(msg) = serde_json::from_str::<Value>(&body) else { return };
                let target = if who == Who::Overlay { &overlay_view } else { &webview };
                match msg["cmd"].as_str().unwrap_or_default() {
                    "ready" => {
                        live.replayed = true;
                        if let Some(l) = msg["lang"].as_str() {
                            live.lang = l.to_string();
                        }
                        let mode = live.mode.clone().unwrap_or_else(|| "regular".into());
                        let state = json!({
                            "status": status, "mode": live.mode, "map": live.map, "fix": live.fix, "trail": live.trail,
                            "onTop": settings.on_top.unwrap_or(false), "ui": settings.ui, "raid": live.raid,
                            "state": { "regular": load_state("regular"), "pve": load_state("pve") },
                            "overlay": { "shown": overlay_shown, "locked": locked },
                            "overlayAuto": settings.overlay_auto.unwrap_or(false),
                            "autostart": settings.autostart.unwrap_or(true),
                            "priceCheck": settings.price_check.unwrap_or(true),
                            "questRead": settings.quest_read.unwrap_or(true),
                        });
                        push(target, "init", &state);
                        let (s2, p, lang) = (store.clone(), proxy.clone(), live.lang.clone());
                        // data may need the network: load off the UI thread, then send quests
                        std::thread::spawn(move || {
                            let _ = s2.get(&mode, &lang, false);
                            let _ = p.send_event(UserEvent::Ipc(who, json!({ "cmd": "quests", "mode": mode }).to_string()));
                        });
                    }
                    "quests" => {
                        let mode = msg["mode"].as_str().unwrap_or("regular").to_string();
                        if let Some(l) = msg["lang"].as_str() {
                            live.lang = l.to_string();
                        }
                        let q = quests_json(&mut live, &store, &mode);
                        push(target, "quests", &q);
                    }
                    "journey" => {
                        let mode = msg["mode"].as_str().unwrap_or("regular").to_string();
                        let j = journey_for(&mut live, &mode);
                        let v = json!({ "mode": mode, "entries": j.entries, "raids": journey::raids(&j.entries) });
                        push(target, "journey", &v);
                    }
                    "setQuest" => {
                        let mode = msg["mode"].as_str().unwrap_or("regular").to_string();
                        let id = msg["id"].as_str().unwrap_or_default().to_string();
                        let state: Option<progress::State> = serde_json::from_value(msg["state"].clone()).ok();
                        let p = progress_for(&mut live, &mode);
                        p.set_manual(&id, state);
                        let _ = p.save(&progress::path_for(&config_dir(), &mode));
                        let q = quests_json(&mut live, &store, &mode);
                        to_all("quests", &q);
                    }
                    "saveState" => {
                        let mode = msg["mode"].as_str().unwrap_or("regular");
                        let _ = std::fs::create_dir_all(config_dir());
                        let _ = std::fs::write(state_path(mode), serde_json::to_vec(&msg["state"]).unwrap_or_default());
                        let other = if who == Who::Main { &overlay_view } else { &webview };
                        push(other, "state", &json!({ "mode": mode, "state": msg["state"] }));
                    }
                    "onTop" => {
                        let on = msg["on"].as_bool().unwrap_or(false);
                        window.set_always_on_top(on);
                        settings.on_top = Some(on);
                        settings.save();
                    }
                    "overlay" => {
                        overlay_auto_shown = false;
                        overlay_shown = msg["shown"].as_bool().unwrap_or(!overlay_shown);
                        overlay.set_visible(overlay_shown);
                        settings.overlay_shown = Some(overlay_shown);
                        settings.save();
                        to_all("overlay", &json!({ "shown": overlay_shown, "locked": locked }));
                    }
                    "overlayAuto" => {
                        settings.overlay_auto = msg["on"].as_bool();
                        settings.save();
                    }
                    "autostart" => {
                        let on = msg["on"].as_bool().unwrap_or(true);
                        settings.autostart = Some(on);
                        settings.save();
                        set_autostart(on);
                    }
                    "quit" => {
                        settings.save();
                        *control_flow = ControlFlow::Exit;
                    }
                    "questRead" if who == Who::Main => {
                        let on = msg["on"].as_bool().unwrap_or(true);
                        quest_read_on.store(on, std::sync::atomic::Ordering::Relaxed);
                        settings.quest_read = Some(on);
                        settings.save();
                    }
                    "priceCheck" if who == Who::Main => {
                        let on = msg["on"].as_bool().unwrap_or(true);
                        price_on.store(on, std::sync::atomic::Ordering::Relaxed);
                        settings.price_check = Some(on);
                        settings.save();
                    }
                    "uninstall" => {
                        uninstall();
                        *control_flow = ControlFlow::Exit;
                    }
                    "drag" if who == Who::Overlay => {
                        let _ = overlay.drag_window();
                    }
                    "target" => {
                        let other = if who == Who::Main { &overlay_view } else { &webview };
                        push(other, "target", &msg["target"]);
                    }
                    "ui" if who == Who::Main => {
                        settings.ui = Some(msg["ui"].clone());
                        settings.save();
                        push(&overlay_view, "ui", &msg["ui"]);
                    }
                    "open" => open_url(msg["url"].as_str().unwrap_or_default()),
                    _ => {}
                }
            }
            Event::WindowEvent { window_id, event: WindowEvent::Moved(_) | WindowEvent::Resized(_), .. } => {
                if window_id == main_id {
                    let maximized = window.is_maximized();
                    settings.maximized = Some(maximized);
                    if !maximized && !window.is_minimized() {
                        if let Ok(pos) = window.outer_position() {
                            let size = window.inner_size();
                            settings.window = Some([pos.x, pos.y, size.width as i32, size.height as i32]);
                        }
                    }
                } else if window_id == overlay_id {
                    if let Ok(pos) = overlay.outer_position() {
                        let size = overlay.inner_size();
                        settings.overlay = Some([pos.x, pos.y, size.width as i32, size.height as i32]);
                    }
                }
            }
            Event::WindowEvent { window_id, event: WindowEvent::CloseRequested, .. } if window_id == main_id => {
                settings.save();
                if settings.autostart.unwrap_or(true) {
                    // keep reading the logs (journal, overlay, hotkeys); the shortcut or the next game start brings it back
                    hidden = true;
                    window.set_visible(false);
                } else {
                    *control_flow = ControlFlow::Exit;
                }
            }
            _ => {}
        }
    });
}

fn e_at(e: &logs::LogEvent) -> Value {
    match e {
        logs::LogEvent::MapLoading { at, .. } | logs::LogEvent::MapLocation { at, .. } => json!(at),
        _ => Value::Null,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn query_values_are_unescaped() {
        assert_eq!(unescape("gas%20analyzer"), "gas analyzer");
        assert_eq!(unescape("a+b"), "a b");
        assert_eq!(unescape("%D0%B3"), "г");
        assert_eq!(unescape("100%"), "100%");
    }
}
