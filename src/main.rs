#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
//! Raid Map: a live map for Escape from Tarkov. Your position comes from the names the game gives
//! its screenshots; the map, quest and loot positions from tarkov.dev; quest progress from the
//! game's own log files. Nothing reads or touches the game itself.

mod data;
mod logs;
mod progress;
mod screens;

use std::borrow::Cow;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::mpsc;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tao::dpi::{PhysicalPosition, PhysicalSize};
use tao::event::{Event, StartCause, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tao::window::{Icon, WindowBuilder};
use wry::http::{header::CONTENT_TYPE, Request, Response};
use wry::{WebContext, WebViewBuilder};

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

enum UserEvent {
    Fix(screens::Fix),
    Logs(logs::Batch),
    Ipc(String),
}

/// What the page needs to know; replayed in full when it (re)loads.
#[derive(Default)]
struct Live {
    mode: Option<String>,
    map: Option<Value>,
    fix: Option<screens::Fix>,
    trail: Vec<screens::Fix>,
    progress: HashMap<String, progress::Progress>,
    replayed: bool,
}

fn progress_for<'a>(live: &'a mut Live, mode: &str) -> &'a mut progress::Progress {
    live.progress.entry(mode.to_string()).or_insert_with(|| progress::Progress::load(&progress::path_for(&config_dir(), mode)))
}

fn quests_json(live: &mut Live, store: &data::Store, mode: &str) -> Value {
    let requires = store.get(mode, false).map(|d| d.requires.clone()).unwrap_or_default();
    let p = progress_for(live, mode);
    json!({ "mode": mode, "states": p.effective(&requires), "manual": p.manual })
}

const UI: [(&str, &str, &[u8]); 6] = [
    ("/index.html", "text/html", include_bytes!("../ui/index.html")),
    ("/style.css", "text/css", include_bytes!("../ui/style.css")),
    ("/app.js", "text/javascript", include_bytes!("../ui/app.js")),
    ("/geo.js", "text/javascript", include_bytes!("../ui/geo.js")),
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

fn query(req: &Request<Vec<u8>>) -> HashMap<String, String> {
    req.uri()
        .query()
        .unwrap_or_default()
        .split('&')
        .filter_map(|kv| kv.split_once('='))
        .map(|(k, v)| (k.to_string(), v.replace("%20", " ")))
        .collect()
}

fn serve(store: &data::Store, req: Request<Vec<u8>>) -> Response<Cow<'static, [u8]>> {
    let path = req.uri().path().to_string();
    let path = if path == "/" { "/index.html".to_string() } else { path };
    if let Some((_, kind, body)) = UI.iter().find(|(p, _, _)| *p == path) {
        return respond(200, kind, body.to_vec());
    }
    let q = query(&req);
    let mode = q.get("mode").map(String::as_str).unwrap_or("regular");
    let refresh = q.get("refresh").is_some_and(|v| v == "1");
    match path.as_str() {
        "/api/overview" => match store.get(mode, refresh) {
            Ok(d) => respond(200, "application/json", serde_json::to_vec(&d.overview()).unwrap_or_default()),
            Err(e) => respond(503, "application/json", serde_json::to_vec(&json!({ "error": e })).unwrap_or_default()),
        },
        "/api/map" => {
            let id = q.get("id").cloned().unwrap_or_default();
            match store.get(mode, false).map(|d| d.map(&id)) {
                Ok(Some(m)) => respond(200, "application/json", serde_json::to_vec(&m).unwrap_or_default()),
                Ok(None) => respond(404, "application/json", b"{\"error\":\"no such map\"}".to_vec()),
                Err(e) => respond(503, "application/json", serde_json::to_vec(&json!({ "error": e })).unwrap_or_default()),
            }
        }
        p if p.starts_with("/svg/") => match store.svg(&p[5..]) {
            Ok(b) => respond(200, "image/svg+xml", b),
            Err(e) => respond(502, "text/plain", e.into_bytes()),
        },
        _ => respond(404, "text/plain", b"not found".to_vec()),
    }
}

fn icon() -> Option<Icon> {
    // A mauve ring with a dark arrow: the player marker.
    let n = 64u32;
    let mut rgba = vec![0u8; (n * n * 4) as usize];
    let c = (n as f32 - 1.0) / 2.0;
    for y in 0..n {
        for x in 0..n {
            let (dx, dy) = (x as f32 - c, y as f32 - c);
            let d = (dx * dx + dy * dy).sqrt();
            let i = ((y * n + x) * 4) as usize;
            let inside_arrow = {
                let t = (y as f32 - 12.0) / 40.0; // 0 at the tip, 1 at the base
                (0.0..=1.0).contains(&t) && dx.abs() <= t * 16.0 && !(t > 0.7 && dx.abs() < (t - 0.7) * 30.0)
            };
            if d <= c {
                let (r, g, b) = if inside_arrow { (30, 30, 46) } else { (203, 166, 247) };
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

fn main() {
    let mut settings = Settings::load();
    let store = Arc::new(data::Store::new(cache_dir()));
    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy: EventLoopProxy<UserEvent> = event_loop.create_proxy();

    let mut wb = WindowBuilder::new().with_title("Raid Map").with_window_icon(icon()).with_min_inner_size(PhysicalSize::new(420, 360));
    if let Some([x, y, w, h]) = settings.window {
        wb = wb.with_position(PhysicalPosition::new(x, y)).with_inner_size(PhysicalSize::new(w.max(420) as u32, h.max(360) as u32));
    } else {
        // first start: the second monitor if there is one, else most of the main one
        let monitors: Vec<_> = event_loop.available_monitors().collect();
        let primary = event_loop.primary_monitor();
        let pick = monitors.iter().find(|m| Some(m.name()) != primary.as_ref().map(|p| p.name())).or(primary.as_ref());
        if let Some(m) = pick {
            let (pos, size) = (m.position(), m.size());
            wb = wb
                .with_position(PhysicalPosition::new(pos.x + 40, pos.y + 40))
                .with_inner_size(PhysicalSize::new(size.width.saturating_sub(80), size.height.saturating_sub(140)));
        }
    }
    let window = wb.with_always_on_top(settings.on_top.unwrap_or(false)).build(&event_loop).expect("window");
    if settings.maximized.unwrap_or(settings.window.is_none()) {
        window.set_maximized(true);
    }

    let mut web_context = WebContext::new(Some(cache_dir().join("webview")));
    let serve_store = store.clone();
    let ipc_proxy = proxy.clone();
    let webview = WebViewBuilder::new_with_web_context(&mut web_context)
        .with_background_color((17, 17, 27, 255))
        .with_asynchronous_custom_protocol("rm".into(), move |_id, req, responder| {
            let store = serve_store.clone();
            std::thread::spawn(move || responder.respond(serve(&store, req)));
        })
        .with_ipc_handler(move |req: Request<String>| {
            let _ = ipc_proxy.send_event(UserEvent::Ipc(req.into_body()));
        })
        .with_navigation_handler(|url| url.starts_with("http://rm.localhost/") || url.starts_with("rm://"))
        .with_new_window_req_handler(|url, _features| {
            open_url(&url);
            wry::NewWindowResponse::Deny
        })
        .with_devtools(cfg!(debug_assertions))
        .with_url("http://rm.localhost/index.html")
        .build(&window)
        .expect("webview");

    // screenshots
    let shots_dir = settings.screenshots.clone().or_else(screens::default_dir);
    let mut live = Live::default();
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

    let push = |wv: &wry::WebView, kind: &str, payload: Value| {
        let msg = json!({ "kind": kind, "data": payload });
        let _ = wv.evaluate_script(&format!("window.RM && RM.receive({msg})"));
    };

    let status = json!({
        "version": VERSION,
        "screenshots": shots_dir.as_ref().map(|p| p.display().to_string()),
        "logs": logs_dir.as_ref().map(|p| p.display().to_string()),
    });

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::NewEvents(StartCause::Init) => {}
            Event::UserEvent(UserEvent::Fix(fix)) => {
                if live.trail.last().is_none_or(|l| fix.at.saturating_sub(l.at) > 45 * 60 * 1000) {
                    live.trail.clear(); // a gap this long is a new raid
                }
                live.trail.push(fix.clone());
                if live.trail.len() > 400 {
                    live.trail.remove(0);
                }
                live.fix = Some(fix.clone());
                push(&webview, "fix", json!(fix));
            }
            Event::UserEvent(UserEvent::Logs(batch)) => {
                let mode = batch.mode.clone();
                let mut changed = false;
                for e in &batch.events {
                    match e {
                        logs::LogEvent::Task { id, status, at } => {
                            changed |= progress_for(&mut live, &mode).record(id, *status, at);
                        }
                        logs::LogEvent::MapLoading { .. } | logs::LogEvent::MapLocation { .. } => {
                            let v = json!({ "event": e, "live": batch.live });
                            live.map = Some(v.clone());
                            if batch.live {
                                live.trail.clear();
                            }
                            if batch.live || live.replayed {
                                push(&webview, "map", v);
                            }
                        }
                        logs::LogEvent::Mode { .. } => {}
                    }
                }
                let mode_changed = live.mode.as_deref() != Some(mode.as_str());
                live.mode = Some(mode.clone());
                if changed {
                    let _ = progress_for(&mut live, &mode).save(&progress::path_for(&config_dir(), &mode));
                }
                if live.replayed && (changed || mode_changed) {
                    if mode_changed {
                        push(&webview, "mode", json!(mode));
                    }
                    let q = quests_json(&mut live, &store, &mode);
                    push(&webview, "quests", q);
                }
            }
            Event::UserEvent(UserEvent::Ipc(body)) => {
                let Ok(msg) = serde_json::from_str::<Value>(&body) else { return };
                match msg["cmd"].as_str().unwrap_or_default() {
                    "ready" => {
                        live.replayed = true;
                        let mode = msg["mode"].as_str().map(String::from).or(live.mode.clone()).unwrap_or_else(|| "regular".into());
                        let state = json!({
                            "status": status, "mode": live.mode, "map": live.map, "fix": live.fix, "trail": live.trail,
                            "onTop": settings.on_top.unwrap_or(false), "ui": settings.ui,
                        });
                        push(&webview, "init", state);
                        let s2 = store.clone();
                        // data may need the network: load off the UI thread, then send quests
                        let p = proxy.clone();
                        std::thread::spawn(move || {
                            let _ = s2.get(&mode, false);
                            let _ = p.send_event(UserEvent::Ipc(json!({ "cmd": "quests", "mode": mode }).to_string()));
                        });
                    }
                    "quests" => {
                        let mode = msg["mode"].as_str().unwrap_or("regular").to_string();
                        let q = quests_json(&mut live, &store, &mode);
                        push(&webview, "quests", q);
                    }
                    "setQuest" => {
                        let mode = msg["mode"].as_str().unwrap_or("regular").to_string();
                        let id = msg["id"].as_str().unwrap_or_default().to_string();
                        let state: Option<progress::State> = serde_json::from_value(msg["state"].clone()).ok();
                        let p = progress_for(&mut live, &mode);
                        p.set_manual(&id, state);
                        let _ = p.save(&progress::path_for(&config_dir(), &mode));
                        let q = quests_json(&mut live, &store, &mode);
                        push(&webview, "quests", q);
                    }
                    "onTop" => {
                        let on = msg["on"].as_bool().unwrap_or(false);
                        window.set_always_on_top(on);
                        settings.on_top = Some(on);
                        settings.save();
                    }
                    "ui" => {
                        settings.ui = Some(msg["ui"].clone());
                        settings.save();
                    }
                    "open" => open_url(msg["url"].as_str().unwrap_or_default()),
                    _ => {}
                }
            }
            Event::WindowEvent { event: WindowEvent::Moved(_) | WindowEvent::Resized(_), .. } => {
                let maximized = window.is_maximized();
                settings.maximized = Some(maximized);
                if !maximized && !window.is_minimized() {
                    if let (Ok(pos), size) = (window.outer_position(), window.inner_size()) {
                        settings.window = Some([pos.x, pos.y, size.width as i32, size.height as i32]);
                    }
                }
            }
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                settings.save();
                *control_flow = ControlFlow::Exit;
            }
            _ => {}
        }
    });
}
