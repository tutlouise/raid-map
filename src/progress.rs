//! Quest progress: what the game's logs said, what the player set by hand, and what follows from
//! both (a started quest means everything it needs was finished).

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Active,
    Done,
    Failed,
    /// Set by hand: not started (undoes a log or an inference).
    Todo,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Seen {
    pub state: State,
    pub at: String,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
pub struct Progress {
    /// From the game's logs, the latest message per quest.
    #[serde(default)]
    pub log: HashMap<String, Seen>,
    /// Set by hand; cleared for a quest when the game reports something newer about it.
    #[serde(default)]
    pub manual: HashMap<String, State>,
}

pub fn state_for(status: u8) -> Option<State> {
    match status {
        10 => Some(State::Active),
        11 => Some(State::Failed),
        12 => Some(State::Done),
        _ => None,
    }
}

impl Progress {
    pub fn load(path: &Path) -> Self {
        std::fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
    }

    pub fn save(&self, path: &Path) -> std::io::Result<()> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let tmp = path.with_extension("tmp");
        std::fs::write(&tmp, serde_json::to_vec_pretty(self)?)?;
        std::fs::rename(tmp, path)
    }

    /// Records a quest message from the logs. Returns true if it was news (not already recorded).
    pub fn record(&mut self, id: &str, status: u8, at: &str) -> bool {
        let Some(state) = state_for(status) else { return false };
        if let Some(seen) = self.log.get(id) {
            if seen.at.as_str() >= at {
                return false;
            }
        }
        self.log.insert(id.to_string(), Seen { state, at: at.to_string() });
        self.manual.remove(id);
        true
    }

    pub fn set_manual(&mut self, id: &str, state: Option<State>) {
        match state {
            Some(s) => {
                self.manual.insert(id.to_string(), s);
            }
            None => {
                self.manual.remove(id);
            }
        }
    }

    /// Every quest's state. `requires` maps a quest to the quests that must be finished first.
    /// A quest that is active or done implies its requirements are done, unless set by hand.
    pub fn effective(&self, requires: &HashMap<String, Vec<String>>) -> HashMap<String, State> {
        let mut out: HashMap<String, State> = HashMap::new();
        for (id, seen) in &self.log {
            out.insert(id.clone(), seen.state);
        }
        for (id, s) in &self.manual {
            out.insert(id.clone(), *s);
        }
        let mut queue: VecDeque<String> = out
            .iter()
            .filter(|(_, s)| matches!(s, State::Active | State::Done))
            .map(|(id, _)| id.clone())
            .collect();
        let mut visited: HashSet<String> = HashSet::new();
        while let Some(id) = queue.pop_front() {
            if !visited.insert(id.clone()) {
                continue;
            }
            for req in requires.get(&id).into_iter().flatten() {
                if self.manual.contains_key(req) {
                    continue;
                }
                match out.get(req) {
                    Some(State::Done) => {}
                    // a started requirement can't be unfinished if what follows it has begun
                    _ => {
                        out.insert(req.clone(), State::Done);
                    }
                }
                queue.push_back(req.clone());
            }
        }
        out.retain(|_, s| *s != State::Todo);
        out
    }
}

pub fn path_for(dir: &Path, mode: &str) -> PathBuf {
    dir.join(format!("progress-{mode}.json"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reqs(pairs: &[(&str, &[&str])]) -> HashMap<String, Vec<String>> {
        pairs.iter().map(|(k, v)| (k.to_string(), v.iter().map(|s| s.to_string()).collect())).collect()
    }

    #[test]
    fn latest_log_message_wins_and_replays_are_not_news() {
        let mut p = Progress::default();
        assert!(p.record("a", 10, "2026-11-30 10:00:00.000"));
        assert!(p.record("a", 12, "2026-11-30 11:00:00.000"));
        assert!(!p.record("a", 10, "2026-11-30 10:00:00.000"));
        assert_eq!(p.log["a"].state, State::Done);
    }

    #[test]
    fn a_started_quest_marks_its_chain_done() {
        let mut p = Progress::default();
        p.record("c", 10, "2026-11-30 10:00:00.000");
        let e = p.effective(&reqs(&[("c", &["b"]), ("b", &["a"])]));
        assert_eq!(e["c"], State::Active);
        assert_eq!(e["b"], State::Done);
        assert_eq!(e["a"], State::Done);
    }

    #[test]
    fn hand_set_state_beats_inference_until_the_game_says_more() {
        let mut p = Progress::default();
        p.record("b", 10, "2026-11-30 10:00:00.000");
        p.set_manual("a", Some(State::Todo));
        p.set_manual("b", Some(State::Done));
        let e = p.effective(&reqs(&[("b", &["a"])]));
        assert_eq!(e.get("a"), None);
        assert_eq!(e["b"], State::Done);
        assert!(p.record("b", 11, "2026-11-30 12:00:00.000"));
        assert_eq!(p.effective(&HashMap::new())["b"], State::Failed);
    }

    #[test]
    fn saves_and_loads() {
        let path = std::env::temp_dir().join(format!("raid-map-progress-{}.json", std::process::id()));
        let mut p = Progress::default();
        p.record("a", 12, "2026-11-30 10:00:00.000");
        p.set_manual("b", Some(State::Active));
        p.save(&path).unwrap();
        let q = Progress::load(&path);
        std::fs::remove_file(&path).ok();
        assert_eq!(q.log, p.log);
        assert_eq!(q.manual, p.manual);
    }
}
