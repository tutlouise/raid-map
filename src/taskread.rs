//! Quest progress off the game's Tasks screen: each objective there shows its count ("14/15")
//! beside its text. The game writes these counts nowhere on this PC (its logs carry only a
//! quest's start and finish), so they are read where the player sees them.

use crate::pricecheck::{loose, norm, Line};

/// An objective with a count, as the matcher needs it.
pub struct Objective {
    pub id: String,
    /// its text, normalized (`pricecheck::norm`) and with look-alike letters as one (`loose`)
    pub text: String,
    pub count: i64,
}

impl Objective {
    pub fn new(id: &str, text: &str, count: i64) -> Self {
        Objective { id: id.to_string(), text: loose(&norm(text)), count }
    }
}

/// A count read on the screen: "14/15", its centre and left edge.
struct Count {
    n: i64,
    of: i64,
    cy: f32,
    x: f32,
}

fn counts(lines: &[Line]) -> Vec<Count> {
    let mut out = Vec::new();
    for line in lines {
        let ws = &line.words;
        for i in 0..ws.len() {
            // "14/15" as one word, or "14", "/", "15" / "14/", "15" as several
            let mut text = String::new();
            for j in i..ws.len().min(i + 3) {
                text.push_str(&ws[j].text);
                // the game's font: its 0 reads as O or Ø, its slash at times as ,' ("3ø,'3Ø" = 30/30)
                let t: String = text.replace(",'", "/").replace("',", "/").chars().map(|c| match c { 'O' | 'o' | 'Ø' | 'ø' => '0', 'l' | 'I' | '|' => '1', c => c }).collect();
                let Some((a, b)) = t.split_once('/') else { continue };
                let (Ok(n), Ok(of)) = (a.parse::<i64>(), b.parse::<i64>()) else { continue };
                if of >= 2 && (0..=of).contains(&n) {
                    let (top, bottom) = (ws[i].y.min(ws[j].y) as f32, (ws[i].y + ws[i].h).max(ws[j].y + ws[j].h) as f32);
                    out.push(Count { n, of, cy: (top + bottom) / 2.0, x: ws[i].x as f32 });
                    break;
                }
            }
        }
    }
    out
}

fn lev(a: &[char], b: &[char]) -> usize {
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    for (i, ca) in a.iter().enumerate() {
        let mut cur = vec![i + 1; b.len() + 1];
        for (j, cb) in b.iter().enumerate() {
            cur[j + 1] = (prev[j] + usize::from(ca != cb)).min(prev[j + 1] + 1).min(cur[j] + 1);
        }
        prev = cur;
    }
    prev[b.len()]
}

/// The objectives the screen shows a count for: (objective id, done so far). A line of text
/// must start an objective's text (it may wrap: the rest is on the next line), and a count
/// whose total is that objective's sits on its row or just under it, to its right. Objectives
/// with the same text and total in other quests all get the count: the page keeps it only for
/// the quest that is running.
pub fn progress(lines: &[Line], objectives: &[Objective]) -> Vec<(String, i64)> {
    let counts = counts(lines);
    if counts.is_empty() {
        return Vec::new();
    }
    let mut out: Vec<(String, i64)> = Vec::new();
    for line in lines {
        let Some(first) = line.words.first() else { continue };
        let t: Vec<char> = loose(&norm(&line.text)).chars().collect();
        if t.len() < 12 {
            continue;
        }
        let left = first.x as f32;
        let (top, bottom) = line.words.iter().fold((f32::MAX, f32::MIN), |(a, b), w| (a.min(w.y as f32), b.max((w.y + w.h) as f32)));
        let h = (bottom - top).max(8.0);
        let cy = (top + bottom) / 2.0;
        for o in objectives {
            let ot: Vec<char> = o.text.chars().collect();
            // the line is the objective's text or its start; a few misread letters allowed
            if ot.len() + 2 < t.len() || ot.first() != t.first() {
                continue;
            }
            let start = &ot[..t.len().min(ot.len())];
            if lev(&t, start) * 100 > t.len() * 12 {
                continue;
            }
            let best = counts
                .iter()
                .filter(|c| c.of == o.count && c.x > left && c.cy > cy - 1.2 * h && c.cy < cy + 3.5 * h)
                .min_by(|a, b| (a.cy - cy).abs().total_cmp(&(b.cy - cy).abs()));
            if let Some(c) = best {
                if !out.iter().any(|(id, _)| *id == o.id) {
                    out.push((o.id.clone(), c.n));
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pricecheck::Word;

    fn line(words: &[(&str, i32)], y: i32) -> Line {
        Line {
            text: words.iter().map(|w| w.0).collect::<Vec<_>>().join(" "),
            words: words.iter().map(|(t, x)| Word { text: t.to_string(), x: *x, y, w: 9 * t.len() as i32, h: 14 }).collect(),
        }
    }

    fn objectives() -> Vec<Objective> {
        vec![
            Objective::new("scavs", "Eliminate Scavs on Customs", 15),
            Objective::new("pmcs", "Eliminate PMC operatives with an MP5SD on Woods, Ground Zero, Interchange, or Customs", 5),
            Objective::new("other", "Eliminate Scavs on Customs", 10),
            Objective::new("salewa", "Find the item in raid: Salewa first aid kit", 3),
        ]
    }

    #[test]
    fn a_count_beside_an_objective_is_read_for_it_and_its_total_picks_the_quest() {
        let lines = vec![
            line(&[("Eliminate", 1300), ("Scavs", 1390), ("on", 1450), ("Customs", 1480)], 600),
            line(&[("14/15", 2200)], 602),
            // wrapped over two lines, its count split into words and the 0 read as O
            line(&[("Eliminate", 1300), ("PMC", 1390), ("operatives", 1430), ("with", 1530), ("an", 1570), ("MP5SD", 1600), ("on", 1660)], 660),
            line(&[("Woods,", 1300), ("Ground", 1360), ("Zero", 1420)], 680),
            line(&[("2", 2200), ("/", 2212), ("5", 2222)], 662),
            line(&[("Find", 1300), ("the", 1345), ("item", 1380), ("in", 1420), ("raid:", 1440), ("Salewa", 1490), ("flrst", 1560), ("aid", 1610), ("kit", 1640)], 720),
            line(&[("O/3", 2200)], 722),
            line(&[("Eliminate", 1300), ("Scavs", 1390), ("on", 1450), ("Customs", 1480)], 800),
            line(&[("1ø,'1Ø", 2200)], 802),
        ];
        let mut got = progress(&lines, &objectives());
        got.sort();
        assert_eq!(got, vec![("other".to_string(), 10), ("pmcs".to_string(), 2), ("salewa".to_string(), 0), ("scavs".to_string(), 14)]);
    }

    #[test]
    fn text_without_a_count_or_a_count_of_another_total_reads_nothing() {
        let lines = vec![line(&[("Eliminate", 1300), ("Scavs", 1390), ("on", 1450), ("Customs", 1480)], 600), line(&[("3/4", 2200)], 602)];
        assert!(progress(&lines, &objectives()).is_empty());
        let far = vec![line(&[("Eliminate", 1300), ("Scavs", 1390), ("on", 1450), ("Customs", 1480)], 600), line(&[("14/15", 2200)], 900)];
        assert!(progress(&far, &objectives()).is_empty(), "a count far below is another objective's");
    }
}
