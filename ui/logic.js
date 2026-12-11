// What the panels compute from the game data and your progress, kept apart from the page so it
// can be tested: quest filters, the "still needed" list, the next target, the raid clock.
(function (root) {
    "use strict";

    // prefs: { level, faction }; states: id -> "active" | "done" | "failed"
    function factionOk(t, prefs) {
        const f = t.faction || "Any";
        return f === "Any" || !prefs.faction || prefs.faction === "Any" || f === prefs.faction;
    }

    function levelOk(t, prefs) {
        return !prefs.level || !t.minLevel || t.minLevel <= prefs.level;
    }

    // Every quest it needs is done (or the game says it is active already).
    function unlocked(t, states) {
        const st = states[t.id];
        if (st) return st === "active";
        return (t.requires || []).every((r) => states[r] === "done");
    }

    function available(t, states, prefs) {
        const st = states[t.id];
        if (st === "active") return true;
        return !st && unlocked(t, states) && levelOk(t, prefs) && factionOk(t, prefs);
    }

    // Objectives of a quest still to do: not optional-skipped, not ticked.
    function openObjectives(t, ticks) {
        return t.objectives.filter((o) => !(ticks && ticks[o.id]));
    }

    const BRING = new Set(["plantItem", "mark", "useItem"]);
    const HAND_IN = new Set(["giveItem", "findItem"]);

    // The consolidated list: { bring, handIn, hideout } each [{ id, need, fir, from: [label] }].
    // Hand-in counts the larger of find and give per quest (both name the same items).
    function needed(overview, states, st) {
        const ticks = st.objs || {};
        const add = (box, id, n, fir, from) => {
            if (!id) return;
            const e = box.get(id) || { id, need: 0, fir: false, from: [] };
            e.need += n;
            e.fir = e.fir || !!fir;
            if (!e.from.includes(from)) e.from.push(from);
            box.set(id, e);
        };
        const bring = new Map();
        const handIn = new Map();
        const hideout = new Map();
        for (const t of overview.tasks) {
            if (states[t.id] !== "active") continue;
            const per = new Map();
            for (const o of openObjectives(t, ticks)) {
                if (o.optional) continue;
                if (HAND_IN.has(o.type) && o.items && o.items.length) {
                    const id = o.items[0];
                    const prev = per.get(id) || { n: 0, fir: false, any: 0 };
                    per.set(id, { n: Math.max(prev.n, o.count || 1), fir: prev.fir || !!o.fir, any: Math.max(prev.any, o.items.length > 1 ? o.items.length : 0) });
                } else if (BRING.has(o.type)) {
                    const id = o.markerItem || (o.items && o.items[0]);
                    add(bring, id, o.type === "plantItem" ? o.count || 1 : 1, false, t.name);
                }
            }
            for (const [id, v] of per) {
                add(handIn, id, v.n, v.fir, t.name);
                if (v.any) handIn.get(id).any = v.any; // the first of a list any of which will do
            }
            for (const k of t.keys || []) for (const id of k.keys || []) if (!bring.has(id)) add(bring, id, 1, false, t.name);
        }
        const built = st.hideout || {};
        for (const s of overview.hideout || []) {
            const next = s.levels.find((l) => l.level === (built[s.id] || 0) + 1);
            if (!next) continue;
            for (const [id, n, fir] of next.items) add(hideout, id, n, fir, `${s.name} ${next.level}`);
        }
        const list = (m) => [...m.values()].sort((a, b) => b.need - a.need);
        return { bring: list(bring), handIn: list(handIn), hideout: list(hideout) };
    }

    // marks: [{ task, obj, p }]; current: { task, obj } or null. Picks the nearest open mark, or the
    // next one after the current target when cycling.
    function nextTarget(marks, from, current) {
        if (!marks.length) return null;
        const d = (m) => (from ? Math.hypot(m.p[0] - from[0], m.p[2] - from[2]) : 0);
        // one entry per objective: its nearest mark
        const best = new Map();
        for (const m of marks) {
            const k = `${m.task}|${m.obj}`;
            if (!best.has(k) || d(m) < d(best.get(k))) best.set(k, m);
        }
        const order = [...best.values()].sort((a, b) => d(a) - d(b));
        if (!current) return order[0];
        const i = order.findIndex((m) => m.task === current.task && m.obj === current.obj);
        return order[(i + 1) % order.length];
    }

    // The order to do a map's open objectives in: from where you stand, always the nearest next
    // (each objective once, at whichever of its marks is closest then). Returns the stops with the
    // leg to each and the total walk.
    function route(marks, from) {
        const left = new Map();
        for (const m of marks) {
            const k = `${m.task}|${m.obj}`;
            if (!left.has(k)) left.set(k, []);
            left.get(k).push(m);
        }
        const flat = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);
        let at = from;
        const stops = [];
        let total = 0;
        while (left.size) {
            let best = null;
            for (const [k, ms] of left) {
                for (const m of ms) {
                    const d = at ? flat(at, m.p) : 0;
                    if (!best || d < best.d) best = { k, m, d };
                }
                if (!at) break;
            }
            left.delete(best.k);
            stops.push(Object.assign({}, best.m, { leg: at ? best.d : null }));
            total += best.d;
            at = best.m.p;
        }
        return { stops, total };
    }

    // Price check: which item the text read around the pointer names. A full item name (the game
    // shows one beside the pointer) beats a short name (each cell shows one at its top); among
    // equals the one nearest the pointer wins. items: { id: [name, short, ...] }.
    const norm = (s) => (s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
    function lev(a, b) {
        if (a === b) return 0;
        let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
        for (let i = 1; i <= a.length; i++) {
            const cur = [i];
            for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
            prev = cur;
        }
        return prev[b.length];
    }
    let index = null;
    function itemIndex(items) {
        if (index && index.items === items) return index;
        const names = new Map();
        const shorts = new Map();
        for (const [id, v] of Object.entries(items)) {
            const n = norm(v[0]);
            if (n && !names.has(n)) names.set(n, id);
            const s = norm(v[1]);
            if (s) shorts.set(s, (shorts.get(s) || []).concat(id));
        }
        index = { items, names, shorts, nameList: [...names.keys()] };
        return index;
    }
    function findItem(lines, items) {
        const ix = itemIndex(items);
        let best = null;
        const offer = (id, score, box) => {
            const d = Math.hypot(box.x + box.w / 2, box.y + box.h / 2);
            if (!best || score > best.score || (score === best.score && d < best.d)) best = { id, score, d };
        };
        for (const line of lines) {
            const ws = line.words || [];
            if (!ws.length) continue;
            // every run of consecutive words: a name can share a line with other text
            for (let i = 0; i < ws.length; i++) {
                let text = "";
                for (let j = i; j < Math.min(ws.length, i + 8); j++) {
                    text += ws[j].text;
                    const n = norm(text);
                    const box = { x: ws[i].x, y: Math.min(ws[i].y, ws[j].y), w: ws[j].x + ws[j].w - ws[i].x, h: Math.max(ws[i].h, ws[j].h) };
                    if (n.length >= 4 && ix.names.has(n)) offer(ix.names.get(n), 3 + n.length / 100, box);
                    else if (n.length >= 10) {
                        for (const name of ix.nameList) {
                            if (Math.abs(name.length - n.length) > 2) continue;
                            const r = 1 - lev(n, name) / Math.max(n.length, name.length);
                            if (r >= 0.88) offer(ix.names.get(name), 2 + r, box);
                        }
                    }
                    const sh = ix.shorts.get(n);
                    if (n.length >= 2 && sh && sh.length === 1) offer(sh[0], 1 + n.length / 100, box);
                }
            }
        }
        return best ? best.id : null;
    }

    // Log times are the PC's local time: "2026-12-10 19:07:09.862".
    const logTime = (s) => (s ? new Date(s.replace(" ", "T")).getTime() : NaN);

    // { left, elapsed } in seconds, or null when no raid is running.
    function raidClock(raid, durationMin, now) {
        if (!raid || raid.state !== "raid" || !raid.started) return null;
        const elapsed = Math.max(0, Math.floor((now - logTime(raid.started)) / 1000));
        if (!Number.isFinite(elapsed)) return null;
        return { elapsed, left: durationMin ? durationMin * 60 - elapsed : null };
    }

    // Whether a position still says where you are: in a raid, one taken since it loaded; out of
    // one, none taken before the raid ended. With no raid known (no game logs), one under 45 min
    // old. A spot from the last raid measured distances for the next one (14 h old, 2026-12-11).
    function fixCurrent(fix, raid, now) {
        if (!fix) return false;
        const st = raid && raid.state;
        if (st === "raid" || st === "loading") {
            const begin = logTime(raid.loaded || raid.started);
            return !Number.isFinite(begin) || fix.at >= begin - 60000;
        }
        const ended = logTime(raid && raid.ended);
        if (Number.isFinite(ended)) return fix.at > ended;
        return now - fix.at < 45 * 60000;
    }

    function clock(sec) {
        const neg = sec < 0;
        sec = Math.abs(sec);
        const m = Math.floor(sec / 60);
        const s = String(sec % 60).padStart(2, "0");
        return `${neg ? "+" : ""}${m}:${s}`;
    }

    // Quests that need this one done first.
    function leadsTo(tasks, id) {
        return tasks.filter((t) => (t.requires || []).includes(id));
    }

    // What your quests say about you: a faction-only quest you have started or finished gives
    // your faction; the highest level any of them needed is a floor for your level.
    function inferProfile(tasks, states) {
        let faction = null;
        let level = 0;
        for (const t of tasks) {
            const st = states[t.id];
            if (st !== "active" && st !== "done") continue;
            if (t.faction === "USEC" || t.faction === "BEAR") faction = t.faction;
            if (t.minLevel > level) level = t.minLevel;
        }
        return { faction, level: level || null };
    }

    // A screenshot or logged position inside a visit zone (with some room for height) is a visit.
    function visited(zone, p, inPoly) {
        const [x, y, z] = p;
        const lo = (zone.bottom ?? zone.p[1]) - 3;
        const hi = (zone.top ?? zone.p[1]) + 3;
        if (y < lo || y > hi) return false;
        if (zone.outline && zone.outline.length >= 3) return inPoly(zone.outline, x, z);
        return Math.hypot(zone.p[0] - x, zone.p[2] - z) <= 6;
    }

    const Logic = { inferProfile, visited, factionOk, levelOk, unlocked, available, openObjectives, needed, nextTarget, route, findItem, logTime, raidClock, fixCurrent, clock, leadsTo };
    if (typeof module !== "undefined" && module.exports) module.exports = Logic;
    else root.Logic = Logic;
})(typeof window !== "undefined" ? window : globalThis);
