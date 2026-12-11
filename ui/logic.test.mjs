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

test("price check finds the item named beside the pointer, else the nearest cell's short name", () => {
    const items = { a: ["Salewa first aid kit", "Salewa", 1], b: ["Graphics card", "GPU", 2], c: ["Physical Bitcoin", "0.2BTC", 3], d: ["Ox", "Ox", 4] };
    const w = (text, x, y) => ({ text, x, y, w: text.length * 7, h: 12 });
    // the hover name, split over words, on a line with other text
    assert.equal(Logic.findItem([{ words: [w("Graphics", 20, -30), w("card", 80, -30), w("2/2", 120, -30)] }], items), "b");
    // a misread letter still finds a long name
    assert.equal(Logic.findItem([{ words: [w("Physlcal", 10, 10), w("Bitcoin", 70, 10)] }], items), "c");
    // only short names: the nearest one
    assert.equal(Logic.findItem([{ words: [w("GPU", 200, -80)] }, { words: [w("Salewa", 30, -20)] }], items), "a");
    // a full name beats a nearer short name
    assert.equal(Logic.findItem([{ words: [w("Salewa", 5, -5)] }, { words: [w("Graphics", 300, 80), w("card", 360, 80)] }], items), "b");
    assert.equal(Logic.findItem([{ words: [w("nothing", 0, 0)] }], items), null);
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
