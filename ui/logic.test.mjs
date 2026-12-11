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
