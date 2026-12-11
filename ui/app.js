"use strict";
/* global L, Geo */

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const send = (msg) => window.ipc && window.ipc.postMessage(JSON.stringify(msg));
const itemIcon = (id) => `https://assets.tarkov.dev/${id}-icon.webp`;

const svg = (d, extra = "") => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" ${extra}>${d}</svg>`;
const GLYPH = {
    flag: svg('<path d="M5 21V4"/><path d="M5 4h12l-2.5 4L17 12H5"/>'),
    target: svg('<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/>'),
    box: svg('<path d="M4 8l8-4 8 4v8l-8 4-8-4z"/><path d="M12 12v8M4 8l8 4 8-4"/>'),
    search: svg('<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>'),
    cross: svg('<circle cx="12" cy="12" r="7"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>'),
    bolt: svg('<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>'),
    door: svg('<path d="M14 4h5v16h-5"/><path d="M10 8l-4 4 4 4M6 12h10"/>'),
    bag: svg('<path d="M6 8h12l-1 12H7z"/><path d="M9 8a3 3 0 016 0"/>'),
    key: svg('<circle cx="8" cy="12" r="4"/><path d="M12 12h9M18 12v3M21 12v2"/>'),
    lever: svg('<path d="M6 18h12"/><path d="M12 18L8 6"/><circle cx="8" cy="5" r="2" fill="currentColor"/>'),
    portal: svg('<ellipse cx="12" cy="12" rx="5" ry="8"/><path d="M12 4v16"/>'),
    skull: svg('<path d="M6 11a6 6 0 0112 0v3l-2 2v3H8v-3l-2-2z"/><circle cx="9.5" cy="12" r="1.3" fill="currentColor"/><circle cx="14.5" cy="12" r="1.3" fill="currentColor"/>'),
    gun: svg('<path d="M3 10h14l2-2h2v4h-6l-2 5H9l1-5H3z"/>'),
    dot: svg('<circle cx="12" cy="12" r="3" fill="currentColor"/>'),
    find: svg('<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2" fill="currentColor"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4"/>'),
    follow: svg('<path d="M12 3l7 18-7-5-7 5z"/>'),
    panel: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>'),
};
const OBJ_GLYPH = {
    visit: "flag", mark: "target", plantItem: "box", plantQuestItem: "box", questItem: "search", findQuestItem: "search",
    shoot: "cross", useItem: "bolt", extract: "door", findItem: "bag", giveItem: "bag", giveQuestItem: "bag",
};

const LAYERS = [
    ["quests", "Quest zones", "var(--peach)"],
    ["questItems", "Quest items", "var(--yellow)"],
    ["extPmc", "PMC extracts", "var(--green)"],
    ["extScav", "Scav extracts", "var(--sky)"],
    ["extShared", "Shared extracts", "var(--teal)"],
    ["transits", "Transits", "var(--lav)"],
    ["locks", "Locked doors", "var(--red)"],
    ["switches", "Switches", "var(--blue)"],
    ["bosses", "Bosses", "var(--red)"],
    ["hazards", "Hazards", "var(--maroon)"],
    ["weapons", "Mounted guns", "var(--maroon)"],
    ["loose", "Loose loot", "var(--pink)"],
    ["containers", "Containers", "var(--ov2)"],
    ["spawns", "PMC spawns", "var(--green)"],
    ["labels", "Labels", "var(--sub0)"],
];

const DEFAULT_PREFS = {
    layers: {
        quests: true, questItems: true, extPmc: true, extScav: false, extShared: true, transits: true, locks: true,
        switches: true, bosses: true, hazards: true, weapons: false, loose: false, containers: false, spawns: false, labels: true,
    },
    questFilter: "active", traders: [], style: "svg", panel: true, follow: true, autoMap: true, hideDone: true, tab: "quests", lastMap: null,
};

const S = {
    overview: null, mode: "regular", mapId: null, data: null, def: null, map: null,
    groups: {}, dimmables: [], svgGroups: [], floorTile: null, base: null,
    fix: null, trail: [], player: null, trailLine: null,
    quests: { states: {}, manual: {} }, prefs: structuredClone(DEFAULT_PREFS),
    floor: "auto", selTask: null, itemQuery: "", itemPick: null, status: {}, gameMap: null, gameMapLive: false, gameMapAt: null,
};

/* ---------- messages from the app ---------- */

window.RM = {
    receive(msg) {
        const d = msg.data;
        if (msg.kind === "init") onInit(d);
        else if (msg.kind === "fix") onFix(d, true);
        else if (msg.kind === "map") onGameMap(d);
        else if (msg.kind === "quests") onQuests(d);
        else if (msg.kind === "mode") setMode(d);
    },
};

function onInit(d) {
    S.status = d.status || {};
    if (d.ui && typeof d.ui === "object") {
        S.prefs = { ...structuredClone(DEFAULT_PREFS), ...d.ui, layers: { ...DEFAULT_PREFS.layers, ...(d.ui.layers || {}) } };
    }
    S.mode = d.mode || "regular";
    S.trail = (d.trail || []).map(toFix);
    S.fix = d.fix ? toFix(d.fix) : null;
    if (d.map) noteGameMap(d.map);
    $("#onTop").checked = !!d.onTop;
    applyPrefsToUI();
    loadOverview();
}

const toFix = (f) => ({ p: [f.x, f.y, f.z], yaw: f.yaw, at: f.at });

function onQuests(d) {
    if (d.mode !== S.mode) return;
    S.quests = { states: d.states || {}, manual: d.manual || {} };
    renderQuests();
    drawQuestMarks();
}

function setMode(mode) {
    if (!mode || mode === S.mode) return;
    S.mode = mode;
    toast(mode === "pve" ? "PvE profile" : "PvP profile");
    loadOverview();
}

/* ---------- data ---------- */

let overviewRetry = null;
async function loadOverview(refresh = false) {
    clearTimeout(overviewRetry);
    $("#modeChip").textContent = S.mode === "pve" ? "PvE" : "PvP";
    try {
        const r = await fetch(`/api/overview?mode=${S.mode}${refresh ? "&refresh=1" : ""}`);
        const o = await r.json();
        if (o.error) throw new Error(o.error);
        S.overview = o;
        S.taskById = Object.fromEntries(o.tasks.map((t) => [t.id, t]));
        S.mapById = Object.fromEntries(o.maps.map((m) => [m.id, m]));
        buildMapPicker();
        renderTraders();
        send({ cmd: "quests", mode: S.mode });
        const first = S.gameMap || S.prefs.lastMap || (o.maps.find((m) => m.normalizedName === "customs") || o.maps[0]).id;
        await selectMap(S.mapById[first] ? first : o.maps.find((m) => m.key).id, true);
        if (refresh) toast("Game data updated");
    } catch (e) {
        $("#questList").innerHTML = `<div class="empty">Can't load game data.<br>${esc(e.message)}<br>Retrying…</div>`;
        overviewRetry = setTimeout(() => loadOverview(refresh), 15000);
    }
}

function buildMapPicker() {
    const sel = $("#mapPick");
    sel.innerHTML = S.overview.maps
        .filter((m) => m.key)
        .map((m) => `<option value="${m.id}">${esc(m.name)}</option>`)
        .join("");
    if (S.mapId) sel.value = S.mapId;
}

async function selectMap(id, quiet) {
    if (!id) return;
    S.mapId = id;
    S.prefs.lastMap = id;
    savePrefs();
    $("#mapPick").value = id;
    let data;
    try {
        const r = await fetch(`/api/map?mode=${S.mode}&id=${id}`);
        data = await r.json();
        if (data.error) throw new Error(data.error);
    } catch (e) {
        toast(`Can't load map: ${e.message}`);
        return;
    }
    if (S.mapId !== id) return;
    S.data = data;
    S.def = data.key ? S.overview.defs[data.key] : null;
    S.selTask = null;
    buildMap();
    renderQuests();
    renderLayers();
    runItemSearch();
    if (!quiet) toast(data.name);
}

/* ---------- the game ---------- */

function resolveGameMap(v) {
    const e = v && v.event;
    if (!e || !S.overview) return null;
    if (e.kind === "mapLoading") return (S.overview.maps.find((m) => m.scenePath === e.scene) || {}).id || null;
    if (e.kind === "mapLocation") return (S.overview.maps.find((m) => (m.nameId || "").toLowerCase() === e.name_id.toLowerCase()) || {}).id || null;
    return null;
}

function noteGameMap(v) {
    S.pendingGameMap = v;
    S.gameMapLive = !!v.live;
    const id = resolveGameMap(v);
    if (id) {
        S.gameMap = id;
        S.pendingGameMap = null;
    }
    renderStatus();
    return id;
}

function onGameMap(v) {
    const before = S.gameMap;
    const id = noteGameMap(v);
    S.trail = [];
    drawPlayer();
    if (id && S.prefs.autoMap && id !== S.mapId) selectMap(id);
    else if (id && id !== before) toast(`${S.mapById[id].name} loading`);
}

function onFix(f, isNew) {
    S.fix = toFix(f);
    if (isNew) S.trail.push(S.fix);
    if (S.trail.length > 400) S.trail.shift();
    drawPlayer();
    if (S.floor === "auto") applyFloor();
    if (isNew && S.prefs.follow && S.map) S.map.panTo(Geo.pos(S.fix.p), { animate: true, duration: 0.35 });
    renderStatus();
}

function renderStatus() {
    const raid = $("#raidChip");
    if (S.pendingGameMap && !S.gameMap && S.overview) noteGameMap(S.pendingGameMap);
    const gm = S.gameMap && S.mapById && S.mapById[S.gameMap];
    raid.innerHTML = gm ? `<span class="dot"></span>${esc(gm.name)}` : "";
    raid.className = "chip " + (S.gameMapLive ? "live" : "quiet");
    raid.style.display = gm ? "" : "none";
    const fc = $("#fixChip");
    if (!S.fix) {
        fc.textContent = "No position";
        fc.className = "chip quiet";
        return;
    }
    const s = Math.max(0, Math.round((Date.now() - S.fix.at) / 1000));
    const age = s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : s < 86400 ? `${Math.floor(s / 3600)} h` : `${Math.floor(s / 86400)} d`;
    fc.textContent = `Position ${age} ago`;
    fc.className = "chip " + (s < 90 ? "fresh" : "quiet");
}
setInterval(renderStatus, 1000);

/* ---------- map ---------- */

function divIcon(cls, glyph, size = 22) {
    return L.divIcon({
        className: "",
        html: `<div class="m ${cls}" style="width:${size}px;height:${size}px">${GLYPH[glyph] || ""}</div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
        popupAnchor: [0, -size / 2],
    });
}

function addMarker(group, p, cls, glyph, size, popup, extra = {}) {
    const m = L.marker(Geo.pos(p), { icon: divIcon(cls, glyph, size), keyboard: false, riseOnHover: true, ...extra });
    if (popup) m.bindPopup(popup, { maxWidth: 320, autoPanPadding: [40, 60] });
    const ref = { layer: m, x: p[0], y: p[1], z: p[2], top: extra.top, bottom: extra.bottom };
    m._dimRef = ref;
    S.dimmables.push(ref);
    m.on("add", () => dimOne(ref));
    m.addTo(group);
    return m;
}

function addDot(group, p, color, radius, popup) {
    const c = L.circleMarker(Geo.pos(p), { radius, color: "#11111b", weight: 1, fillColor: color, fillOpacity: 0.95, pane: "loot" });
    if (popup) c.bindPopup(popup, { maxWidth: 320 });
    const ref = { layer: c, x: p[0], y: p[1], z: p[2], dot: true };
    c._dimRef = ref;
    S.dimmables.push(ref);
    c.addTo(group);
    return c;
}

function addOutline(group, pts, color, opts = {}) {
    if (!pts || pts.length < 3) return null;
    const poly = L.polygon(pts.map((q) => [q[1], q[0]]), {
        color, weight: 1.5, fillColor: color, fillOpacity: 0.12, dashArray: opts.dash || null, pane: "zones", interactive: !!opts.popup,
    });
    if (opts.popup) poly.bindPopup(opts.popup, { maxWidth: 320 });
    poly.addTo(group);
    return poly;
}

function buildMap() {
    if (S.map) {
        S.map.remove();
        S.map = null;
    }
    S.groups = {};
    S.dimmables = [];
    S.svgGroups = [];
    S.floorTile = null;
    S.player = null;
    S.trailLine = null;
    const def = S.def;
    if (!def) {
        $("#map").innerHTML = `<div class="empty" style="padding-top:30vh">No map picture for ${esc(S.data.name)}</div>`;
        renderFloors();
        return;
    }
    $("#map").innerHTML = "";
    const bounds = L.latLngBounds(Geo.bounds(def.bounds));
    const map = L.map("map", {
        crs: Geo.makeCRS(def), zoomControl: false, attributionControl: false, preferCanvas: true,
        minZoom: def.minZoom, maxZoom: def.maxZoom + 1.5, zoomSnap: 0.25, zoomDelta: 0.5, wheelPxPerZoomLevel: 100,
        maxBounds: bounds.pad(0.6), maxBoundsViscosity: 0.6,
    });
    S.map = map;
    for (const [name, z] of [["zones", 405], ["loot", 420], ["labels", 430], ["player", 660]]) {
        map.createPane(name).style.zIndex = z;
    }
    map.getPane("labels").style.pointerEvents = "none";
    map.fitBounds(bounds);

    const useSvg = def.svgPath && (S.prefs.style !== "tile" || !def.tilePath);
    if (useSvg) {
        const el = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        el.setAttribute("xmlns", "http://www.w3.org/2000/svg");
        const svgBounds = L.latLngBounds(Geo.bounds(def.svgBounds || def.bounds));
        S.base = L.svgOverlay(el, svgBounds, { interactive: false }).addTo(map);
        fetch(`/svg/${def.svgPath.split("/").pop()}`)
            .then((r) => (r.ok ? r.text() : Promise.reject(new Error(r.status))))
            .then((text) => {
                el.innerHTML = text;
                const inner = el.children[0];
                if (!inner) return;
                el.setAttribute("viewBox", inner.getAttribute("viewBox"));
                S.svgGroups = [...inner.children].filter((c) => c.nodeName === "g" && c.id);
                for (const g of S.svgGroups) {
                    g.isBase = g.id === def.svgLayer || g.dataset.keepWithGroup === def.svgLayer;
                }
                applyFloor();
            })
            .catch(() => toast("Map picture didn't load"));
    } else if (def.tilePath) {
        S.base = L.tileLayer(def.tilePath, {
            tileSize: def.tileSize || 256, bounds, maxNativeZoom: def.maxZoom, maxZoom: def.maxZoom + 1.5, noWrap: true,
        }).addTo(map);
    }

    for (const [k] of LAYERS) S.groups[k] = L.layerGroup();
    S.groups.hits = L.layerGroup().addTo(map);
    S.groups.playerLayer = L.layerGroup().addTo(map);
    drawStatic();
    drawQuestMarks();
    drawLabels();
    for (const [k] of LAYERS) if (S.prefs.layers[k]) S.groups[k].addTo(map);
    map.on("zoomend", scaleLabels);
    scaleLabels();
    renderFloors();
    applyFloor();
    drawPlayer();
    if (S.fix && S.gameMap === S.mapId) map.setView(Geo.pos(S.fix.p), Math.max(map.getZoom(), def.minZoom + 1.5), { animate: false });
}

function itemName(id) {
    const n = S.data.items[id];
    return n ? n[0] : id;
}

function itemTile(id, match) {
    return `<div class="${match ? "match" : ""}"><img loading="lazy" src="${itemIcon(id)}" alt="">${esc(S.data.items[id] ? S.data.items[id][1] : "")}</div>`;
}

function drawStatic() {
    const d = S.data;
    const G = S.groups;
    for (const e of d.extracts) {
        const k = e.faction === "pmc" ? "extPmc" : e.faction === "scav" ? "extScav" : "extShared";
        const cls = k === "extPmc" ? "ext-pmc" : k === "extScav" ? "ext-scav" : "ext-shared";
        const color = k === "extPmc" ? "#a6e3a1" : k === "extScav" ? "#89dceb" : "#94e2d5";
        const needs = e.switches && e.switches.length ? `<div>Needs: ${e.switches.map(esc).join(", ")}</div>` : "";
        const pay = e.item ? `<div>Pay: ${e.count || 1}× ${esc(itemName(e.item))}</div>` : "";
        const pop = `<div class="pop"><h4>${esc(e.name)}</h4><div class="sub">${esc(e.faction === "shared" ? "PMC and Scav" : e.faction.toUpperCase())} extract</div>${needs}${pay}</div>`;
        addOutline(G[k], e.outline, color);
        addMarker(G[k], e.p, cls, "door", 22, pop, { top: e.top, bottom: e.bottom });
    }
    for (const t of d.transits) {
        addOutline(G.transits, t.outline, "#b4befe");
        addMarker(G.transits, t.p, "transit", "portal", 22, `<div class="pop"><h4>${esc(t.name)}</h4><div class="sub">Transit${t.to ? " to " + esc(t.to) : ""}</div></div>`);
    }
    for (const l of d.locks) {
        const name = itemName(l.key);
        const pop = `<div class="pop"><div class="key"><img src="${itemIcon(l.key)}" alt=""><div><h4>${esc(name)}</h4><div class="sub">${esc(l.type || "door")}${l.power ? " · needs power" : ""}</div></div></div></div>`;
        addMarker(G.locks, l.p, "lock", "key", 18, pop);
    }
    for (const s of d.switches) addMarker(G.switches, s.p, "switch", "lever", 18, `<div class="pop"><h4>${esc(s.name)}</h4><div class="sub">Switch</div></div>`);
    for (const h of d.hazards) {
        const label = h.type === "minefield" ? "Minefield" : h.type === "sniper" ? "Sniper zone" : h.name;
        const pop = `<div class="pop"><h4>${esc(label)}</h4></div>`;
        if (!addOutline(G.hazards, h.outline, "#f38ba8", { popup: pop, dash: "4 4" })) addMarker(G.hazards, h.p, "lock", "cross", 16, pop);
    }
    for (const w of d.weapons) addMarker(G.weapons, w.p, "weapon", "gun", 18, `<div class="pop"><h4>${esc(w.name)}</h4></div>`);
    for (const b of d.bosses) {
        for (const spot of b.spots) {
            for (const p of spot.ps) {
                const pop = `<div class="pop"><h4>${esc(b.name)}</h4><div class="sub">${Math.round((b.chance || 0) * 100)}% spawn · ${esc(spot.name)} ${Math.round((spot.chance || 0) * 100)}%</div></div>`;
                addMarker(G.bosses, p, "boss", "skull", 20, pop);
            }
        }
    }
    for (const s of d.spawns) {
        if (!(s.sides || []).some((x) => x === "pmc" || x === "all") || !(s.cats || []).includes("player")) continue;
        addDot(G.spawns, s.p, "#a6e3a1", 3.5, `<div class="pop"><h4>PMC spawn</h4></div>`);
    }
    for (const c of d.containers) addDot(G.containers, c.p, "#9399b2", 3, `<div class="pop"><h4>${esc(c.name)}</h4></div>`);
    for (const l of d.loose) {
        addDot(G.loose, l.p, "#f5c2e7", 3.5, () => lootPopup(l));
    }
}

function lootPopup(l, q = S.itemQuery) {
    const ql = q.toLowerCase();
    const items = [...l.items].sort((a, b) => (matchItem(b, ql) ? 1 : 0) - (matchItem(a, ql) ? 1 : 0));
    return `<div class="pop"><h4>Loose loot</h4><div class="sub">${l.items.length} possible item${l.items.length === 1 ? "" : "s"}</div><div class="items">${items
        .slice(0, 60)
        .map((id) => itemTile(id, ql && matchItem(id, ql)))
        .join("")}</div></div>`;
}

function matchItem(id, ql) {
    if (!ql) return false;
    const n = S.data.items[id];
    return !!n && (n[0].toLowerCase().includes(ql) || n[1].toLowerCase().includes(ql));
}

function drawLabels() {
    const g = S.groups.labels;
    for (const l of S.def.labels || []) {
        const p = [l.position[0], l.top ?? 0, l.position[1]];
        const size = l.size || 50;
        const icon = L.divIcon({
            className: "",
            html: `<div class="lbl" data-size="${size}" style="transform:rotate(${l.rotation || 0}deg)">${esc(l.text)}</div>`,
            iconSize: [0, 0],
        });
        const m = L.marker(Geo.pos(p), { icon, interactive: false, keyboard: false, pane: "labels" });
        const ref = { layer: m, x: p[0], y: ((l.top ?? 0) + (l.bottom ?? 0)) / 2, z: p[2], top: l.top, bottom: l.bottom, label: true };
        m._dimRef = ref;
        if (l.top !== undefined || l.bottom !== undefined) S.dimmables.push(ref);
        m.on("add", () => {
            const el = m.getElement();
            if (el) el.firstChild.style.translate = "-50% -50%";
            dimOne(ref);
            scaleLabels();
        });
        m.addTo(g);
    }
}

function scaleLabels() {
    if (!S.map || !S.def) return;
    const z = S.map.getZoom() - S.def.minZoom;
    const k = Math.pow(1.6, z);
    for (const el of $$(".lbl", S.map.getContainer())) {
        el.style.fontSize = `${Math.max(8, Math.min(40, (el.dataset.size / 100) * 9 * k))}px`;
    }
}

/* ---------- quests ---------- */

const taskState = (id) => S.quests.states[id] || null;

function isAvailable(t) {
    const st = taskState(t.id);
    if (st) return st === "active";
    return (t.requires || []).every((r) => taskState(r) === "done");
}

function passFilter(t, f = S.prefs.questFilter) {
    const st = taskState(t.id);
    if (f === "active") return st === "active";
    if (f === "available") return st === "active" || (!st && isAvailable(t));
    return !(S.prefs.hideDone && (st === "done" || st === "failed"));
}

function passTrader(t) {
    return !S.prefs.traders.length || S.prefs.traders.includes(t.trader);
}

function visibleTasks() {
    if (!S.overview) return [];
    return S.overview.tasks.filter((t) => passFilter(t) && passTrader(t));
}

function drawQuestMarks() {
    if (!S.map || !S.data) return;
    S.groups.quests.clearLayers();
    S.groups.questItems.clearLayers();
    S.dimmables = S.dimmables.filter((r) => !r.quest);
    const visible = new Set(visibleTasks().map((t) => t.id));
    if (S.selTask) visible.add(S.selTask);
    for (const q of S.data.quests) {
        if (!visible.has(q.task)) continue;
        const t = S.taskById[q.task];
        if (!t) continue;
        const o = t.objectives.find((x) => x.id === q.obj) || {};
        const isItem = q.kind === "questItem";
        const group = isItem ? S.groups.questItems : S.groups.quests;
        const pop = () => questPopup(t, o, q);
        if (!isItem) addOutline(group, q.outline, "#fab387", { dash: "5 4" });
        const m = addMarker(group, q.p, isItem ? "qitem" : "quest", OBJ_GLYPH[q.kind] || "dot", isItem ? 18 : 22, pop, { top: q.top, bottom: q.bottom });
        m._dimRef.quest = true;
        m._task = q.task;
        if (S.selTask) m.on("add", () => m.getElement() && m.getElement().firstChild.classList.toggle("hl", q.task === S.selTask));
    }
    renderLayers();
}

function traderOf(t) {
    return (S.overview.traders || {})[t.trader] || { name: "", image: "" };
}

function questPopup(t, o, q) {
    const st = taskState(t.id);
    const tr = traderOf(t);
    const item = q.item ? `<div class="key" style="margin:6px 0"><img src="${itemIcon(q.item)}" alt=""><b>${esc(itemName(q.item))}</b></div>` : "";
    const div = document.createElement("div");
    div.className = "pop";
    div.innerHTML = `<h4>${esc(t.name)}</h4><div class="sub">${esc(tr.name)}${st ? " · " + st : ""}</div>${item}<div>${esc(o.text || "")}</div>
      <div class="acts">${st === "done" ? "" : '<button data-a="done">Done</button>'}${st === "active" ? "" : '<button data-a="active">Active</button>'}${t.wiki ? '<button data-a="wiki">Wiki</button>' : ""}</div>`;
    div.addEventListener("click", (ev) => {
        const a = ev.target.dataset.a;
        if (a === "wiki") send({ cmd: "open", url: t.wiki });
        else if (a) {
            setQuest(t.id, a);
            S.map.closePopup();
        }
    });
    return div;
}

function setQuest(id, state) {
    send({ cmd: "setQuest", mode: S.mode, id, state });
}

function renderTraders() {
    const box = $("#traderChips");
    const used = new Set(S.overview.tasks.map((t) => t.trader));
    const traders = Object.entries(S.overview.traders).filter(([id]) => used.has(id));
    box.innerHTML = traders
        .map(([id, t]) => `<button data-id="${id}" class="${S.prefs.traders.includes(id) ? "on" : S.prefs.traders.length ? "dim" : ""}"><img src="${esc(t.image || "")}" alt="">${esc(t.name)}</button>`)
        .join("");
}

function objHere(t) {
    const counts = {};
    if (S.data) for (const q of S.data.quests) if (q.task === t.id) counts[q.obj] = (counts[q.obj] || 0) + 1;
    return counts;
}

function renderQuests() {
    if (!S.overview) return;
    for (const b of $$("#questFilter button")) {
        const f = b.dataset.f;
        b.classList.toggle("on", f === S.prefs.questFilter);
        $("b", b).textContent = S.overview.tasks.filter((t) => passFilter(t, f) && passTrader(t)).length;
    }
    const query = $("#questSearch").value.trim().toLowerCase();
    let tasks = visibleTasks();
    if (query) tasks = tasks.filter((t) => t.name.toLowerCase().includes(query) || t.objectives.some((o) => (o.text || "").toLowerCase().includes(query)));
    const here = [];
    const away = [];
    for (const t of tasks) {
        const onMap = t.objectives.some((o) => (o.maps || []).includes(S.mapId)) || (S.data && S.data.quests.some((q) => q.task === t.id));
        (onMap ? here : away).push(t);
    }
    const rank = { active: 0, null: 1, done: 2, failed: 3 };
    const sort = (a, b) => (rank[taskState(a.id)] ?? 1) - (rank[taskState(b.id)] ?? 1) || (a.minLevel || 0) - (b.minLevel || 0) || a.name.localeCompare(b.name);
    here.sort(sort);
    away.sort(sort);
    const list = $("#questList");
    if (!here.length && !away.length) {
        const f = S.prefs.questFilter;
        list.innerHTML = `<div class="empty">${
            f === "active" ? "No active quests.<br>They appear when the game logs them starting, or set one with ⋯ in All." : "Nothing matches."
        }</div>`;
        return;
    }
    const mapName = S.data ? S.data.name : "";
    list.innerHTML =
        (here.length ? `<div class="qhead">On ${esc(mapName)} · ${here.length}</div>` + here.map((t) => questCard(t, true)).join("") : "") +
        (away.length ? `<div class="qhead">Other maps · ${away.length}</div>` + away.slice(0, 250).map((t) => questCard(t, false)).join("") : "");
}

function questCard(t, onMap) {
    const st = taskState(t.id);
    const tr = traderOf(t);
    const pill = st ? `<span class="pill ${st}">${st === "active" ? "Active" : st === "done" ? "Done" : "Failed"}</span>` : isAvailable(t) ? `<span class="pill avail">Available</span>` : "";
    const tags = [tr.name, t.minLevel ? `Lv ${t.minLevel}` : "", t.kappa ? "Kappa" : "", t.lightkeeper ? "Lightkeeper" : ""].filter(Boolean).join(" · ");
    let objs = "";
    if (onMap || S.selTask === t.id) {
        const counts = objHere(t);
        objs = `<div class="objs">${t.objectives
            .map((o) => {
                const n = counts[o.id] || 0;
                const away = !n && !(o.maps || []).includes(S.mapId) && (o.maps || []).length;
                const g = GLYPH[OBJ_GLYPH[o.type] || "dot"];
                return `<div class="obj ${n ? "here" : away ? "away" : ""}"><span class="k">${g}</span><span>${esc(o.text)}${
                    o.optional ? ' <span class="opt">optional</span>' : ""
                }</span>${n ? `<button class="go" data-obj="${o.id}" data-task="${t.id}">${n}</button>` : ""}</div>`;
            })
            .join("")}</div>`;
    } else {
        const maps = [...new Set(t.objectives.flatMap((o) => o.maps || []))].map((id) => (S.mapById[id] || {}).name).filter(Boolean);
        if (maps.length) objs = `<div class="obj away"><span>${esc(maps.join(", "))}</span></div>`;
    }
    return `<div class="quest ${S.selTask === t.id ? "sel" : ""}" data-id="${t.id}">
      <div class="top"><img src="${esc(tr.image || "")}" alt=""><div class="name">${esc(t.name)}<small>${esc(tags)}</small></div>${pill}<button class="more" data-menu="${t.id}">⋯</button></div>${objs}</div>`;
}

function selectTask(id) {
    S.selTask = S.selTask === id ? null : id;
    drawQuestMarks();
    renderQuests();
    if (S.selTask) flyToMarks((q) => q.task === id);
}

function flyToMarks(pred) {
    if (!S.map || !S.data) return;
    const pts = S.data.quests.filter(pred).map((q) => Geo.pos(q.p));
    if (!pts.length) return;
    if (pts.length === 1) S.map.flyTo(pts[0], Math.max(S.map.getZoom(), S.def.maxZoom - 1), { duration: 0.5 });
    else S.map.flyToBounds(L.latLngBounds(pts).pad(0.3), { maxZoom: S.def.maxZoom - 0.5, duration: 0.5 });
}

function openMenu(id, x, y) {
    closeMenu();
    const t = S.taskById[id];
    const st = taskState(id);
    const manual = S.quests.manual[id];
    const m = document.createElement("div");
    m.className = "menu";
    const opts = [
        st !== "active" && ["active", "Mark active"],
        st !== "done" && ["done", "Mark done"],
        st && ["todo", "Not started"],
        manual && ["reset", "Use game's state"],
        t.wiki && ["wiki", "Wiki"],
    ].filter(Boolean);
    m.innerHTML = opts.map(([a, l]) => `<button data-a="${a}">${l}</button>`).join("");
    document.body.appendChild(m);
    const r = m.getBoundingClientRect();
    m.style.left = `${Math.min(x, innerWidth - r.width - 8)}px`;
    m.style.top = `${Math.min(y, innerHeight - r.height - 8)}px`;
    m.addEventListener("click", (ev) => {
        const a = ev.target.dataset.a;
        if (!a) return;
        if (a === "wiki") send({ cmd: "open", url: t.wiki });
        else setQuest(id, a === "reset" ? null : a);
        closeMenu();
    });
    setTimeout(() => document.addEventListener("click", closeMenu, { once: true }), 0);
}
function closeMenu() {
    for (const m of $$(".menu")) m.remove();
}

/* ---------- player ---------- */

function playerIcon(rot, old) {
    const shape =
        rot === null
            ? '<circle cx="22" cy="22" r="8" fill="#cba6f7" stroke="#11111b" stroke-width="2.5"/>'
            : `<g transform="rotate(${rot} 22 22)"><path d="M22 5 L32.5 34 L22 27.5 L11.5 34 Z" fill="#cba6f7" stroke="#11111b" stroke-width="2.2" stroke-linejoin="round"/></g>`;
    return L.divIcon({
        className: "",
        html: `<div class="player ${old ? "old" : ""}"><div class="ring"></div><svg viewBox="0 0 44 44">${shape}</svg></div>`,
        iconSize: [44, 44],
        iconAnchor: [22, 22],
        popupAnchor: [0, -16],
    });
}

function nearestExtracts() {
    if (!S.fix || !S.data) return "";
    const list = S.data.extracts
        .filter((e) => e.faction !== "scav")
        .map((e) => ({ e, d: Geo.dist(e.p, S.fix.p) }))
        .sort((a, b) => a.d - b.d)
        .slice(0, 3);
    return list.map(({ e, d }) => `<div>${esc(e.name)} · ${Math.round(d)} m</div>`).join("");
}

function drawPlayer() {
    if (!S.map) return;
    const g = S.groups.playerLayer;
    g.clearLayers();
    S.player = null;
    if (!S.fix) return;
    const onThisMap = !S.gameMap || S.gameMap === S.mapId;
    if (!onThisMap) return;
    const raid = S.trail.filter((f) => f.at >= S.fix.at - 45 * 60 * 1000);
    if (raid.length > 1) {
        L.polyline(raid.map((f) => Geo.pos(f.p)), { color: "#cba6f7", weight: 2.5, opacity: 0.55, dashArray: "2 7", lineCap: "round", pane: "player", interactive: false }).addTo(g);
        for (const f of raid.slice(0, -1)) L.circleMarker(Geo.pos(f.p), { radius: 3, color: "#cba6f7", weight: 0, fillOpacity: 0.55, pane: "player", interactive: false }).addTo(g);
    }
    const rot = S.fix.yaw === null || S.fix.yaw === undefined ? null : Geo.rotationFor(S.def, S.fix.yaw);
    const old = Date.now() - S.fix.at > 10 * 60 * 1000;
    S.player = L.marker(Geo.pos(S.fix.p), { icon: playerIcon(rot, old), pane: "player", keyboard: false, zIndexOffset: 1000 })
        .bindPopup(() => `<div class="pop"><h4>You</h4><div class="sub">Height ${S.fix.p[1].toFixed(1)} m${floorName() ? " · " + esc(floorName()) : ""}</div>${nearestExtracts()}</div>`)
        .addTo(g);
}

/* ---------- floors ---------- */

function activeFloor() {
    if (!S.def) return null;
    if (S.floor === "auto") return S.fix && (!S.gameMap || S.gameMap === S.mapId) ? Geo.floorOf(S.def, S.fix.p[0], S.fix.p[1], S.fix.p[2]) : null;
    return S.floor === "ground" ? null : S.floor;
}
const floorName = () => activeFloor();

function renderFloors() {
    const box = $("#floors");
    const layers = (S.def && S.def.layers) || [];
    if (!layers.length) {
        box.innerHTML = "";
        return;
    }
    const here = S.fix && S.gameMap === S.mapId ? Geo.floorOf(S.def, S.fix.p[0], S.fix.p[1], S.fix.p[2]) : undefined;
    const btn = (key, label, isHere) => `<button data-floor="${esc(key)}" class="${key === "auto" ? "auto " : ""}${S.floor === key ? "on" : ""}">${esc(label)}${isHere ? '<span class="here">●</span>' : ""}</button>`;
    box.innerHTML = btn("auto", "Auto", false) + btn("ground", "Ground", here === null) + layers.map((l) => btn(l.name, l.name, here === l.name)).join("");
}

function applyFloor() {
    if (!S.map || !S.def) return;
    const fl = activeFloor();
    const layer = (S.def.layers || []).find((l) => l.name === fl);
    for (const g of S.svgGroups) {
        if (g.isBase) {
            g.classList.remove("hidden-layer");
            g.style.opacity = layer && !layer.show ? "0.32" : "";
        } else {
            g.classList.toggle("hidden-layer", !(layer && g.id === layer.svgLayer));
        }
    }
    const wantTile = layer && layer.tilePath && (!S.svgGroups.length || !layer.svgLayer) ? layer.tilePath : null;
    if (S.floorTile && S.floorTile._url !== wantTile) {
        S.map.removeLayer(S.floorTile);
        S.floorTile = null;
    }
    if (wantTile && !S.floorTile) {
        S.floorTile = L.tileLayer(wantTile, {
            tileSize: S.def.tileSize || 256, bounds: L.latLngBounds(Geo.bounds(S.def.bounds)), maxNativeZoom: S.def.maxZoom, maxZoom: S.def.maxZoom + 1.5,
        }).addTo(S.map);
    }
    if (S.base && S.base.getContainer && !S.svgGroups.length) {
        const c = S.base.getContainer();
        if (c) c.style.opacity = layer && wantTile ? "0.35" : "";
    }
    S.currentFloor = fl;
    for (const ref of S.dimmables) dimOne(ref);
    renderFloors();
}

function dimOne(ref) {
    if (!ref || !S.def || !(S.def.layers || []).length) return;
    const on = Geo.floorOf(S.def, ref.x, ref.y, ref.z, ref.top, ref.bottom) === (S.currentFloor ?? null);
    if (ref.dot) {
        ref.layer.setStyle({ fillOpacity: on ? 0.95 : 0.25, opacity: on ? 1 : 0.25 });
        return;
    }
    const el = ref.layer.getElement && ref.layer.getElement();
    if (el && el.firstChild) el.firstChild.classList.toggle("off-level", !on);
}

/* ---------- layers + item search ---------- */

function layerCount(k) {
    const g = S.groups[k];
    if (!g) return 0;
    let n = 0;
    g.eachLayer((l) => {
        if (l instanceof L.Marker || l instanceof L.CircleMarker) n++;
    });
    return n;
}

function renderLayers() {
    const box = $("#layerList");
    box.innerHTML = LAYERS.map(([k, label, color]) => {
        const on = S.prefs.layers[k];
        const n = layerCount(k);
        if (!n && k !== "quests" && k !== "questItems") return "";
        return `<label class="layer ${on ? "" : "off"}" data-k="${k}"><span class="sw" style="background:${color}"></span><span class="n">${label}</span><span class="c">${n}</span><input type="checkbox" ${on ? "checked" : ""}></label>`;
    }).join("");
    const style = $("#styleRow");
    if (S.def && S.def.svgPath && S.def.tilePath) {
        style.style.display = "";
        style.innerHTML = `<button data-style="svg" class="${S.prefs.style !== "tile" ? "on" : ""}">Drawn</button><button data-style="tile" class="${S.prefs.style === "tile" ? "on" : ""}">Satellite</button>`;
    } else style.style.display = "none";
}

function toggleLayer(k, on) {
    S.prefs.layers[k] = on;
    savePrefs();
    if (S.map && S.groups[k]) {
        if (on) S.groups[k].addTo(S.map);
        else S.map.removeLayer(S.groups[k]);
    }
    renderLayers();
}

function runItemSearch() {
    const q = S.itemQuery.trim().toLowerCase();
    const box = $("#itemHits");
    if (S.groups.hits) S.groups.hits.clearLayers();
    if (!S.data || q.length < 2) {
        box.innerHTML = "";
        return;
    }
    const byItem = new Map();
    for (const l of S.data.loose) {
        for (const id of l.items) {
            if (!matchItem(id, q)) continue;
            if (!byItem.has(id)) byItem.set(id, []);
            byItem.get(id).push(l);
        }
    }
    const hits = [...byItem.entries()].sort((a, b) => b[1].length - a[1].length);
    if (!hits.length) {
        box.innerHTML = `<div class="empty">No loose spawns on ${esc(S.data.name)}</div>`;
        return;
    }
    const pick = S.itemPick && byItem.has(S.itemPick) ? S.itemPick : null;
    box.innerHTML = hits
        .slice(0, 30)
        .map(([id, spots]) => `<div class="hit" data-item="${id}" style="${pick === id ? "outline:1px solid var(--yellow)" : ""}"><img src="${itemIcon(id)}" alt=""><span>${esc(itemName(id))}</span><b>${spots.length}</b></div>`)
        .join("");
    const spots = new Set(pick ? byItem.get(pick) : hits.flatMap(([, s]) => s));
    for (const l of spots) addMarker(S.groups.hits, l.p, "hit", "dot", 14, () => lootPopup(l));
}

/* ---------- prefs + ui wiring ---------- */

let prefsTimer = null;
function savePrefs() {
    clearTimeout(prefsTimer);
    prefsTimer = setTimeout(() => send({ cmd: "ui", ui: S.prefs }), 400);
}

function applyPrefsToUI() {
    document.body.classList.toggle("no-panel", !S.prefs.panel);
    $("#panelBtn").classList.toggle("on", S.prefs.panel);
    $("#followBtn").classList.toggle("on", S.prefs.follow);
    $("#followPref").checked = S.prefs.follow;
    $("#autoMap").checked = S.prefs.autoMap;
    $("#hideDone").checked = S.prefs.hideDone;
    showTab(S.prefs.tab || "quests");
    const p = $("#paths");
    const row = (k, v) => `<dt>${k}</dt><dd class="${v ? "" : "bad"}">${esc(v || "Not found")}</dd>`;
    p.innerHTML = row("Screenshots", S.status.screenshots) + row("Game logs", S.status.logs) + `<dt>Version</dt><dd>${esc(S.status.version || "")}</dd>`;
}

function showTab(tab) {
    S.prefs.tab = tab;
    for (const b of $$(".tabs button")) b.classList.toggle("on", b.dataset.tab === tab);
    for (const s of $$(".tab")) s.classList.toggle("on", s.id === `tab-${tab}`);
}

let toastTimer = null;
function toast(text) {
    const t = $("#toast");
    t.textContent = text;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
}

function wire() {
    $("#findBtn").innerHTML = GLYPH.find;
    $("#followBtn").innerHTML = GLYPH.follow;
    $("#panelBtn").innerHTML = GLYPH.panel;
    $("#mapPick").addEventListener("change", (e) => selectMap(e.target.value));
    $("#modeChip").addEventListener("click", () => setMode(S.mode === "pve" ? "regular" : "pve"));
    $("#findBtn").addEventListener("click", findMe);
    $("#followBtn").addEventListener("click", () => {
        S.prefs.follow = !S.prefs.follow;
        applyPrefsToUI();
        savePrefs();
        if (S.prefs.follow) findMe();
    });
    $("#panelBtn").addEventListener("click", () => {
        S.prefs.panel = !S.prefs.panel;
        applyPrefsToUI();
        savePrefs();
        setTimeout(() => S.map && S.map.invalidateSize(), 200);
    });
    for (const b of $$(".tabs button")) b.addEventListener("click", () => (showTab(b.dataset.tab), savePrefs()));
    $("#questFilter").addEventListener("click", (e) => {
        const b = e.target.closest("button");
        if (!b) return;
        S.prefs.questFilter = b.dataset.f;
        savePrefs();
        renderQuests();
        drawQuestMarks();
    });
    $("#traderChips").addEventListener("click", (e) => {
        const b = e.target.closest("button");
        if (!b) return;
        const id = b.dataset.id;
        const i = S.prefs.traders.indexOf(id);
        if (i >= 0) S.prefs.traders.splice(i, 1);
        else S.prefs.traders.push(id);
        savePrefs();
        renderTraders();
        renderQuests();
        drawQuestMarks();
    });
    $("#questSearch").addEventListener("input", renderQuests);
    $("#questList").addEventListener("click", (e) => {
        const more = e.target.closest("[data-menu]");
        if (more) {
            e.stopPropagation();
            openMenu(more.dataset.menu, e.clientX, e.clientY);
            return;
        }
        const go = e.target.closest(".go");
        if (go) {
            S.selTask = go.dataset.task;
            drawQuestMarks();
            renderQuests();
            flyToMarks((q) => q.obj === go.dataset.obj && q.task === go.dataset.task);
            return;
        }
        const name = e.target.closest(".name");
        if (name) selectTask(name.closest(".quest").dataset.id);
    });
    $("#layerList").addEventListener("change", (e) => {
        const row = e.target.closest(".layer");
        if (row) toggleLayer(row.dataset.k, e.target.checked);
    });
    $("#styleRow").addEventListener("click", (e) => {
        const b = e.target.closest("button");
        if (!b || b.dataset.style === S.prefs.style) return;
        S.prefs.style = b.dataset.style;
        savePrefs();
        buildMap();
        renderLayers();
    });
    $("#itemSearch").addEventListener("input", (e) => {
        S.itemQuery = e.target.value;
        S.itemPick = null;
        runItemSearch();
    });
    $("#itemHits").addEventListener("click", (e) => {
        const h = e.target.closest(".hit");
        if (!h) return;
        S.itemPick = S.itemPick === h.dataset.item ? null : h.dataset.item;
        runItemSearch();
        const pts = [];
        S.groups.hits.eachLayer((l) => pts.push(l.getLatLng()));
        if (pts.length && S.map) S.map.flyToBounds(L.latLngBounds(pts).pad(0.25), { maxZoom: S.def.maxZoom - 0.5, duration: 0.5 });
    });
    $("#floors").addEventListener("click", (e) => {
        const b = e.target.closest("button");
        if (!b) return;
        S.floor = b.dataset.floor;
        applyFloor();
    });
    $("#onTop").addEventListener("change", (e) => send({ cmd: "onTop", on: e.target.checked }));
    $("#followPref").addEventListener("change", (e) => {
        S.prefs.follow = e.target.checked;
        applyPrefsToUI();
        savePrefs();
    });
    $("#autoMap").addEventListener("change", (e) => {
        S.prefs.autoMap = e.target.checked;
        savePrefs();
    });
    $("#hideDone").addEventListener("change", (e) => {
        S.prefs.hideDone = e.target.checked;
        savePrefs();
        renderQuests();
        drawQuestMarks();
    });
    $("#refreshData").addEventListener("click", () => {
        toast("Updating…");
        loadOverview(true);
    });
    document.addEventListener("keydown", (e) => {
        if (e.target.matches("input, select")) return;
        if (e.key === "f" || e.key === "F") findMe();
        if (e.key === "Escape") {
            closeMenu();
            if (S.selTask) selectTask(S.selTask);
        }
    });
}

function findMe() {
    if (!S.fix) return toast("No position yet: press your screenshot key in raid");
    if (S.gameMap && S.gameMap !== S.mapId) {
        selectMap(S.gameMap);
        return;
    }
    if (S.map) S.map.flyTo(Geo.pos(S.fix.p), Math.max(S.map.getZoom(), S.def.maxZoom - 1), { duration: 0.5 });
    if (S.player) setTimeout(() => S.player && S.player.openPopup(), 550);
}

wire();
send({ cmd: "ready" });
