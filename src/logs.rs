//! The game's own log files: which map is loading, PvP or PvE, and quest started / failed /
//! finished messages. Only read, never written.

use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::mpsc::Sender;
use std::sync::OnceLock;
use std::time::Duration;

use regex::Regex;
use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum LogEvent {
    /// A map started loading (`maps/city_preset.bundle`).
    MapLoading { scene: String, at: String },
    /// The raid was created on a map (the API's `nameId`, e.g. `TarkovStreets`).
    MapLocation { name_id: String, at: String },
    /// "Regular" (PvP) or "Pve".
    Mode { mode: String },
    /// Message type 10 started, 11 failed, 12 finished.
    Task { id: String, status: u8, at: String },
    /// The raid began (the player can move).
    RaidStarted { at: String },
    /// Back in the menus: the profile was reloaded.
    ProfileLoaded { at: String },
    /// Matching was aborted or cancelled before a raid.
    MatchAborted { at: String },
    /// The game logged where you are (it does when movement stutters: a few times a raid).
    Position { x: f64, y: f64, z: f64, at: String },
}

/// A batch from one log folder, with the mode that folder was played in.
#[derive(Debug, Clone)]
pub struct Batch {
    pub mode: String,
    pub events: Vec<LogEvent>,
    /// True for events read while the game writes them (not the start-up replay).
    pub live: bool,
    /// The first batch from a log folder that appeared while running: the game just started.
    pub opened: bool,
}

fn header_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3})").unwrap())
}

fn mode_key(raw: &str) -> String {
    if raw.eq_ignore_ascii_case("pve") {
        "pve".into()
    } else {
        "regular".into()
    }
}

/// Line-by-line reader that copes with a file still being written: a trailing partial line and an
/// unfinished JSON body wait for the next chunk.
#[derive(Default)]
pub struct Parser {
    partial: String,
    json: Option<(String, String)>,
}

impl Parser {
    pub fn feed(&mut self, chunk: &str, out: &mut Vec<LogEvent>) {
        self.partial.push_str(chunk);
        let Some(end) = self.partial.rfind('\n') else { return };
        let complete: String = self.partial.drain(..=end).collect();
        for raw in complete.split('\n') {
            let line = raw.trim_end_matches('\r');
            if let Some((at, body)) = self.json.as_mut() {
                if header_re().is_match(line) {
                    // a truncated or malformed JSON block ended when the next log entry started
                    self.json = None;
                } else {
                    body.push_str(line);
                    body.push('\n');
                    if line == "}" {
                        let (at, body) = (at.clone(), std::mem::take(body));
                        self.json = None;
                        parse_message(&at, &body, out);
                    }
                    continue;
                }
            }
            let Some(caps) = header_re().captures(line) else { continue };
            let at = caps[1].to_string();
            if line.contains("Got notification | ChatMessageReceived") {
                self.json = Some((at, String::new()));
                continue;
            }
            parse_line(&at, line, out);
        }
    }
}

fn parse_line(at: &str, line: &str, out: &mut Vec<LogEvent>) {
    static SCENE: OnceLock<Regex> = OnceLock::new();
    static LOCATION: OnceLock<Regex> = OnceLock::new();
    static MODE: OnceLock<Regex> = OnceLock::new();
    static POS: OnceLock<Regex> = OnceLock::new();
    if line.contains("|output|") {
        return;
    }
    if line.contains("scene preset path:") {
        let re = SCENE.get_or_init(|| Regex::new(r"scene preset path:(maps/[A-Za-z0-9_]+\.bundle)").unwrap());
        if let Some(c) = re.captures(line) {
            out.push(LogEvent::MapLoading { scene: c[1].to_string(), at: at.into() });
        }
    } else if line.contains("TRACE-NetworkGameCreate profileStatus") {
        let re = LOCATION.get_or_init(|| Regex::new(r"Location: ([^,\s]+)").unwrap());
        if let Some(c) = re.captures(line) {
            out.push(LogEvent::MapLocation { name_id: c[1].to_string(), at: at.into() });
        }
    } else if line.contains("|application|Reason:") && line.contains("Position:(") {
        let re = POS.get_or_init(|| Regex::new(r"Position:\((-?[0-9.]+), (-?[0-9.]+), (-?[0-9.]+)\)").unwrap());
        if let Some(c) = re.captures(line) {
            if let (Ok(x), Ok(y), Ok(z)) = (c[1].parse(), c[2].parse(), c[3].parse()) {
                out.push(LogEvent::Position { x, y, z, at: at.into() });
            }
        }
    } else if line.contains("|application|GameStarted:") {
        out.push(LogEvent::RaidStarted { at: at.into() });
    } else if line.contains("|application|PrepareSelectedProfileLocally") {
        out.push(LogEvent::ProfileLoaded { at: at.into() });
    } else if line.contains("Network game matching aborted") || line.contains("Network game matching cancelled") {
        out.push(LogEvent::MatchAborted { at: at.into() });
    } else if line.contains("Session mode: ") {
        let re = MODE.get_or_init(|| Regex::new(r"Session mode: ([A-Za-z]+)").unwrap());
        if let Some(c) = re.captures(line) {
            out.push(LogEvent::Mode { mode: mode_key(&c[1]) });
        }
    }
}

fn parse_message(at: &str, body: &str, out: &mut Vec<LogEvent>) {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(body) else { return };
    let msg = &v["message"];
    let Some(kind) = msg["type"].as_u64() else { return };
    if !(10..=12).contains(&kind) {
        return;
    }
    let Some(template) = msg["templateId"].as_str() else { return };
    let Some(id) = template.split(' ').next().filter(|s| s.len() == 24) else { return };
    out.push(LogEvent::Task { id: id.to_string(), status: kind as u8, at: at.to_string() });
}

/// Where the game keeps its logs: `<install>\build\Logs` (Steam) or `<install>\Logs` (launcher).
pub fn find_logs_dir(override_dir: Option<&Path>) -> Option<PathBuf> {
    if let Some(dir) = override_dir {
        return dir.is_dir().then(|| dir.to_path_buf());
    }
    for install in install_dirs() {
        for sub in ["build\\Logs", "Logs"] {
            let p = install.join(sub);
            if p.is_dir() {
                return Some(p);
            }
        }
    }
    None
}

#[cfg(windows)]
fn install_dirs() -> Vec<PathBuf> {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    use winreg::RegKey;
    let mut found = Vec::new();
    let roots = [
        (HKEY_LOCAL_MACHINE, "SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall"),
        (HKEY_LOCAL_MACHINE, "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall"),
        (HKEY_CURRENT_USER, "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall"),
    ];
    for (hive, path) in roots {
        let Ok(key) = RegKey::predef(hive).open_subkey(path) else { continue };
        for name in key.enum_keys().flatten() {
            let Ok(app) = key.open_subkey(&name) else { continue };
            let display: String = app.get_value("DisplayName").unwrap_or_default();
            if !display.to_ascii_lowercase().contains("escape from tarkov") && name != "EscapeFromTarkov" {
                continue;
            }
            let loc: String = app.get_value("InstallLocation").unwrap_or_default();
            if !loc.is_empty() {
                found.push(PathBuf::from(loc.trim_matches('"')));
            }
        }
    }
    found
}

#[cfg(not(windows))]
fn install_dirs() -> Vec<PathBuf> {
    Vec::new()
}

/// Log folders (`log_2026.12.10_18-50-12_<version>`) oldest first.
pub fn folders(logs: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = std::fs::read_dir(logs)
        .map(|rd| rd.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect())
        .unwrap_or_default();
    v.sort_by_key(|p| sort_key(p));
    v
}

fn sort_key(p: &Path) -> String {
    // log_YYYY.MM.DD_HH-MM-SS_version: the timestamp sorts as text
    let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
    name.trim_start_matches("log_").chars().take(19).collect()
}

fn is_tracked(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    n.ends_with(".log") && !n.contains("output") && (n.contains("application") || n.contains("notifications"))
}

/// Reads and then follows a folder's application and notification logs.
#[derive(Default)]
struct FolderTail {
    offsets: HashMap<PathBuf, u64>,
    parsers: HashMap<PathBuf, Parser>,
}

impl FolderTail {
    fn read(&mut self, folder: &Path) -> Vec<LogEvent> {
        let mut files: Vec<PathBuf> = std::fs::read_dir(folder)
            .map(|rd| {
                rd.flatten()
                    .map(|e| e.path())
                    .filter(|p| p.file_name().and_then(|n| n.to_str()).is_some_and(is_tracked))
                    .collect()
            })
            .unwrap_or_default();
        // application first: it says the mode the notifications belong to
        files.sort_by_key(|p| !p.to_string_lossy().to_ascii_lowercase().contains("application"));
        let mut out = Vec::new();
        for file in files {
            let offset = self.offsets.entry(file.clone()).or_insert(0);
            let Ok(mut f) = File::open(&file) else { continue };
            let Ok(len) = f.metadata().map(|m| m.len()) else { continue };
            if len < *offset {
                *offset = 0; // rotated or rewritten
            }
            if len == *offset || f.seek(SeekFrom::Start(*offset)).is_err() {
                continue;
            }
            let mut buf = Vec::new();
            if f.take(len - *offset).read_to_end(&mut buf).is_err() {
                continue;
            }
            *offset += buf.len() as u64;
            let text = String::from_utf8_lossy(&buf);
            self.parsers.entry(file).or_default().feed(&text, &mut out);
        }
        out
    }
}

fn folder_mode(events: &[LogEvent], fallback: &str) -> String {
    events
        .iter()
        .rev()
        .find_map(|e| match e {
            LogEvent::Mode { mode } => Some(mode.clone()),
            _ => None,
        })
        .unwrap_or_else(|| fallback.to_string())
}

/// Replays every log folder, then follows the newest one. Sends a [`Batch`] per folder with
/// anything in it.
pub fn follow(logs: PathBuf, tx: Sender<Batch>) {
    std::thread::Builder::new()
        .name("logs".into())
        .spawn(move || {
            let mut current: Option<PathBuf> = None;
            let mut tail = FolderTail::default();
            let mut mode = "regular".to_string();
            for folder in folders(&logs) {
                let mut t = FolderTail::default();
                let events = t.read(&folder);
                mode = folder_mode(&events, "regular");
                if !events.is_empty() && tx.send(Batch { mode: mode.clone(), events, live: false, opened: false }).is_err() {
                    return;
                }
                current = Some(folder);
                tail = t;
            }
            let mut opened = false;
            loop {
                std::thread::sleep(Duration::from_millis(1000));
                if let Some(newest) = folders(&logs).pop() {
                    if current.as_ref() != Some(&newest) {
                        current = Some(newest);
                        tail = FolderTail::default();
                        opened = true;
                    }
                }
                let Some(folder) = current.as_ref() else { continue };
                let events = tail.read(folder);
                if events.is_empty() {
                    continue;
                }
                mode = folder_mode(&events, &mode);
                if tx.send(Batch { mode: mode.clone(), events, live: true, opened }).is_err() {
                    return;
                }
                opened = false;
            }
        })
        .expect("spawn log reader");
}

#[cfg(test)]
mod tests {
    use super::*;

    const APP: &str = "2026-12-10 18:21:05.100|1.3.5.1.48982|Info|application|Session mode: Regular\n\
2026-12-10 18:50:48.069|1.3.5.1.48982|Info|application|scene preset path:maps/city_preset.bundle rcid:city.scenespreset.asset\n\
2026-12-10 18:50:57.445|1.3.5.1.48982|Debug|application|TRACE-NetworkGameCreate profileStatus: 'Profileid:abc, Status: Busy, RaidMode: Online, Location: TarkovStreets, Sid: x\n\
2026-12-10 18:50:58.000|1.3.5.1.48982|Info|output|application|scene preset path:maps/shopping_mall.bundle rcid:x\n";

    const NOTE: &str = "2026-11-30 22:14:41.161|1.3.5.1.48982|Info|push-notifications|Got notification | ChatMessageReceived\n\
{\n  \"type\": \"new_message\",\n  \"message\": {\n    \"type\": 10,\n    \"text\": \"quest started\",\n    \"templateId\": \"5936d90786f7742b1420ba5b description\",\n    \"items\": {}\n  }\n}\n\
2026-11-30 22:14:41.161|1.3.5.1.48982|Info|push-notifications|NotificationMessageProcessor.ProcessMessage | Received notification\n\
2026-11-30 22:15:00.000|1.3.5.1.48982|Info|push-notifications|Got notification | ChatMessageReceived\n\
{\n  \"message\": {\n    \"type\": 1,\n    \"templateId\": \"5936d90786f7742b1420ba5b x\"\n  }\n}\n";

    #[test]
    fn reads_map_and_mode_from_the_application_log() {
        let mut out = Vec::new();
        Parser::default().feed(APP, &mut out);
        assert_eq!(
            out,
            vec![
                LogEvent::Mode { mode: "regular".into() },
                LogEvent::MapLoading { scene: "maps/city_preset.bundle".into(), at: "2026-12-10 18:50:48.069".into() },
                LogEvent::MapLocation { name_id: "TarkovStreets".into(), at: "2026-12-10 18:50:57.445".into() },
            ]
        );
    }

    #[test]
    fn reads_positions_the_game_logs() {
        let text = "2026-12-10 19:25:01.916|1.3.5.1.48982|Info|application|Reason:PacketsQueue, Position:(160.640, 1.155, -191.373), SpeedLimit:4.02, CurrentState:Run, StrengthSummaryLevel:2, WalkSpeedLimit:1\n";
        let mut out = Vec::new();
        Parser::default().feed(text, &mut out);
        assert_eq!(out, vec![LogEvent::Position { x: 160.64, y: 1.155, z: -191.373, at: "2026-12-10 19:25:01.916".into() }]);
    }

    #[test]
    fn reads_the_raid_lifecycle() {
        let text = "2026-12-10 19:07:09.862|1.3.5.1.48982|Info|application|GameStarted:71.47(11.56) real:95.71(12.04) diff:24.23\n\
2026-12-10 19:30:00.000|1.3.5.1.48982|Info|application|PrepareSelectedProfileLocally ProfileId:x AccountId:1\n\
2026-12-10 18:48:54.007|1.3.5.1.48982|Info|application|Network game matching aborted. ErrorCode: 0\n";
        let mut out = Vec::new();
        Parser::default().feed(text, &mut out);
        assert_eq!(
            out,
            vec![
                LogEvent::RaidStarted { at: "2026-12-10 19:07:09.862".into() },
                LogEvent::ProfileLoaded { at: "2026-12-10 19:30:00.000".into() },
                LogEvent::MatchAborted { at: "2026-12-10 18:48:54.007".into() },
            ]
        );
    }

    #[test]
    fn reads_quest_started_and_skips_player_messages() {
        let mut out = Vec::new();
        Parser::default().feed(NOTE, &mut out);
        assert_eq!(
            out,
            vec![LogEvent::Task { id: "5936d90786f7742b1420ba5b".into(), status: 10, at: "2026-11-30 22:14:41.161".into() }]
        );
    }

    #[test]
    fn a_message_split_across_reads_is_still_read_once() {
        let mut p = Parser::default();
        let mut out = Vec::new();
        let (a, b) = NOTE.split_at(120);
        p.feed(a, &mut out);
        assert!(out.is_empty());
        p.feed(b, &mut out);
        assert_eq!(out.len(), 1);
    }

    #[test]
    fn folders_sort_by_their_timestamp() {
        let dir = std::env::temp_dir().join(format!("raid-map-logs-{}", std::process::id()));
        for name in ["log_2026.12.10_18-50-12_1.3.5.1", "log_2026.11.30_19-32-27_1.3.5.1", "log_2026.12.01_15-05-02_1.3.5.1"] {
            std::fs::create_dir_all(dir.join(name)).unwrap();
        }
        let names: Vec<String> =
            folders(&dir).iter().map(|p| p.file_name().unwrap().to_string_lossy().into_owned()).collect();
        std::fs::remove_dir_all(&dir).ok();
        assert_eq!(names[0], "log_2026.11.30_19-32-27_1.3.5.1");
        assert_eq!(names[2], "log_2026.12.10_18-50-12_1.3.5.1");
    }

    #[test]
    fn only_application_and_notification_logs_are_followed() {
        assert!(is_tracked("2026.12.10_18-50-12_1.3.5.1.48982 application_000.log"));
        assert!(is_tracked("2026.12.10_18-50-12_1.3.5.1.48982 push-notifications_000.log"));
        assert!(!is_tracked("2026.12.10_18-50-12_1.3.5.1.48982 output_000.log"));
        assert!(!is_tracked("2026.12.10_18-50-12_1.3.5.1.48982 backend_000.log"));
    }

    #[test]
    fn malformed_json_recovers_on_next_log_header() {
        let text = "2026-11-30 22:14:41.161|1.3.5.1.48982|Info|push-notifications|Got notification | ChatMessageReceived\n\
{\n  \"message\": { \"truncated\": true\n\
2026-11-30 22:15:00.000|1.3.5.1.48982|Info|application|GameStarted:71.47(11.56)\n";
        let mut out = Vec::new();
        Parser::default().feed(text, &mut out);
        assert_eq!(out, vec![LogEvent::RaidStarted { at: "2026-11-30 22:15:00.000".into() }]);
    }
}
