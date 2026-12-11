//! Player position from Escape from Tarkov screenshot file names.
//!
//! The game names every screenshot after where it was taken:
//! `2026-12-10[18-35]_-279.32, 24.63, -206.37_0.05907, 0.66080, -0.05327, 0.74633_4.18 (0).png`
//! = date[hour-minute]_x, y, z_qx, qy, qz, qw_extra (n).png. Only the name is read, never the picture.

use std::path::{Path, PathBuf};
use std::sync::mpsc::Sender;
use std::sync::OnceLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use notify::{EventKind, RecursiveMode, Watcher};
use regex::Regex;
use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Fix {
    pub x: f64,
    pub y: f64,
    pub z: f64,
    /// Heading in degrees (game yaw), when the name carries a rotation.
    pub yaw: Option<f64>,
    /// Unix milliseconds the screenshot was written.
    pub at: u64,
}

fn name_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"^\d{4}-\d{2}-\d{2}\[\d{2}-\d{2}\]_?(?P<pos>.+) \(\d+\)\.png$").unwrap())
}

fn pos_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| {
        Regex::new(
            r"^(?P<x>-?\d+\.\d+), (?P<y>-?\d+\.\d+), (?P<z>-?\d+\.\d+)(?:_(?P<qx>-?\d+\.\d+), (?P<qy>-?\d+\.\d+), (?P<qz>-?\d+\.\d+), (?P<qw>-?\d+\.\d+))?",
        )
        .unwrap()
    })
}

/// Position and heading from a screenshot file name; `None` for any other file.
pub fn parse_name(name: &str) -> Option<(f64, f64, f64, Option<f64>)> {
    let caps = name_re().captures(name)?;
    let p = pos_re().captures(caps.name("pos")?.as_str())?;
    let num = |k: &str| p.name(k).and_then(|m| m.as_str().parse::<f64>().ok());
    let (x, y, z) = (num("x")?, num("y")?, num("z")?);
    let yaw = match (num("qx"), num("qy"), num("qz"), num("qw")) {
        (Some(qx), Some(qy), Some(qz), Some(qw)) => Some(yaw_degrees(qx, qy, qz, qw)),
        _ => None,
    };
    Some((x, y, z, yaw))
}

/// Yaw about Unity's up (Y) axis, in degrees, from the rotation quaternion (x, y, z, w).
pub fn yaw_degrees(qx: f64, qy: f64, qz: f64, qw: f64) -> f64 {
    let siny = 2.0 * (qw * qy + qx * qz);
    let cosy = 1.0 - 2.0 * (qz * qz + qy * qy);
    siny.atan2(cosy).to_degrees()
}

fn millis(t: SystemTime) -> u64 {
    t.duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn fix_for(path: &Path) -> Option<Fix> {
    let name = path.file_name()?.to_str()?;
    let (x, y, z, yaw) = parse_name(name)?;
    let at = std::fs::metadata(path).and_then(|m| m.modified()).map(millis).unwrap_or_else(|_| millis(SystemTime::now()));
    Some(Fix { x, y, z, yaw, at })
}

/// The newest screenshot in `dir` that carries a position.
pub fn latest(dir: &Path) -> Option<Fix> {
    let mut best: Option<(SystemTime, PathBuf)> = None;
    for entry in std::fs::read_dir(dir).ok()?.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else { continue };
        if parse_name(name).is_none() {
            continue;
        }
        let Ok(modified) = entry.metadata().and_then(|m| m.modified()) else { continue };
        if best.as_ref().is_none_or(|(t, _)| modified > *t) {
            best = Some((modified, path));
        }
    }
    best.and_then(|(_, p)| fix_for(&p))
}

/// The game's screenshot folder: Documents\Escape from Tarkov\Screenshots.
pub fn default_dir() -> Option<PathBuf> {
    Some(dirs::document_dir()?.join("Escape from Tarkov").join("Screenshots"))
}

/// Watches `dir` and sends a [`Fix`] for every new screenshot. The watcher lives as long as the
/// returned value.
pub fn watch(dir: PathBuf, tx: Sender<Fix>) -> notify::Result<notify::RecommendedWatcher> {
    let _ = std::fs::create_dir_all(&dir);
    let mut last: Option<PathBuf> = None;
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(event) = res else { return };
        if !matches!(event.kind, EventKind::Create(_) | EventKind::Modify(_)) {
            return;
        }
        for path in event.paths {
            if last.as_ref() == Some(&path) {
                continue;
            }
            // The game writes the file in pieces; the name is what matters, so a short wait
            // only gives the modified time a chance to settle.
            std::thread::sleep(Duration::from_millis(30));
            if let Some(fix) = fix_for(&path) {
                last = Some(path.clone());
                let _ = tx.send(fix);
            }
        }
    })?;
    watcher.watch(&dir, RecursiveMode::NonRecursive)?;
    Ok(watcher)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_position_and_heading_from_a_real_name() {
        let (x, y, z, yaw) =
            parse_name("2026-12-10[18-35]_-279.32, 24.63, -206.37_0.05907, 0.66080, -0.05327, 0.74633_4.18 (0).png").unwrap();
        assert_eq!((x, y, z), (-279.32, 24.63, -206.37));
        let yaw = yaw.unwrap();
        assert!((yaw - 82.96).abs() < 0.1, "yaw {yaw}");
    }

    #[test]
    fn negative_quaternion_gives_the_same_heading() {
        // q and -q are the same rotation
        let a = yaw_degrees(0.00710, -0.39792, -0.00115, -0.91739);
        let b = yaw_degrees(-0.00710, 0.39792, 0.00115, 0.91739);
        assert!((a - b).abs() < 1e-9);
    }

    #[test]
    fn a_name_without_rotation_still_places_the_player() {
        let (x, _, z, yaw) = parse_name("2024-01-02[03-04]_10.50, 1.00, -20.25 (1).png").unwrap();
        assert_eq!((x, z, yaw), (10.5, -20.25, None));
    }

    #[test]
    fn other_files_are_ignored() {
        assert!(parse_name("desktop.ini").is_none());
        assert!(parse_name("2026-12-10[18-35]_holiday (0).png").is_none());
        assert!(parse_name("2026-12-10[18-35]_1.00, 2.00, 3.00 (0).jpg").is_none());
    }
}
