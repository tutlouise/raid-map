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

    // Everything still to hand in, so it isn't sold: id -> { reasons: [{ what, n, fir, now }] }.
    // "now": a running quest or the next level of a hideout station; the rest of the quests not
    // finished or failed, and the levels after, are for later. A list any of which will do
    // counts its first item only. Money is left out.
    function keepList(overview, states, st, money) {
        const out = new Map();
        const ticks = (st && st.objs) || {};
        const add = (id, what, n, fir, now) => {
            if (!id || (money && money[id])) return;
            const e = out.get(id) || { id, reasons: [] };
            const r = e.reasons.find((x) => x.what === what);
            if (r) {
                r.n = Math.max(r.n, n);
                r.fir = r.fir || fir;
            } else e.reasons.push({ what, n, fir: !!fir, now });
            out.set(id, e);
        };
        for (const t of overview.tasks || []) {
            const s = states[t.id];
            if (s === "done" || s === "failed") continue;
            for (const o of t.objectives) {
                if (s === "active" && ticks[o.id]) continue;
                if (!HAND_IN.has(o.type) || !(o.items || []).length || o.optional) continue;
                add(o.items[0], t.name, o.count || 1, o.fir, s === "active");
            }
        }
        const built = (st && st.hideout) || {};
        for (const h of overview.hideout || []) {
            const have = built[h.id] || 0;
            for (const l of h.levels || []) {
                if (l.level <= have) continue;
                for (const [id, n, fir] of l.items || []) add(id, `${h.name} ${l.level}`, n, fir, l.level === have + 1);
            }
        }
        for (const e of out.values()) e.reasons.sort((a, b) => b.now - a.now);
        return out;
    }

    // One quest's items, for its card: what to hand in (count, found in raid, any of a list), what
    // only has to be found, what to bring into the raid (to plant, mark or use) and its keys
    // (the quest's and the doors its objectives sit behind). Ticked objectives drop out.
    function questItems(t, ticks) {
        const handIn = new Map();
        const bring = new Map();
        const doors = new Set();
        for (const o of openObjectives(t, ticks || {})) {
            const list = o.items || [];
            if (HAND_IN.has(o.type) && list.length) {
                const e = handIn.get(list[0]) || { id: list[0], n: 0, fir: false, more: 0, optional: true, give: false };
                e.give = e.give || o.type === "giveItem";
                e.n = Math.max(e.n, o.count || 1);
                e.fir = e.fir || !!o.fir;
                e.more = Math.max(e.more, list.length - 1);
                e.optional = e.optional && !!o.optional;
                handIn.set(list[0], e);
            } else if (BRING.has(o.type)) {
                const id = o.markerItem || list[0];
                if (!id) continue;
                const e = bring.get(id) || { id, n: 0, more: o.markerItem ? 0 : Math.max(0, list.length - 1) };
                e.n += o.type === "plantItem" ? o.count || 1 : 1;
                bring.set(id, e);
            }
            for (const k of (o.cond && o.cond.keys) || []) doors.add(k);
        }
        const keys = [...new Set([...(t.keys || []).flatMap((k) => k.keys || []), ...doors])].filter((id) => !bring.has(id));
        const got = [...handIn.values()];
        // a key the quest has you find shows once, as a key
        return { handIn: got.filter((e) => e.give), find: got.filter((e) => !e.give && !keys.includes(e.id)), bring: [...bring.values()], keys };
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

    const Logic = { inferProfile, visited, factionOk, levelOk, unlocked, available, openObjectives, needed, keepList, questItems, nextTarget, route, logTime, raidClock, fixCurrent, clock, leadsTo };
    if (typeof module !== "undefined" && module.exports) module.exports = Logic;
    else root.Logic = Logic;
})(typeof window !== "undefined" ? window : globalThis);
