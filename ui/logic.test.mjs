import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Logic = require("./logic.js");
const Geo = require("./geo.js");

const task = (id, extra = {}) => ({ id, name: id, objectives: [], requires: [], keys: [], ...extra });

test("available needs prerequisites done, the level and the faction", () => {
    const t = task("b", { requires: ["a"], minLevel: 10, faction: "BEAR" });
    assert.equal(Logic.available(t, {}, {}), false);
    assert.equal(Logic.available(t, { a: "done" }, { level: 12 }), true);
    assert.equal(Logic.available(t, { a: "done" }, { level: 8 }), false);
    assert.equal(Logic.available(t, { a: "done" }, { faction: "USEC" }), false);
    assert.equal(Logic.available(t, { b: "active" }, { level: 1 }), true);
});

test("needed sums hand-ins per quest once, skips ticked ones and adds the next hideout level", () => {
    const overview = {
        tasks: [
            task("q1", {
                objectives: [
                    { id: "o1", type: "findItem", items: ["salewa"], count: 3, fir: true },
                    { id: "o2", type: "giveItem", items: ["salewa"], count: 3, fir: true },
                    { id: "o3", type: "plantItem", items: ["cam"], count: 2 },
                    { id: "o4", type: "giveItem", items: ["bolts"], count: 5 },
                ],
                keys: [{ map: "m", keys: ["key1"] }],
            }),
            task("q2", { objectives: [{ id: "x", type: "giveItem", items: ["salewa"], count: 1 }] }),
        ],
        hideout: [{ id: "med", name: "Medstation", levels: [{ level: 1, items: [["salewa", 2, false]] }, { level: 2, items: [["ledx", 1, true]] }] }],
    };
    const n = Logic.needed(overview, { q1: "active", q2: "done" }, { objs: { o4: true }, hideout: { med: 1 } });
    assert.deepEqual(n.handIn, [{ id: "salewa", need: 3, fir: true, from: ["q1"] }]);
    assert.deepEqual(n.bring.map((b) => [b.id, b.need]), [["cam", 2], ["key1", 1]]);
    assert.deepEqual(n.hideout, [{ id: "ledx", need: 1, fir: true, from: ["Medstation 2"] }]);
});

test("next target starts at the nearest objective and cycles through the rest", () => {
    const marks = [
        { task: "a", obj: "1", p: [100, 0, 0] },
        { task: "a", obj: "1", p: [10, 0, 0] },
        { task: "b", obj: "2", p: [50, 0, 0] },
    ];
    const first = Logic.nextTarget(marks, [0, 0, 0], null);
    assert.deepEqual([first.task, first.p[0]], ["a", 10]);
    const second = Logic.nextTarget(marks, [0, 0, 0], first);
    assert.equal(second.task, "b");
    assert.equal(Logic.nextTarget(marks, [0, 0, 0], second).task, "a");
});

test("the raid clock counts down from the map's raid length", () => {
    const raid = { state: "raid", started: "2026-12-10 19:07:00.000" };
    const now = new Date("2026-12-10T19:17:30").getTime();
    assert.deepEqual(Logic.raidClock(raid, 40, now), { elapsed: 630, left: 1770 });
    assert.equal(Logic.clock(1770), "29:30");
    assert.equal(Logic.clock(-65), "+1:05");
    assert.equal(Logic.raidClock({ state: "menu" }, 40, now), null);
});

test("faction and a level floor come from the quests you have", () => {
    const tasks = [task("a", { faction: "USEC", minLevel: 12 }), task("b", { minLevel: 20 }), task("c", { faction: "BEAR", minLevel: 30 })];
    assert.deepEqual(Logic.inferProfile(tasks, { a: "done", b: "active" }), { faction: "USEC", level: 20 });
    assert.deepEqual(Logic.inferProfile(tasks, {}), { faction: null, level: null });
});

test("a position inside a visit zone counts as a visit", () => {
    const zone = { p: [5, 0, 5], outline: [[0, 0], [10, 0], [10, 10], [0, 10]], top: 4, bottom: -1 };
    assert.equal(Logic.visited(zone, [5, 1, 5], Geo.inPoly), true);
    assert.equal(Logic.visited(zone, [15, 1, 5], Geo.inPoly), false);
    assert.equal(Logic.visited(zone, [5, 20, 5], Geo.inPoly), false); // a floor above
    assert.equal(Logic.visited({ p: [0, 0, 0] }, [4, 0, 0], Geo.inPoly), true);
});

test("bearing: north is +z, east is +x; relative turns with the player", () => {
    assert.equal(Math.round(Geo.bearing([0, 0, 0], [0, 0, 10])), 0);
    assert.equal(Math.round(Geo.bearing([0, 0, 0], [10, 0, 0])), 90);
    assert.equal(Math.round(Geo.bearing([0, 0, 0], [0, 0, -10])), 180);
    assert.equal(Geo.relative(90, 90), 0);
    assert.equal(Geo.relative(0, 90), 270);
});

test("route walks to the nearest open objective each time, each objective once", () => {
    const m = (task, obj, x) => ({ task, obj, p: [x, 0, 0] });
    const r = Logic.route([m("a", "1", 50), m("a", "2", 10), m("b", "1", 30), m("b", "1", -5)], [0, 0, 0]);
    assert.deepEqual(r.stops.map((s) => s.obj + s.task + s.p[0]), ["1b-5", "2a10", "1a50"]);
    assert.equal(r.stops[0].leg, 5);
    assert.equal(r.total, 5 + 15 + 40);
    assert.equal(Logic.route([], null).stops.length, 0);
});

test("a position counts only for the raid it was taken in", () => {
    const at = (s) => new Date(s.replace(" ", "T")).getTime();
    const fix = { at: at("2026-12-10 20:30:00") };
    // in the raid it came from, and in the next one, which loaded after it
    assert.equal(Logic.fixCurrent(fix, { state: "raid", loaded: "2026-12-10 20:18:21" }, at("2026-12-10 20:31:00")), true);
    assert.equal(Logic.fixCurrent(fix, { state: "loading", loaded: "2026-12-11 18:00:00" }, at("2026-12-11 18:00:30")), false);
    // back in the menu: gone once the raid ended
    assert.equal(Logic.fixCurrent(fix, { state: "menu", ended: "2026-12-10 20:37:42" }, at("2026-12-10 20:38:00")), false);
    // no game logs: 45 minutes
    assert.equal(Logic.fixCurrent(fix, { state: "menu" }, at("2026-12-10 21:10:00")), true);
    assert.equal(Logic.fixCurrent(fix, { state: "menu" }, at("2026-12-11 10:00:00")), false);
    assert.equal(Logic.fixCurrent(null, { state: "raid" }, 0), false);
});

test("a quest's card lists what to hand in, bring and the keys, less ticked objectives", () => {
    const t = {
        keys: [{ map: "m", keys: ["key1"] }],
        objectives: [
            { id: "a", type: "findItem", items: ["salewa"], count: 3, fir: true },
            { id: "b", type: "giveItem", items: ["salewa"], count: 3, fir: true },
            { id: "c", type: "giveItem", items: ["gpu", "tetriz", "vpx"], count: 1 },
            { id: "d", type: "plantItem", items: ["wifi"], count: 2 },
            { id: "e", type: "mark", markerItem: "ms2000" },
            { id: "f", type: "findItem", items: ["watch"], count: 1, cond: { keys: ["key2"] } },
        ],
    };
    const q = Logic.questItems(t, {});
    assert.deepEqual(q.handIn.map((e) => [e.id, e.n, e.fir, e.more]), [["salewa", 3, true, 0], ["gpu", 1, false, 2]]);
    assert.deepEqual(q.bring.map((e) => [e.id, e.n]), [["wifi", 2], ["ms2000", 1]]);
    assert.deepEqual(q.find.map((e) => e.id), ["watch"], "found, not handed in");
    assert.deepEqual(q.keys, ["key1", "key2"], "the door an objective sits behind is a key, not something to bring");
    assert.deepEqual(Logic.questItems(t, { d: true, e: true }).bring, [], "ticked objectives drop out");
});

test("the keep list names every unfinished quest and hideout level that takes an item", () => {
    const overview = {
        tasks: [
            { id: "a", name: "Shortage", objectives: [{ id: "a1", type: "giveItem", items: ["salewa"], count: 3, fir: true }] },
            { id: "b", name: "Later quest", objectives: [{ id: "b1", type: "giveItem", items: ["salewa"], count: 5 }, { id: "b2", type: "giveItem", items: ["rub"], count: 1000 }] },
            { id: "c", name: "Done quest", objectives: [{ id: "c1", type: "giveItem", items: ["gpu"], count: 1 }] },
        ],
        hideout: [{ id: "med", name: "Medstation", levels: [{ level: 1, items: [["salewa", 1, false]] }, { level: 2, items: [["gpu", 1, false]] }] }],
    };
    const k = Logic.keepList(overview, { a: "active", c: "done" }, { objs: {}, hideout: { med: 1 } }, { rub: "₽" });
    assert.deepEqual(k.get("salewa").reasons.map((r) => [r.what, r.n, r.fir, r.now]), [["Shortage", 3, true, true], ["Later quest", 5, false, false]]);
    assert.deepEqual(k.get("gpu").reasons.map((r) => [r.what, r.now]), [["Medstation 2", true]], "a finished quest asks for nothing; the next level is now");
    assert.equal(k.has("rub"), false, "money is never kept");
    assert.equal(Logic.keepList(overview, { a: "active" }, { objs: { a1: 1 }, hideout: { med: 2 } }, {}).get("salewa").reasons.length, 1, "a ticked hand-in and a built level drop out");
});

test("keepList honours faction, raid bring items and quest keys", () => {
    const overview = {
        tasks: [
            { id: "u", name: "USEC task", faction: "USEC", keys: [{ map: "m", keys: ["k1"] }], objectives: [{ id: "u1", type: "mark", markerItem: "ms2000" }] },
            { id: "b", name: "BEAR task", faction: "BEAR", objectives: [{ id: "b1", type: "giveItem", items: ["bearItem"], count: 1 }] },
        ],
        hideout: [],
    };
    const k = Logic.keepList(overview, { u: "active" }, { objs: {} }, {}, { faction: "USEC" });
    assert.equal(k.has("ms2000"), true);
    assert.equal(k.has("k1"), true);
    assert.equal(k.has("bearItem"), false);
});

test("route 2-opt shortens crossing paths and picks nearest extract", () => {
    const m = (task, obj, x, z) => ({ task, obj, p: [x, 0, z] });
    // greedy from (0,0) visits (0,10)->(10,10)->(10,0)->(2,0) = 10+10+10+8 = 38;
    // uncrossed path (0,0)->(2,0)->(10,0)->(10,10)->(0,10) = 2+8+10+10 = 30
    const marks = [m("a", "1", 0, 10), m("b", "2", 10, 10), m("c", "3", 10, 0), m("d", "4", 2, 0)];
    const exits = [{ name: "Far", p: [100, 0, 100] }, { name: "Close", p: [-2, 0, 10] }];
    const r = Logic.route(marks, [0, 0, 0], exits);
    assert.ok(r.total <= 31, `expected shortened route <= 31, got ${r.total}`);
    assert.equal(r.exit.name, "Close");
});

test("rankMaps ranks playable maps by open quest density and collects bring items", () => {
    const overview = {
        maps: [{ id: "m1", name: "Customs", key: "customs" }, { id: "m2", name: "Woods", key: "woods" }],
        tasks: [
            task("q1", { kappa: true, keys: [{ map: "m1", keys: ["dorm"] }], objectives: [{ id: "o1", type: "mark", markerItem: "ms2000", maps: ["m1"] }, { id: "o2", type: "visit", maps: ["m1"] }] }),
            task("q2", { objectives: [{ id: "o3", type: "visit", maps: ["m2"] }] }),
        ],
    };
    const ranked = Logic.rankMaps(overview, { q1: "active", q2: "active" }, { objs: {} }, {});
    assert.equal(ranked[0].id, "m1");
    assert.deepEqual(ranked[0].bring.sort(), ["dorm", "ms2000"]);
    assert.equal(ranked[0].kappa, 1);
});

test("sellAdvice compares net flea against trader and ammoTiers scores classes 1..6", () => {
    const a = Logic.sellAdvice(20000, 19500, 15000);
    assert.equal(a.best, "trader");
    assert.ok(a.fee > 0 && a.fleaNet < 20000);
    const b = Logic.sellAdvice(120000, 20000, 30000);
    assert.equal(b.best, "flea");
    assert.deepEqual(Logic.ammoTiers(45), [3, 3, 3, 3, 2, 0]);
    assert.deepEqual(Logic.ammoTiers(62), [3, 3, 3, 3, 3, 3]);
});
