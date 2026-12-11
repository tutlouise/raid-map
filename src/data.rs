//! Game data from tarkov.dev's public JSON (json.tarkov.dev): maps with extracts, keys, loot and
//! spawns; quests with their zones and quest-item spots; names in English. Cached on disk, so the
//! map works offline once it has loaded.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

use serde_json::{json, Map, Value};

const API: &str = "https://json.tarkov.dev";
const FRESH: Duration = Duration::from_secs(6 * 3600);
const BASE: [&str; 5] = ["maps", "tasks", "traders", "hideout", "items"];
const TRANSLATED: [&str; 5] = ["maps", "tasks", "traders", "hideout", "items"];
/// Languages tarkov.dev translates into.
pub const LANGS: [&str; 16] = ["en", "de", "es", "fr", "it", "ja", "ko", "pl", "pt", "ru", "zh", "cs", "hu", "ro", "sk", "tr"];
/// tarkov.dev's map definitions (projection, floors, image paths), bundled and refreshed.
const MAP_DEFS_URL: &str = "https://raw.githubusercontent.com/the-hideout/tarkov-dev/main/src/data/maps.json";
const MAP_DEFS_BUNDLED: &str = include_str!("../data/maps.json");

pub fn fetch(url: &str) -> Result<Vec<u8>, String> {
    let mut resp = ureq::get(url).header("Accept", "application/json, image/svg+xml, */*").call().map_err(|e| e.to_string())?;
    resp.body_mut().with_config().limit(96 * 1024 * 1024).read_to_vec().map_err(|e| e.to_string())
}

fn is_fresh(path: &Path) -> bool {
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| SystemTime::now().duration_since(t).ok())
        .is_some_and(|age| age < FRESH)
}

/// Cached copy if fresh, else the network (then the stale copy if the network fails).
fn cached(cache: &Path, rel: &str, url: &str, refresh: bool) -> Result<Vec<u8>, String> {
    let path = cache.join(rel);
    if !refresh && is_fresh(&path) {
        if let Ok(b) = std::fs::read(&path) {
            return Ok(b);
        }
    }
    match fetch(url) {
        Ok(bytes) => {
            if let Some(dir) = path.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            let tmp = path.with_extension("part");
            if std::fs::write(&tmp, &bytes).is_ok() {
                let _ = std::fs::rename(&tmp, &path);
            }
            Ok(bytes)
        }
        Err(e) => std::fs::read(&path).map_err(|_| format!("tarkov.dev unreachable ({e}) and nothing cached yet")),
    }
}

pub struct Store {
    pub cache: PathBuf,
    loaded: Mutex<HashMap<String, Arc<Data>>>,
}

impl Store {
    pub fn new(cache: PathBuf) -> Self {
        Store { cache, loaded: Mutex::new(HashMap::new()) }
    }

    pub fn get(&self, mode: &str, lang: &str, refresh: bool) -> Result<Arc<Data>, String> {
        let mode = if mode == "pve" { "pve" } else { "regular" };
        let lang = if LANGS.contains(&lang) { lang } else { "en" };
        let key = format!("{mode}:{lang}");
        if !refresh {
            if let Some(d) = self.loaded.lock().unwrap().get(&key) {
                return Ok(d.clone());
            }
        }
        let mut raw: HashMap<String, Value> = HashMap::new();
        let names = BASE.iter().map(|n| n.to_string()).chain(TRANSLATED.iter().map(|n| format!("{n}_{lang}")));
        for name in names {
            let bytes = cached(&self.cache, &format!("{mode}/{name}.json"), &format!("{API}/{mode}/{name}"), refresh)?;
            let v: Value = serde_json::from_slice(&bytes).map_err(|e| format!("{name}: {e}"))?;
            let generic = match name.rsplit_once('_') {
                Some((base, l)) if l == lang => format!("{base}_tr"),
                _ => name.clone(),
            };
            raw.insert(generic, v);
        }
        let defs = cached(&self.cache, "maps-defs.json", MAP_DEFS_URL, refresh)
            .ok()
            .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
            .unwrap_or_else(|| serde_json::from_str(MAP_DEFS_BUNDLED).expect("bundled maps.json"));
        let data = Arc::new(Data::new(mode, raw, defs));
        self.loaded.lock().unwrap().insert(key, data.clone());
        Ok(data)
    }

    /// A map picture from assets.tarkov.dev, kept on disk after the first load.
    pub fn svg(&self, file: &str) -> Result<Vec<u8>, String> {
        let ok = !file.is_empty() && file.ends_with(".svg") && file.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c));
        if !ok {
            return Err("bad name".into());
        }
        let path = self.cache.join("svg").join(file);
        if let Ok(b) = std::fs::read(&path) {
            return Ok(b);
        }
        let bytes = fetch(&format!("https://assets.tarkov.dev/maps/svg/{file}"))?;
        let _ = std::fs::create_dir_all(path.parent().unwrap());
        let _ = std::fs::write(&path, &bytes);
        Ok(bytes)
    }
}

pub struct Data {
    pub mode: String,
    maps: Map<String, Value>,
    loot_containers: Map<String, Value>,
    stationary: Map<String, Value>,
    mobs: Map<String, Value>,
    tasks: Map<String, Value>,
    quest_items: Map<String, Value>,
    traders: Map<String, Value>,
    hideout: Map<String, Value>,
    items: Map<String, Value>,
    tr: HashMap<String, String>,
    /// tarkov.dev map key (e.g. `streets-of-tarkov`) -> interactive map definition
    defs: HashMap<String, Value>,
    /// API map normalizedName -> its definition key
    def_for: HashMap<String, String>,
    /// quest -> quests that must be finished before it
    pub requires: HashMap<String, Vec<String>>,
}

fn obj(v: &Value) -> Map<String, Value> {
    v.as_object().cloned().unwrap_or_default()
}

/// Keeps the item fields the app shows; the full list holds images, properties and trader
/// offers for ~6000 items and would sit in memory for nothing.
fn slim_items(v: &Value) -> Map<String, Value> {
    const KEEP: [&str; 7] = ["width", "height", "types", "wikiLink", "basePrice", "lastLowPrice", "avg24hPrice"];
    v.as_object()
        .map(|m| {
            m.iter()
                .map(|(id, it)| (id.clone(), Value::Object(KEEP.iter().map(|k| (k.to_string(), it[*k].clone())).collect())))
                .collect()
        })
        .unwrap_or_default()
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn p3(v: &Value) -> Value {
    let f = |k: &str| round2(v[k].as_f64().unwrap_or(0.0));
    json!([f("x"), f("y"), f("z")])
}

fn outline(v: &Value) -> Value {
    Value::Array(
        v.as_array()
            .map(|a| a.iter().map(|p| json!([round2(p["x"].as_f64().unwrap_or(0.0)), round2(p["z"].as_f64().unwrap_or(0.0))])).collect())
            .unwrap_or_default(),
    )
}

fn pretty_switch(raw: &str) -> String {
    let s = raw.trim_start_matches("switch_");
    let words: Vec<&str> = s
        .split(['_', '-'])
        .filter(|w| !w.is_empty() && !w.chars().all(|c| c.is_ascii_digit()) && !["custom", "autoId", "DesignStuff", "trigger"].contains(w))
        .collect();
    let joined = words.join(" ");
    let mut c = joined.chars();
    match c.next() {
        Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
        None => raw.to_string(),
    }
}

impl Data {
    fn new(mode: &str, raw: HashMap<String, Value>, defs_json: Value) -> Self {
        let mut tr = HashMap::new();
        for name in ["maps_tr", "tasks_tr", "items_tr", "traders_tr", "hideout_tr"] {
            if let Some(m) = raw.get(name).and_then(|v| v["data"].as_object()) {
                for (k, v) in m {
                    if let Some(s) = v.as_str() {
                        tr.insert(k.clone(), s.to_string());
                    }
                }
            }
        }
        let maps_data = &raw["maps"]["data"];
        let tasks_data = &raw["tasks"]["data"];
        let tasks = obj(&tasks_data["tasks"]);
        let mut requires = HashMap::new();
        for (id, t) in &tasks {
            let reqs: Vec<String> = t["taskRequirements"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|r| r["status"].as_array().is_some_and(|s| s.iter().any(|x| x == "complete")))
                .filter_map(|r| r["task"].as_str().map(String::from))
                .collect();
            requires.insert(id.clone(), reqs);
        }
        let mut defs = HashMap::new();
        let mut group_def: HashMap<String, String> = HashMap::new();
        for group in defs_json.as_array().into_iter().flatten() {
            let gname = group["normalizedName"].as_str().unwrap_or_default().to_string();
            for m in group["maps"].as_array().into_iter().flatten() {
                if m["projection"] == "interactive" {
                    if let Some(key) = m["key"].as_str() {
                        defs.insert(key.to_string(), m.clone());
                        group_def.entry(gname.clone()).or_insert_with(|| key.to_string());
                    }
                }
            }
        }
        let maps = obj(&maps_data["maps"]);
        let mut def_for = HashMap::new();
        for m in maps.values() {
            let n = m["normalizedName"].as_str().unwrap_or_default();
            let alias = match n {
                "night-factory" => "factory",
                "ground-zero-21" | "ground-zero-tutorial" => "ground-zero",
                "the-lab-dark" => "the-lab",
                other => other,
            };
            if let Some(k) = group_def.get(n).or_else(|| group_def.get(alias)) {
                def_for.insert(n.to_string(), k.clone());
            }
        }
        Data {
            mode: mode.to_string(),
            maps,
            loot_containers: obj(&maps_data["lootContainers"]),
            stationary: obj(&maps_data["stationaryWeapons"]),
            mobs: obj(&maps_data["mobs"]),
            tasks,
            quest_items: obj(&tasks_data["questItems"]),
            traders: obj(&raw["traders"]["data"]),
            hideout: raw.get("hideout").map(|h| obj(&h["data"])).unwrap_or_default(),
            items: raw.get("items").map(|i| slim_items(&i["data"]["items"])).unwrap_or_default(),
            tr,
            defs,
            def_for,
            requires,
        }
    }

    fn t(&self, key: &Value) -> String {
        let k = key.as_str().unwrap_or_default();
        self.tr.get(k).cloned().unwrap_or_else(|| k.to_string())
    }

    /// What an item sells for: the flea's 24 h average, else its last low, else its base value.
    fn price(&self, id: &str) -> Option<i64> {
        let i = self.items.get(id)?;
        let pos = |k: &str| i[k].as_i64().filter(|p| *p > 0);
        pos("avg24hPrice").or_else(|| pos("lastLowPrice")).or_else(|| pos("basePrice"))
    }

    fn item_name(&self, id: &str) -> (String, String) {
        let name = self.tr.get(&format!("{id} Name")).cloned();
        let short = self.tr.get(&format!("{id} ShortName")).cloned();
        match (name, short) {
            (Some(n), Some(s)) => (n, s),
            (Some(n), None) => (n.clone(), n),
            _ => {
                let qi = &self.quest_items.get(id);
                let n = qi.map(|q| self.t(&q["name"])).unwrap_or_else(|| id.to_string());
                let s = qi.map(|q| self.t(&q["shortName"])).unwrap_or_else(|| n.clone());
                (n, s)
            }
        }
    }

    /// Maps, traders, quests, hideout and the names of every item they mention: loaded once.
    pub fn overview(&self) -> Value {
        let mut maps: Vec<Value> = self
            .maps
            .values()
            .map(|m| {
                let n = m["normalizedName"].as_str().unwrap_or_default();
                json!({
                    "id": m["id"], "name": self.t(&m["name"]), "normalizedName": n, "nameId": m["nameId"],
                    "scenePath": m["scenePath"], "key": self.def_for.get(n), "duration": m["raidDuration"], "players": m["players"],
                })
            })
            .collect();
        maps.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
        let traders: Map<String, Value> = self
            .traders
            .iter()
            .map(|(id, t)| (id.clone(), json!({ "name": self.t(&t["name"]), "normalizedName": t["normalizedName"], "image": t["imageLink"] })))
            .collect();
        let mut names: HashSet<String> = HashSet::new();
        let mut note = |v: &Value| {
            if let Some(s) = v.as_str() {
                names.insert(s.to_string());
            }
        };
        let tasks: Vec<Value> = self
            .tasks
            .iter()
            .map(|(id, t)| {
                let objectives: Vec<Value> = arr(&t["objectives"])
                    .map(|o| {
                        let placed = o["zones"].as_array().is_some_and(|z| !z.is_empty())
                            || o["possibleLocations"].as_array().is_some_and(|z| !z.is_empty());
                        let items: Vec<Value> = arr(&o["items"]).chain(arr(&o["useAny"])).cloned().collect();
                        items.iter().for_each(&mut note);
                        note(&o["questItem"]);
                        note(&o["markerItem"]);
                        json!({
                            "id": o["id"], "type": o["type"], "text": self.t(&o["description"]), "optional": o["optional"],
                            "count": o["count"], "maps": o["maps"], "placed": placed, "items": items, "fir": o["foundInRaid"],
                            "questItem": o["questItem"], "markerItem": o["markerItem"],
                        })
                    })
                    .collect();
                let rewards = &t["finishRewards"];
                arr(&rewards["items"]).for_each(|r| note(&r["item"]));
                let keys: Vec<Value> = arr(&t["neededKeys"])
                    .map(|k| {
                        arr(&k["keys"]).for_each(&mut note);
                        json!({ "map": k["map"], "keys": k["keys"] })
                    })
                    .collect();
                json!({
                    "id": id, "name": self.t(&t["name"]), "trader": t["trader"], "minLevel": t["minPlayerLevel"],
                    "kappa": t["kappaRequired"], "lightkeeper": t["lightkeeperRequired"], "wiki": t["wikiLink"],
                    "map": t["map"], "requires": self.requires.get(id), "taskRequirements": t["taskRequirements"],
                    "traderRequirements": t["traderRequirements"], "faction": t["factionName"], "xp": t["experience"],
                    "restartable": t["restartable"], "image": t["taskImageLink"], "objectives": objectives, "keys": keys,
                    "rewards": {
                        "items": arr(&rewards["items"]).map(|r| json!([r["item"], r["count"]])).collect::<Vec<_>>(),
                        "standing": arr(&rewards["traderStanding"]).map(|r| json!([r["trader"], r["standing"]])).collect::<Vec<_>>(),
                        "skills": arr(&rewards["skillLevelReward"]).map(|r| json!([self.t(&r["name"]), r["level"]])).collect::<Vec<_>>(),
                        "unlocks": arr(&rewards["offerUnlock"]).map(|r| { note(&r["item"]); json!([r["item"], r["trader"], r["level"]]) }).collect::<Vec<_>>(),
                    },
                })
            })
            .collect();
        let hideout: Vec<Value> = self
            .hideout
            .values()
            .map(|st| {
                let levels: Vec<Value> = arr(&st["levels"])
                    .map(|l| {
                        let items: Vec<Value> = arr(&l["itemRequirements"])
                            .map(|r| {
                                note(&r["item"]);
                                json!([r["item"], r["count"], r["attributes"]["foundInRaid"].as_bool().unwrap_or(false)])
                            })
                            .collect();
                        json!({
                            "level": l["level"], "time": l["constructionTime"], "items": items,
                            "stations": arr(&l["stationLevelRequirements"]).map(|r| json!([r["station"], r["level"]])).collect::<Vec<_>>(),
                            "traders": arr(&l["traderRequirements"]).map(|r| json!([r["trader"], r["value"].as_i64().or(r["level"].as_i64())])).collect::<Vec<_>>(),
                            "skills": arr(&l["skillRequirements"]).map(|r| json!([self.t(&r["name"]), r["level"]])).collect::<Vec<_>>(),
                        })
                    })
                    .collect();
                json!({ "id": st["id"], "name": self.t(&st["name"]), "normalizedName": st["normalizedName"], "levels": levels })
            })
            .collect();
        let items: Map<String, Value> = names
            .into_iter()
            .map(|id| {
                let (n, s) = self.item_name(&id);
                (id.clone(), json!([n, s, self.price(&id)]))
            })
            .collect();
        json!({ "mode": self.mode, "maps": maps, "traders": traders, "tasks": tasks, "hideout": hideout, "items": items, "defs": self.defs })
    }

    /// Items whose name contains `q`, best first.
    pub fn search(&self, q: &str) -> Value {
        let q = q.trim().to_lowercase();
        if q.len() < 2 {
            return json!([]);
        }
        let mut hits: Vec<(usize, Value)> = self
            .items
            .keys()
            .filter_map(|id| {
                let (n, s) = self.item_name(id);
                let (nl, sl) = (n.to_lowercase(), s.to_lowercase());
                let rank = if sl == q || nl == q {
                    0
                } else if sl.starts_with(&q) || nl.starts_with(&q) {
                    1
                } else if nl.contains(&q) || sl.contains(&q) {
                    2
                } else {
                    return None;
                };
                Some((rank * 1000 + n.len(), json!({ "id": id, "name": n, "short": s })))
            })
            .collect();
        hits.sort_by_key(|(r, _)| *r);
        Value::Array(hits.into_iter().take(40).map(|(_, v)| v).collect())
    }

    /// One item: price, what needs it (quests, hideout), what it opens and where it lies loose.
    pub fn item(&self, id: &str) -> Value {
        let (name, short) = self.item_name(id);
        let it = self.items.get(id);
        let mut quests = Vec::new();
        let mut rewards = Vec::new();
        for (tid, t) in &self.tasks {
            let mut best: Option<Value> = None;
            for o in arr(&t["objectives"]) {
                let list: Vec<&Value> = arr(&o["items"]).chain(arr(&o["useAny"])).collect();
                let uses = list.iter().any(|x| *x == id) || o["questItem"] == id || o["markerItem"] == id;
                if !uses {
                    continue;
                }
                let kind = o["type"].as_str().unwrap_or_default();
                // a hand-in of this one item; anything else (any of a list, sell, build) is a use
                let specific = list.len() <= 1 && matches!(kind, "giveItem" | "findItem" | "plantItem" | "mark");
                let count = o["count"].as_i64().unwrap_or(1);
                let entry = json!({ "task": tid, "type": kind, "count": count, "fir": o["foundInRaid"], "any": !specific });
                let better = match &best {
                    None => true,
                    Some(b) => (b["any"].as_bool() == Some(true) && specific) || count > b["count"].as_i64().unwrap_or(0),
                };
                if better {
                    best = Some(entry);
                }
            }
            if let Some(b) = best {
                quests.push(b);
            }
            if arr(&t["neededKeys"]).any(|k| arr(&k["keys"]).any(|x| x == id)) {
                quests.push(json!({ "task": tid, "type": "key" }));
            }
            if arr(&t["finishRewards"]["items"]).any(|r| r["item"] == id) {
                rewards.push(json!(tid));
            }
        }
        let mut hideout = Vec::new();
        for st in self.hideout.values() {
            for l in arr(&st["levels"]) {
                for r in arr(&l["itemRequirements"]).filter(|r| r["item"] == id) {
                    hideout.push(json!({ "station": st["id"], "name": self.t(&st["name"]), "level": l["level"], "count": r["count"],
                                         "fir": r["attributes"]["foundInRaid"] }));
                }
            }
        }
        let mut opens = Vec::new();
        let mut loose = Vec::new();
        for m in self.maps.values() {
            let mname = self.t(&m["name"]);
            for l in arr(&m["locks"]).filter(|l| l["key"] == id) {
                opens.push(json!({ "map": m["id"], "mapName": mname, "p": p3(&l["position"]), "type": l["lockType"] }));
            }
            let n = arr(&m["lootLoose"]).filter(|l| arr(&l["items"]).any(|x| x == id)).count();
            if n > 0 {
                loose.push(json!({ "map": m["id"], "mapName": mname, "spots": n }));
            }
        }
        json!({
            "id": id, "name": name, "short": short,
            "avg": it.and_then(|i| i["avg24hPrice"].as_i64()), "low": it.and_then(|i| i["lastLowPrice"].as_i64()),
            "base": it.and_then(|i| i["basePrice"].as_i64()), "wiki": it.map(|i| i["wikiLink"].clone()),
            "size": it.map(|i| json!([i["width"], i["height"]])), "types": it.map(|i| i["types"].clone()),
            "quests": quests, "rewards": rewards, "hideout": hideout, "opens": opens, "loose": loose,
        })
    }

    /// Everything placed on one map.
    pub fn map(&self, map_id: &str) -> Option<Value> {
        let m = self.maps.get(map_id)?;
        let mut items: HashSet<String> = HashSet::new();

        let extracts: Vec<Value> = arr(&m["extracts"])
            .map(|e| {
                let switches: Vec<String> = arr(&e["switches"])
                    .filter_map(|s| s.as_str())
                    .filter_map(|sid| arr(&m["switches"]).find(|w| w["id"] == sid))
                    .map(|w| pretty_or(self, &w["name"]))
                    .collect();
                json!({ "name": self.t(&e["name"]), "faction": e["faction"], "p": p3(&e["position"]), "outline": outline(&e["outline"]),
                        "top": e["top"], "bottom": e["bottom"], "switches": switches,
                        "item": e["transferItem"]["item"], "count": e["transferItem"]["count"] })
            })
            .collect();
        let transits: Vec<Value> = arr(&m["transits"])
            .map(|t| {
                let to = self.maps.get(t["map"].as_str().unwrap_or_default()).map(|x| self.t(&x["name"]));
                json!({ "name": self.t(&t["description"]), "to": to, "p": p3(&t["position"]), "outline": outline(&t["outline"]) })
            })
            .collect();
        let locks: Vec<Value> = arr(&m["locks"])
            .map(|l| {
                if let Some(k) = l["key"].as_str() {
                    items.insert(k.to_string());
                }
                json!({ "p": p3(&l["position"]), "key": l["key"], "type": l["lockType"], "power": l["needsPower"] })
            })
            .collect();
        let containers: Vec<Value> = arr(&m["lootContainers"])
            .map(|c| {
                let id = c["lootContainer"].as_str().unwrap_or_default();
                let name = self.loot_containers.get(id).map(|x| self.t(&x["name"])).unwrap_or_else(|| id.to_string());
                json!({ "p": p3(&c["position"]), "name": name })
            })
            .collect();
        let loose: Vec<Value> = arr(&m["lootLoose"])
            .map(|l| {
                let ids: Vec<Value> = arr(&l["items"]).cloned().collect();
                for i in &ids {
                    if let Some(s) = i.as_str() {
                        items.insert(s.to_string());
                    }
                }
                json!({ "p": p3(&l["position"]), "items": ids })
            })
            .collect();
        let switches: Vec<Value> = arr(&m["switches"])
            .map(|s| json!({ "p": p3(&s["position"]), "name": pretty_or(self, &s["name"]), "type": s["switchType"] }))
            .collect();
        let hazards: Vec<Value> = arr(&m["hazards"])
            .map(|h| json!({ "p": p3(&h["position"]), "name": self.t(&h["name"]), "type": h["hazardType"], "outline": outline(&h["outline"]) }))
            .collect();
        let weapons: Vec<Value> = arr(&m["stationaryWeapons"])
            .map(|w| {
                let id = w["stationaryWeapon"].as_str().unwrap_or_default();
                let name = self.stationary.get(id).map(|x| self.t(&x["name"])).unwrap_or_default();
                json!({ "p": p3(&w["position"]), "name": name })
            })
            .collect();
        let spawns: Vec<Value> = arr(&m["spawns"])
            .filter(|s| arr(&s["categories"]).any(|c| c == "player" || c == "boss"))
            .map(|s| json!({ "p": p3(&s["position"]), "sides": s["sides"], "cats": s["categories"] }))
            .collect();
        let bosses: Vec<Value> = arr(&m["bosses"])
            .map(|b| {
                let mob = b["mob"].as_str().unwrap_or_default();
                let name = self.mobs.get(mob).map(|x| self.t(&x["name"])).unwrap_or_else(|| mob.to_string());
                let spots: Vec<Value> = arr(&b["spawnLocations"])
                    .map(|s| json!({ "name": self.t(&s["name"]), "chance": s["chance"], "ps": arr(&s["positions"]).map(p3).collect::<Vec<_>>() }))
                    .collect();
                json!({ "name": name, "chance": b["spawnChance"], "spots": spots })
            })
            .collect();

        let mut quests = Vec::new();
        let mut seen = HashSet::new();
        for (tid, t) in &self.tasks {
            for o in arr(&t["objectives"]) {
                let oid = o["id"].as_str().unwrap_or_default();
                let kind = o["type"].as_str().unwrap_or_default();
                for z in arr(&o["zones"]).filter(|z| z["map"] == map_id) {
                    let p = p3(&z["position"]);
                    if !seen.insert(format!("{oid}{p}")) {
                        continue;
                    }
                    quests.push(json!({ "task": tid, "obj": oid, "kind": kind, "p": p, "outline": outline(&z["outline"]),
                                        "top": z["top"], "bottom": z["bottom"] }));
                }
                let qi = o["questItem"].as_str();
                if let Some(q) = qi {
                    items.insert(q.to_string());
                }
                for loc in arr(&o["possibleLocations"]).filter(|l| l["map"] == map_id) {
                    for pos in arr(&loc["positions"]) {
                        let p = p3(pos);
                        if !seen.insert(format!("{oid}{p}")) {
                            continue;
                        }
                        quests.push(json!({ "task": tid, "obj": oid, "kind": "questItem", "p": p, "item": qi }));
                    }
                }
                for i in arr(&o["items"]).chain(arr(&o["useAny"])) {
                    if let Some(s) = i.as_str() {
                        items.insert(s.to_string());
                    }
                }
            }
        }

        let names: Map<String, Value> = items
            .into_iter()
            .map(|id| {
                let (n, s) = self.item_name(&id);
                (id.clone(), json!([n, s, self.price(&id)]))
            })
            .collect();
        Some(json!({
            "id": map_id, "name": self.t(&m["name"]), "key": self.def_for.get(m["normalizedName"].as_str().unwrap_or_default()),
            "extracts": extracts, "transits": transits, "locks": locks, "containers": containers, "loose": loose,
            "switches": switches, "hazards": hazards, "weapons": weapons, "spawns": spawns, "bosses": bosses,
            "quests": quests, "items": names,
        }))
    }
}

fn arr(v: &Value) -> impl Iterator<Item = &Value> {
    v.as_array().into_iter().flatten()
}

fn pretty_or(d: &Data, key: &Value) -> String {
    let k = key.as_str().unwrap_or_default();
    match d.tr.get(k) {
        Some(s) if s != k => s.clone(),
        _ => pretty_switch(k),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Data {
        let maps = json!({ "data": {
            "maps": { "m1": {
                "id": "m1", "name": "m1 Name", "normalizedName": "night-factory", "nameId": "factory4_night", "scenePath": "maps/factory_night_preset.bundle",
                "extracts": [{ "name": "x1", "faction": "pmc", "position": {"x": 1.234, "y": 2.0, "z": 3.0}, "outline": [], "switches": ["s1"] }],
                "switches": [{ "id": "s1", "name": "switch_custom_DesignStuff_00034_power_lever", "position": {"x":0,"y":0,"z":0} }],
                "locks": [{ "key": "k1", "lockType": "door", "needsPower": false, "position": {"x":5,"y":0,"z":6} }],
                "lootContainers": [{ "lootContainer": "c1", "position": {"x":1,"y":1,"z":1} }],
                "lootLoose": [{ "items": ["i1"], "position": {"x":2,"y":2,"z":2} }],
                "spawns": [{ "position": {"x":0,"y":0,"z":0}, "sides": ["pmc"], "categories": ["player"] }, { "position": {"x":0,"y":0,"z":0}, "categories": ["bot"] }],
                "transits": [], "hazards": [], "stationaryWeapons": [], "bosses": []
            }},
            "lootContainers": { "c1": { "name": "c1 Name" } }, "stationaryWeapons": {}, "mobs": {}
        }});
        let tasks = json!({ "data": {
            "tasks": {
                "t1": { "name": "t1 name", "trader": "tr1", "taskRequirements": [], "objectives": [
                    { "id": "o1", "type": "visit", "description": "o1", "zones": [
                        { "map": "m1", "position": {"x":10,"y":0,"z":20}, "outline": [] },
                        { "map": "m1", "position": {"x":10,"y":0,"z":20}, "outline": [] },
                        { "map": "other", "position": {"x":0,"y":0,"z":0} } ] },
                    { "id": "o2", "type": "findQuestItem", "description": "o2", "questItem": "q1",
                      "possibleLocations": [{ "map": "m1", "positions": [{"x":1,"y":1,"z":1}, {"x":2,"y":2,"z":2}] }] } ] },
                "t2": { "name": "t2 name", "trader": "tr1", "taskRequirements": [{ "task": "t1", "status": ["complete"] }, { "task": "t0", "status": ["active"] }], "objectives": [] }
            },
            "questItems": { "q1": { "name": "q1 Name", "shortName": "q1 ShortName" } }
        }});
        let en = |pairs: &[(&str, &str)]| json!({ "data": pairs.iter().map(|(k, v)| (k.to_string(), json!(v))).collect::<Map<_, _>>() });
        let mut raw: HashMap<String, Value> = HashMap::new();
        raw.insert("maps".into(), maps);
        raw.insert("maps_tr".into(), en(&[("m1 Name", "Night Factory"), ("x1", "Gate 3"), ("c1 Name", "Jacket")]));
        raw.insert("tasks".into(), tasks);
        raw.insert("tasks_tr".into(), en(&[("t1 name", "Debut"), ("o1", "Find the place"), ("q1 Name", "Blue folder"), ("q1 ShortName", "Folder")]));
        raw.insert("items_tr".into(), en(&[("k1 Name", "Factory exit key"), ("k1 ShortName", "Exit"), ("i1 Name", "Bolts")]));
        raw.insert("traders".into(), json!({ "data": {} }));
        raw.insert("traders_tr".into(), json!({ "data": {} }));
        Data::new("regular", raw, serde_json::from_str(MAP_DEFS_BUNDLED).unwrap())
    }

    #[test]
    fn night_factory_uses_the_factory_map_picture() {
        let o = sample().overview();
        assert_eq!(o["maps"][0]["key"], "factory");
        assert_eq!(o["maps"][0]["name"], "Night Factory");
    }

    #[test]
    fn only_complete_requirements_count() {
        assert_eq!(sample().requires["t2"], vec!["t1".to_string()]);
    }

    #[test]
    fn map_places_quest_zones_once_and_quest_item_spots() {
        let m = sample().map("m1").unwrap();
        let quests = m["quests"].as_array().unwrap();
        assert_eq!(quests.iter().filter(|q| q["kind"] == "visit").count(), 1);
        assert_eq!(quests.iter().filter(|q| q["kind"] == "questItem").count(), 2);
        assert_eq!(m["items"]["q1"], json!(["Blue folder", "Folder", null]));
    }

    #[test]
    fn map_names_keys_loot_and_extract_switches() {
        let m = sample().map("m1").unwrap();
        assert_eq!(m["extracts"][0]["name"], "Gate 3");
        assert_eq!(m["extracts"][0]["p"], json!([1.23, 2.0, 3.0]));
        assert_eq!(m["extracts"][0]["switches"][0], "Power lever");
        assert_eq!(m["items"]["k1"], json!(["Factory exit key", "Exit", null]));
        assert_eq!(m["items"]["i1"], json!(["Bolts", "Bolts", null]));
        assert_eq!(m["containers"][0]["name"], "Jacket");
        assert_eq!(m["spawns"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn svg_names_are_checked_before_any_request() {
        let s = Store::new(std::env::temp_dir());
        assert!(s.svg("../secret.svg").is_err());
        assert!(s.svg("Customs.png").is_err());
    }
}
