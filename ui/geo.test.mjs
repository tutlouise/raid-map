import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const Geo = require("./geo.js");
const groups = JSON.parse(readFileSync(new URL("../data/maps.json", import.meta.url), "utf8"));
const def = (key) => groups.flatMap((g) => g.maps).find((m) => m.key === key);

test("game x, z become Leaflet lat = z, lng = x", () => {
    assert.deepEqual(Geo.pos([-279.32, 24.63, -206.37]), [-206.37, -279.32]);
});

test("rotation by 180 flips both axes and back again", () => {
    const [lat, lng] = Geo.rotate(10, 20, 180);
    assert.ok(Math.abs(lat + 10) < 1e-9 && Math.abs(lng + 20) < 1e-9);
    const [a, b] = Geo.rotate(lat, lng, -180);
    assert.ok(Math.abs(a - 10) < 1e-9 && Math.abs(b - 20) < 1e-9);
});

test("a tonight's Interchange screenshot is inside the map and on the ground floor", () => {
    const d = def("interchange");
    const [[x1, z1], [x2, z2]] = d.bounds;
    const [x, y, z] = [-279.32, 24.63, -206.37];
    assert.ok(x >= Math.min(x1, x2) && x <= Math.max(x1, x2) && z >= Math.min(z1, z2) && z <= Math.max(z1, z2));
    assert.equal(Geo.floorOf(d, x, y, z), null);
    assert.equal(Geo.floorOf(d, -100, 28, 0), "2nd Floor"); // inside the mall box, 2nd floor heights
    assert.equal(Geo.floorOf(d, -100, 40, 0), "3rd Floor");
    assert.equal(Geo.floorOf(d, 300, 28, 300), null); // same height, outside the mall
});

test("floors without bounds cover the whole map", () => {
    const d = def("factory");
    assert.equal(Geo.floorOf(d, 0, 4, 0), "2nd Floor");
    assert.equal(Geo.floorOf(d, 0, -3, 0), "Tunnels");
    assert.equal(Geo.floorOf(d, 0, 1, 0), null);
});

test("player heading turns with the map", () => {
    assert.equal(Geo.rotationFor({ coordinateRotation: 180 }, 90), 270);
    assert.equal(Geo.rotationFor({ coordinateRotation: 90 }, 0), 270);
    assert.equal(Geo.rotationFor({ coordinateRotation: 0 }, -90), 270);
});

test("distance is on the ground plane", () => {
    assert.equal(Geo.dist([0, 0, 0], [3, 100, 4]), 5);
});
