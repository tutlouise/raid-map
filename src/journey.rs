//! A lasting record of raids and quest messages, built from the game's logs. The game deletes old
//! log folders; this keeps what they said.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use crate::logs::LogEvent;

const CAP: usize = 6000;

#[derive(Default)]
pub struct Journey {
    pub entries: Vec<Value>,
    keys: HashSet<String>,
    dirty: bool,
}

fn key(e: &Value) -> String {
    format!("{}|{}|{}", e["k"].as_str().unwrap_or(""), e["at"].as_str().unwrap_or(""), e["id"].as_str().unwrap_or(""))
}

pub fn path_for(dir: &Path, mode: &str) -> PathBuf {
    dir.join(format!("journey-{mode}.json"))
}

impl Journey {
    pub fn load(path: &Path) -> Self {
        let entries: Vec<Value> = std::fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        let keys = entries.iter().map(key).collect();
        Journey { entries, keys, dirty: false }
    }

    pub fn save(&mut self, path: &Path) {
        if !self.dirty {
            return;
        }
        if let Some(d) = path.parent() {
            let _ = std::fs::create_dir_all(d);
        }
        if std::fs::write(path, serde_json::to_vec(&self.entries).unwrap_or_default()).is_ok() {
            self.dirty = false;
        }
    }

    /// Adds what an event means for the record; returns the entry if it is new.
    pub fn note(&mut self, e: &LogEvent) -> Option<Value> {
        let entry = match e {
            LogEvent::Task { id, status, at } => json!({ "k": "quest", "at": at, "id": id, "status": status }),
            LogEvent::MapLoading { scene, at } => json!({ "k": "load", "at": at, "scene": scene }),
            LogEvent::MapLocation { name_id, at } => json!({ "k": "location", "at": at, "id": name_id }),
            LogEvent::RaidStarted { at } => json!({ "k": "start", "at": at }),
            LogEvent::ProfileLoaded { at } => json!({ "k": "menu", "at": at }),
            LogEvent::MatchAborted { at } => json!({ "k": "abort", "at": at }),
            LogEvent::Mode { .. } | LogEvent::Position { .. } => return None,
        };
        if !self.keys.insert(key(&entry)) {
            return None;
        }
        // keep time order; replays arrive in order, so this is almost always a push
        let pos = self.entries.partition_point(|x| x["at"].as_str() <= entry["at"].as_str());
        self.entries.insert(pos, entry.clone());
        if self.entries.len() > CAP {
            let gone = self.entries.remove(0);
            self.keys.remove(&key(&gone));
        }
        self.dirty = true;
        Some(entry)
    }
}

/// Raids rebuilt from the record: map, load, start and end times, and the quest messages logged
/// from loading until the next raid loads.
pub fn raids(entries: &[Value]) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    for e in entries {
        let k = e["k"].as_str().unwrap_or("");
        match k {
            "load" => out.push(json!({ "scene": e["scene"], "loaded": e["at"], "started": null, "ended": null, "aborted": false, "quests": [] })),
            "location" => {
                if let Some(r) = out.last_mut() {
                    if r["ended"].is_null() {
                        r["nameId"] = e["id"].clone();
                    }
                }
            }
            "start" => {
                if let Some(r) = out.last_mut() {
                    if r["started"].is_null() {
                        r["started"] = e["at"].clone();
                    }
                }
            }
            "menu" => {
                if let Some(r) = out.last_mut() {
                    if !r["started"].is_null() && r["ended"].is_null() {
                        r["ended"] = e["at"].clone();
                    }
                }
            }
            "abort" => {
                if let Some(r) = out.last_mut() {
                    if r["started"].is_null() {
                        r["aborted"] = json!(true);
                    }
                }
            }
            "quest" => {
                if let Some(r) = out.last_mut() {
                    if let Some(q) = r["quests"].as_array_mut() {
                        q.push(json!([e["id"], e["status"], e["at"]]));
                    }
                }
            }
            _ => {}
        }
    }
    out.retain(|r| !r["aborted"].as_bool().unwrap_or(false));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ev(k: &str, at: &str) -> LogEvent {
        match k {
            "load" => LogEvent::MapLoading { scene: "maps/city_preset.bundle".into(), at: at.into() },
            "start" => LogEvent::RaidStarted { at: at.into() },
            "menu" => LogEvent::ProfileLoaded { at: at.into() },
            "abort" => LogEvent::MatchAborted { at: at.into() },
            _ => LogEvent::Task { id: "q1".into(), status: 12, at: at.into() },
        }
    }

    #[test]
    fn replayed_events_are_recorded_once() {
        let mut j = Journey::default();
        assert!(j.note(&ev("load", "2026-12-10 18:00:00.000")).is_some());
        assert!(j.note(&ev("load", "2026-12-10 18:00:00.000")).is_none());
        assert_eq!(j.entries.len(), 1);
    }

    #[test]
    fn raids_pair_load_start_and_menu_and_drop_aborted_ones() {
        let mut j = Journey::default();
        for (k, at) in [
            ("load", "2026-12-10 18:00:00.000"),
            ("abort", "2026-12-10 18:01:00.000"),
            ("load", "2026-12-10 18:05:00.000"),
            ("start", "2026-12-10 18:06:00.000"),
            ("quest", "2026-12-10 18:20:00.000"),
            ("menu", "2026-12-10 18:30:00.000"),
        ] {
            j.note(&ev(k, at));
        }
        let r = raids(&j.entries);
        assert_eq!(r.len(), 1);
        assert_eq!(r[0]["started"], "2026-12-10 18:06:00.000");
        assert_eq!(r[0]["ended"], "2026-12-10 18:30:00.000");
        assert_eq!(r[0]["quests"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn out_of_order_entries_land_in_time_order() {
        let mut j = Journey::default();
        j.note(&ev("menu", "2026-12-10 18:30:00.000"));
        j.note(&ev("start", "2026-12-10 18:06:00.000"));
        assert_eq!(j.entries[0]["k"], "start");
    }
}
