// Map geometry, the same projection tarkov.dev uses: game (x, z) -> Leaflet [lat, lng] = [z, x],
// a per-map rotation, then a linear transform. Positions arrive as [x, y, z].
(function (root) {
    "use strict";

    function rotate(lat, lng, degrees) {
        if (!degrees || (!lat && !lng)) return [lat, lng];
        const a = (degrees * Math.PI) / 180;
        const c = Math.cos(a);
        const s = Math.sin(a);
        const x = lng * c - lat * s;
        const y = lng * s + lat * c;
        return [y, x];
    }

    // Leaflet CRS for one map definition (needs the global L).
    function makeCRS(def) {
        const t = def.transform || [1, 0, 1, 0];
        const L = root.L;
        return L.extend({}, L.CRS.Simple, {
            transformation: new L.Transformation(t[0], t[1], t[2] * -1, t[3]),
            projection: L.extend({}, L.Projection.LonLat, {
                project(latLng) {
                    const [lat, lng] = rotate(latLng.lat, latLng.lng, def.coordinateRotation);
                    return L.Projection.LonLat.project(L.latLng(lat, lng));
                },
                unproject(point) {
                    const ll = L.Projection.LonLat.unproject(point);
                    const [lat, lng] = rotate(ll.lat, ll.lng, -(def.coordinateRotation || 0));
                    return L.latLng(lat, lng);
                },
            }),
        });
    }

    const pos = (p) => [p[2], p[0]];

    // def bounds [[x1, z1], [x2, z2]] -> [[z1, x1], [z2, x2]]
    const bounds = (b) => (b ? [[b[0][1], b[0][0]], [b[1][1], b[1][0]]] : null);

    function inBox(box, x, z) {
        const [a, b] = box;
        return x >= Math.min(a[0], b[0]) && x <= Math.max(a[0], b[0]) && z >= Math.min(a[1], b[1]) && z <= Math.max(a[1], b[1]);
    }

    // The floor (a def.layers name) a point is on, or null for the ground level.
    // top/bottom give a zone's height span; a point uses its own y for both.
    function floorOf(def, x, y, z, top, bottom) {
        const hi = top ?? y;
        const lo = bottom ?? y;
        for (const layer of def.layers || []) {
            for (const ext of layer.extents || []) {
                const [h0, h1] = ext.height;
                const mid = (hi + lo) / 2;
                if (!(mid >= h0 && mid < h1)) continue;
                if (!ext.bounds) return layer.name;
                if (ext.bounds.some((bx) => inBox(bx, x, z))) return layer.name;
            }
        }
        return null;
    }

    // Marker rotation for a game yaw on this map.
    function rotationFor(def, yaw) {
        let add = def.coordinateRotation || 0;
        if (add === 90 || add === 270) add += 180;
        return (((yaw + add) % 360) + 360) % 360;
    }

    // Game distance in metres on the ground plane.
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[2] - b[2]);

    // Compass bearing in game degrees (the yaw a player would face) from a to b.
    const bearing = (a, b) => ((((Math.atan2(b[0] - a[0], b[2] - a[2]) * 180) / Math.PI) % 360) + 360) % 360;

    // Where b lies relative to where the player faces: 0 ahead, 90 to the right.
    const relative = (bear, yaw) => ((((bear - yaw) % 360) + 360) % 360);

    // Is game point (x, z) inside a zone outline of [x, z] corners?
    function inPoly(pts, x, z) {
        let inside = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
            const [xi, zi] = pts[i];
            const [xj, zj] = pts[j];
            if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
        }
        return inside;
    }

    // [lat, lng] back to game x, z.
    const unpos = (ll) => [ll.lng, ll.lat];

    const Geo = { rotate, makeCRS, pos, unpos, inPoly, bounds, inBox, floorOf, rotationFor, dist, bearing, relative };
    if (typeof module !== "undefined" && module.exports) module.exports = Geo;
    else root.Geo = Geo;
})(typeof window !== "undefined" ? window : globalThis);
