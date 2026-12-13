"use strict";
/* global L, Geo, Logic */

const OVERLAY = new URLSearchParams(location.search).has("overlay");
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const send = (msg) => window.ipc && window.ipc.postMessage(JSON.stringify(msg));
const itemIcon = (id) => `https://assets.tarkov.dev/${id}-icon.webp`;
const el = (html) => {
    const d = document.createElement("div");
    d.innerHTML = html.trim();
    return d.firstChild;
};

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
    pin: svg('<path d="M12 21s-6-6.5-6-11a6 6 0 0112 0c0 4.5-6 11-6 11z"/><circle cx="12" cy="10" r="2" fill="currentColor"/>'),
    arrow: svg('<path d="M12 3l6 15-6-4-6 4z" fill="currentColor"/>'),
    overlay: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><rect x="12" y="7" width="6" height="6" rx="1" fill="currentColor"/>'),
    gear: svg('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>'),
    check: svg('<path d="M5 12l5 5 9-10"/>'),
    bus: svg('<rect x="4" y="5" width="16" height="11" rx="2"/><path d="M4 11h16"/><circle cx="8" cy="18.5" r="1.6" fill="currentColor"/><circle cx="16" cy="18.5" r="1.6" fill="currentColor"/>'),
};
const OBJ_GLYPH = {
    visit: "flag", mark: "target", plantItem: "box", plantQuestItem: "box", questItem: "search", findQuestItem: "search",
    shoot: "cross", useItem: "bolt", extract: "door", findItem: "bag", giveItem: "bag", giveQuestItem: "bag",
};

const LAYERS = [
    ["route", "Raid plan", "var(--mauve)"],
    ["valuables", "Valuables", "var(--yellow)"],
    ["quests", "Quest zones", "var(--peach)"],
    ["questItems", "Quest items", "var(--yellow)"],
    ["pins", "Your pins", "var(--mauve)"],
    ["extPmc", "PMC extracts", "var(--green)"],
    ["extScav", "Scav extracts", "var(--sky)"],
    ["extShared", "Shared extracts", "var(--teal)"],
    ["transits", "Transits", "var(--lav)"],
    ["locks", "Locked doors", "var(--red)"],
    ["switches", "Switches", "var(--blue)"],
    ["bosses", "Bosses", "var(--red)"],
    ["btr", "BTR stops", "var(--yellow)"],
    ["hazards", "Hazards", "var(--maroon)"],
    ["weapons", "Mounted guns", "var(--maroon)"],
    ["loose", "Loose loot", "var(--pink)"],
    ["containers", "Containers", "var(--ov2)"],
    ["spawns", "PMC spawns", "var(--green)"],
    ["labels", "Labels", "var(--sub0)"],
];

const LANGS = [
    ["en", "English"], ["de", "Deutsch"], ["es", "Español"], ["fr", "Français"], ["it", "Italiano"], ["ja", "日本語"], ["ko", "한국어"],
    ["pl", "Polski"], ["pt", "Português"], ["ru", "Русский"], ["zh", "中文"], ["cs", "Čeština"], ["hu", "Magyar"], ["ro", "Română"],
    ["sk", "Slovenčina"], ["tr", "Türkçe"],
];

const HOTKEY_NAMES = { overlay: "Overlay", lock: "Move overlay", zoomIn: "Zoom in", zoomOut: "Zoom out", next: "Next objective", exit: "Nearest extract" };

const DEFAULT_PREFS = {
    layers: {
        route: true, valuables: true, quests: true, questItems: true, pins: true, extPmc: true, extScav: false, extShared: true, transits: true, locks: true,
        switches: true, bosses: true, btr: true, hazards: true, weapons: false, loose: false, containers: false, spawns: false, labels: true,
    },
    questFilter: "active", traders: [], style: "svg", panel: true, follow: true, autoMap: true, hideDone: true, tab: "quests", lastMap: null,
    level: null, faction: "Auto", lang: "en", autoTarget: true, lootMin: 0, containerTypes: [], spoilers: true, summary: true, flags: { kappa: false, lightkeeper: false, hereOnly: false }, sort: "status",
};

const blankState = () => ({ objs: {}, prog: {}, cleared: {}, pins: {}, hideout: {}, have: {}, tracked: {}, settled: {}, target: null });

const S = {
    overview: null, mode: "regular", mapId: null, data: null, def: null, map: null,
    groups: {}, dimmables: [], svgGroups: [], floorTile: null, base: null, dots: new Map(),
    fix: null, trail: [], player: null,
    quests: { states: {}, manual: {} }, prefs: structuredClone(DEFAULT_PREFS),
    allState: { regular: blankState(), pve: blankState() }, st: blankState(),
    floor: "auto", selTask: null, itemQuery: "", itemPick: null, status: {}, gameMap: null, gameMapLive: false,
    raid: { state: "menu" }, overlay: { shown: false, locked: true }, journey: null, item: null,
    mapSeq: 0, itemSeq: 0, lastPrice: null,
};

/* ---------- messages from the app ---------- */

window.RM = {
    receive(msg) {
        const d = msg.data;
        switch (msg.kind) {
            case "init": return onInit(d);
            case "fix": return onFix(d, true);
            case "map": return onGameMap(d);
            case "quests": return onQuests(d);
            case "mode": return setMode(d);
            case "raid": return onRaid(d);
            case "raidEnd": return onRaidEnd(d);
            case "state": return onState(d);
            case "overlay": return onOverlay(d);
            case "hotkey": return onHotkey(d);
            case "journey": S.journey = d; return renderJournal();
            case "ui": return onUiPush(d);
            case "toast": return toast(d);
            case "price": return onPriceRead(d);
            case "progress": return onProgressRead(d);
        }
    },
};

function mergePrefs(ui) {
    if (!ui || typeof ui !== "object") return;
    S.prefs = {
        ...structuredClone(DEFAULT_PREFS), ...ui,
        layers: { ...DEFAULT_PREFS.layers, ...ui.layers }, flags: { ...DEFAULT_PREFS.flags, ...ui.flags },
    };
}

const normState = (s) => ({ ...blankState(), ...(s && typeof s === "object" ? s : {}) });

function onInit(d) {
    S.status = d.status || {};
    mergePrefs(d.ui);
    S.mode = d.mode || "regular";
    S.trail = (d.trail || []).map(toFix);
    S.fix = d.fix ? toFix(d.fix) : null;
    S.raid = d.raid || { state: "menu" };
    S.overlay = d.overlay || S.overlay;
    for (const m of ["regular", "pve"]) S.allState[m] = normState(d.state && d.state[m]);
    S.st = S.allState[S.mode];
    if (d.map) noteGameMap(d.map);
    if (!OVERLAY) {
        $("#onTop").checked = !!d.onTop;
        $("#overlayAuto").checked = d.overlayAuto === true;
        $("#autostart").checked = d.autostart !== false;
        $("#priceCheck").checked = d.priceCheck !== false;
        $("#questRead").checked = d.questRead !== false;
    }
    applyPrefsToUI();
    updateOverlayEditHint();
    onOverlay(S.overlay);
    loadOverview();
}

const toFix = (f) => ({ p: [f.x, f.y, f.z], yaw: f.yaw, at: f.at });

function onQuests(d) {
    if (d.mode !== S.mode) return;
    const before = S.quests.states;
    S.quests = { states: d.states || {}, manual: d.manual || {} };
    if (!OVERLAY && S.overview && S.questsSeen) finishedNow(before);
    S.questsSeen = !!S.overview;
    refreshQuestViews();
    if (!OVERLAY) {
        renderProfile();
        autoTarget();
    }
}

// A quest just finished: its hand-ins left your stash, its ticks and counts are history.
function finishedNow(before) {
    let changed = false;
    S.st.settled = S.st.settled || {};
    for (const t of S.overview.tasks) {
        if (S.quests.states[t.id] !== "done" || before[t.id] === "done") continue;
        if (!S.st.settled[t.id]) {
            S.st.settled[t.id] = 1;
            for (const o of t.objectives) {
                if (o.type === "giveItem" && (o.items || []).length === 1 && S.st.have[o.items[0]]) {
                    const left = S.st.have[o.items[0]] - (o.count || 1);
                    if (left > 0) S.st.have[o.items[0]] = left;
                    else delete S.st.have[o.items[0]];
                }
            }
        }
        for (const o of t.objectives) {
            delete S.st.objs[o.id];
            delete S.st.prog[o.id];
        }
        if (S.st.target && S.st.target.task === t.id) S.st.target = null;
        toast(`${t.name} finished`);
        changed = true;
    }
    if (changed) saveState();
}

function renderProfile() {
    const p = profile();
    $("#level").value = S.prefs.level || "";
    $("#level").placeholder = p.auto.level > 1 ? `${p.auto.level}+` : "Auto";
    const sel = $("#faction");
    sel.value = S.prefs.faction || "Auto";
    sel.options[0].textContent = p.auto.faction ? `Auto (${p.auto.faction})` : "Auto";
}

function refreshQuestViews() {
    renderQuests();
    drawQuestMarks();
    renderTarget();
    if (OVERLAY) renderOverlayList();
    else {
        renderTraders();
        renderNextRaid();
        renderNeeded();
        buildMapPicker();
        if (S.prefs.tab === "journal") renderJournal();
        if (S.prefs.tab === "items" && S.item) renderItem();
    }
}

function onState(d) {
    S.allState[d.mode] = normState(d.state);
    if (d.mode !== S.mode) return;
    S.st = S.allState[d.mode];
    refreshQuestViews();
    drawPins();
    restyleDots();
    if (!OVERLAY) renderHideout();
}

function onUiPush(ui) {
    const lastMap = S.prefs.lastMap;
    const lang = S.prefs.lang;
    mergePrefs(ui);
    S.prefs.lastMap = lastMap;
    if (!S.map) return;
    for (const [k] of LAYERS) {
        if (!S.groups[k]) continue;
        if (S.prefs.layers[k]) S.groups[k].addTo(S.map);
        else S.map.removeLayer(S.groups[k]);
    }
    if (lang !== S.prefs.lang) loadOverview();
    else drawQuestMarks();
}

function setMode(mode) {
    if (!mode || mode === S.mode) return;
    if (stateTimer) {
        clearTimeout(stateTimer);
        stateTimer = null;
        send({ cmd: "saveState", mode: S.mode, state: S.st });
    }
    S.allState[S.mode] = S.st;
    S.mode = mode;
    S.st = S.allState[mode] || blankState();
    S.questsSeen = false;
    S.quests = { states: {}, manual: {} };
    toast(mode === "pve" ? "PvE" : "PvP");
    loadOverview();
}

let stateTimer = null;
function saveState() {
    S.allState[S.mode] = S.st;
    clearTimeout(stateTimer);
    stateTimer = setTimeout(() => send({ cmd: "saveState", mode: S.mode, state: S.st }), 250);
}

/* ---------- data ---------- */

const apiUrl = (path, extra = "") => `/api/${path}?mode=${S.mode}&lang=${S.prefs.lang || "en"}${extra}`;

let overviewRetry = null;
async function loadOverview(refresh = false) {
    clearTimeout(overviewRetry);
    if (!OVERLAY) $("#modeChip").textContent = S.mode === "pve" ? "PvE" : "PvP";
    try {
        const r = await fetch(apiUrl("overview", refresh ? "&refresh=1" : ""));
        const o = await r.json();
        if (o.error) throw new Error(o.error);
        S.overview = o;
        S.taskById = Object.fromEntries(o.tasks.map((t) => [t.id, t]));
        S.mapById = Object.fromEntries(o.maps.map((m) => [m.id, m]));
        S.stationById = Object.fromEntries((o.hideout || []).map((h) => [h.id, h]));
        if (!OVERLAY) {
            buildMapPicker();
            renderTraders();
        }
        send({ cmd: "quests", mode: S.mode, lang: S.prefs.lang });
        const fallback = (o.maps.find((m) => m.normalizedName === "customs") || o.maps.find((m) => m.key) || o.maps[0]).id;
        const first = S.gameMap || (OVERLAY ? null : S.prefs.lastMap) || fallback;
        await selectMap(S.mapById[first] && S.mapById[first].key ? first : fallback, true);
        if (!OVERLAY) {
            renderHideout();
            renderNeeded();
        }
        if (refresh) toast("Game data updated");
    } catch (e) {
        if (!OVERLAY) $("#questList").innerHTML = `<div class="empty">Can't load game data.<br>${esc(e.message)}<br>Retrying…</div>`;
        overviewRetry = setTimeout(() => loadOverview(refresh), 15000);
    }
}

function buildMapPicker() {
    const sel = $("#mapPick");
    sel.innerHTML = S.overview.maps
        .filter((m) => m.key)
        .map((m) => {
            const n = S.overview.tasks.filter((t) => isOpen(t.id) && t.objectives.some((o) => !S.st.objs[o.id] && (o.maps || []).includes(m.id))).length;
            return `<option value="${m.id}">${esc(m.name)}${n ? ` · ${n}` : ""}</option>`;
        })
        .join("");
    if (S.mapId) sel.value = S.mapId;
}

async function selectMap(id, quiet) {
    if (!id) return;
    S.mapId = id;
    if (!OVERLAY) {
        S.prefs.lastMap = id;
        savePrefs();
        $("#mapPick").value = id;
    }
    let data;
    try {
        const r = await fetch(apiUrl("map", `&id=${id}`));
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
    renderNextRaid();
    renderLayers();
    runItemSearch();
    renderStatus();
    if (OVERLAY) renderOverlayList();
    if (!quiet) toast(data.name);
}

/* ---------- the game ---------- */

function mapFromEvent(e) {
    if (!e || !S.overview) return null;
    if (e.kind === "mapLoading") return (S.overview.maps.find((m) => m.scenePath === e.scene) || {}).id || null;
    if (e.kind === "mapLocation") return (S.overview.maps.find((m) => (m.nameId || "").toLowerCase() === e.name_id.toLowerCase()) || {}).id || null;
    return null;
}

function mapFromRecord(r) {
    if (!S.overview || !r) return null;
    const byScene = S.overview.maps.find((m) => m.scenePath === r.scene);
    const byName = r.nameId && S.overview.maps.find((m) => (m.nameId || "").toLowerCase() === String(r.nameId).toLowerCase());
    const m = byName || byScene;
    return m ? m.id : null;
}

function noteGameMap(v) {
    S.pendingGameMap = v;
    S.gameMapLive = !!v.live;
    const id = mapFromEvent(v && v.event);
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
    if (v.live && id && v.event.kind === "mapLoading") {
        // a new raid: spots cleared last raid are full again
        if (S.st.cleared[id]) {
            delete S.st.cleared[id];
            if (!OVERLAY) saveState();
        }
    }
    drawPlayer();
    if (id && (S.prefs.autoMap || OVERLAY) && id !== S.mapId) selectMap(id);
    else if (id && id !== before) toast(`${S.mapById[id].name} loading`);
}

function onFix(f, isNew) {
    S.fix = toFix(f);
    if (isNew) S.trail.push(S.fix);
    if (S.trail.length > 400) S.trail.shift();
    drawPlayer();
    if (S.floor === "auto") applyFloor();
    if (isNew && (S.prefs.follow || OVERLAY) && S.map && onGameMapNow()) S.map.panTo(Geo.pos(S.fix.p), { animate: true, duration: 0.35 });
    renderStatus();
    if (!OVERLAY && isNew) {
        autoVisit();
        autoTarget();
    }
    renderDistances();
    if (isNew) drawRoute();
}

// Everything that shows a distance from you.
function renderDistances() {
    renderTarget();
    if (OVERLAY) renderOverlayList();
    else {
        if (S.selTask || S.prefs.tab === "quests") renderQuests();
        if (S.prefs.tab === "layers") {
            renderExtracts();
            renderPlan();
            renderValuables();
        }
    }
}

// A raid loading, starting or ending: a position from the last raid stops counting.
function onRaid(d) {
    const was = fixHere();
    S.raid = d || { state: "menu" };
    resetClearedForRaid();
    renderStatus();
    if (was && !fixHere()) {
        drawPlayer();
        renderFloors();
        renderDistances();
        drawRoute();
    }
}

// A new raid has its loot back: spots you marked cleared are reset once per raid (pins stay).
function resetClearedForRaid() {
    if (OVERLAY || !S.st) return;
    const st = S.raid.state;
    const key = S.raid.loaded || S.raid.started;
    if ((st !== "loading" && st !== "raid") || !key || S.st.clearedFor === key) return;
    S.st.clearedFor = key;
    S.st.cleared = {};
    saveState();
    restyleDots();
}

// Ticks visit objectives whose zone you are standing in.
function autoVisit() {
    const f = fixHere();
    if (!f || !S.data || (S.gameMap && S.gameMap !== S.mapId)) return;
    for (const q of openMarks()) {
        if (q.kind !== "visit" || !Logic.visited(q, f.p, Geo.inPoly)) continue;
        const t = S.taskById[q.task];
        const o = t && t.objectives.find((x) => x.id === q.obj);
        if (!o) continue;
        tickObjective(q.obj);
        toast(`Done: ${o.text}`);
    }
}

// Keeps a target on the nearest open objective while you are in a raid, and on the nearest
// extract once the raid has under 7 minutes left.
function autoTarget() {
    if (!S.prefs.autoTarget || !S.data || !fixHere()) return;
    if (S.raid.state !== "raid" || !S.gameMap || S.gameMap !== S.mapId) return;
    const gm = S.mapById && S.mapById[S.gameMap];
    const c = gm && Logic.raidClock(S.raid, gm.duration, Date.now());
    if (c && c.left !== null && c.left <= 420) {
        if (!(S.st.target && S.st.target.exit)) goExtract(true);
        return;
    }
    const t = S.st.target;
    const stale = !t || t.map !== S.mapId || t.exit || (t.obj && (S.st.objs[t.obj] || !isOpen(t.task)));
    if (!stale) return;
    const next = Logic.nextTarget(openMarks(), S.fix.p, null);
    if (!next) {
        if (!t || t.obj) goExtract(true); // nothing left to do here: head out
        return;
    }
    const task = S.taskById[next.task];
    setTarget({ map: S.mapId, p: next.p, label: task ? task.name : "", task: next.task, obj: next.obj }, true);
}

const onGameMapNow = () => !S.gameMap || S.gameMap === S.mapId;
const fixHere = () => (S.fix && onGameMapNow() && Logic.fixCurrent(S.fix, S.raid, Date.now()) ? S.fix : null);

function raidText() {
    const gm = S.gameMap && S.mapById && S.mapById[S.gameMap];
    if (!gm) return null;
    if (S.raid.state === "loading") return `${gm.name} · loading`;
    const c = Logic.raidClock(S.raid, gm.duration, Date.now());
    if (!c) return gm.name;
    return `${gm.name} ${Logic.clock(c.left ?? c.elapsed)}`;
}

function renderStatus() {
    if (S.pendingGameMap && !S.gameMap && S.overview) noteGameMap(S.pendingGameMap);
    const text = raidText();
    const inRaid = S.raid.state === "raid" || S.raid.state === "loading";
    if (OVERLAY) {
        $("#ovMap").textContent = text || (S.data ? S.data.name : "");
        return;
    }
    const raid = $("#raidChip");
    raid.innerHTML = text ? `<span class="dot"></span>${esc(text)}` : "";
    raid.className = "chip " + (inRaid ? "live" : "quiet");
    raid.style.display = text ? "" : "none";
    const fc = $("#fixChip");
    if (!S.fix) {
        fc.style.display = "";
        fc.textContent = "No position";
        fc.className = "chip quiet";
        return;
    }
    if (!Logic.fixCurrent(S.fix, S.raid, Date.now())) {
        fc.style.display = "none";
        return;
    }
    fc.style.display = "";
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
    if (popup && !OVERLAY) m.bindPopup(popup, { maxWidth: 320, autoPanPadding: [40, 60] });
    const ref = { layer: m, x: p[0], y: p[1], z: p[2], top: extra.top, bottom: extra.bottom };
    m._dimRef = ref;
    S.dimmables.push(ref);
    m.on("add", () => dimOne(ref));
    m.addTo(group);
    return m;
}

const spotKey = (kind, p) => `${kind}:${p[0]},${p[2]}`;
const isCleared = (key) => !!(S.st.cleared[S.mapId] || {})[key];

function addDot(group, p, color, radius, popup, key) {
    const c = L.circleMarker(Geo.pos(p), { radius, color: "#11111b", weight: 1, fillColor: color, fillOpacity: 0.95, pane: "loot" });
    if (popup && !OVERLAY) c.bindPopup(popup, { maxWidth: 320 });
    const ref = { layer: c, x: p[0], y: p[1], z: p[2], dot: true, color, key };
    c._dimRef = ref;
    S.dimmables.push(ref);
    if (key) S.dots.set(key, ref);
    c.addTo(group);
    styleDot(ref);
    return c;
}

function styleDot(ref) {
    const cleared = ref.key && isCleared(ref.key);
    const on = !S.def || !(S.def.layers || []).length || Geo.floorOf(S.def, ref.x, ref.y, ref.z) === (S.currentFloor ?? null);
    ref.layer.setStyle({
        fillColor: cleared ? "#585b70" : ref.color,
        fillOpacity: (on ? 0.95 : 0.25) * (cleared ? 0.6 : 1),
        opacity: on ? 1 : 0.25,
    });
}

function restyleDots() {
    for (const ref of S.dots.values()) styleDot(ref);
    if (S.map && S.data) drawValuables();
    if (!OVERLAY) {
        renderClearedCount();
        renderValuables();
    }
}

function toggleCleared(key) {
    const m = (S.st.cleared[S.mapId] = S.st.cleared[S.mapId] || {});
    if (m[key]) delete m[key];
    else m[key] = 1;
    saveState();
    restyleDots();
}

function clearButton(div, key) {
    const acts = el(`<div class="acts"><button data-a="clear">${isCleared(key) ? "Not cleared" : "Cleared"}</button></div>`);
    acts.addEventListener("click", () => {
        toggleCleared(key);
        S.map.closePopup();
    });
    div.appendChild(acts);
    return div;
}

function addOutline(group, pts, color, opts = {}) {
    if (!pts || pts.length < 3) return null;
    const poly = L.polygon(pts.map((q) => [q[1], q[0]]), {
        color, weight: 1.5, fillColor: color, fillOpacity: 0.12, dashArray: opts.dash || null, pane: "zones", interactive: (!!opts.popup || !!opts.hover) && !OVERLAY,
    });
    if (opts.popup && !OVERLAY) poly.bindPopup(opts.popup, { maxWidth: 320 });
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
    S.dots = new Map();
    S.svgGroups = [];
    S.floorTile = null;
    S.player = null;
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
        maxBounds: bounds.pad(0.6), maxBoundsViscosity: 0.6, dragging: !OVERLAY, scrollWheelZoom: !OVERLAY, doubleClickZoom: !OVERLAY,
    });
    S.map = map;
    for (const [name, z] of [["zones", 405], ["loot", 420], ["labels", 430], ["target", 650], ["player", 660]]) {
        map.createPane(name).style.zIndex = z;
    }
    map.getPane("labels").style.pointerEvents = "none";
    map.fitBounds(bounds);

    const useSvg = def.svgPath && (S.prefs.style !== "tile" || !def.tilePath);
    const seq = ++S.mapSeq;
    if (useSvg) {
        const svgEl = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svgEl.setAttribute("xmlns", "http://www.w3.org/2000/svg");
        const svgBounds = L.latLngBounds(Geo.bounds(def.svgBounds || def.bounds));
        S.base = L.svgOverlay(svgEl, svgBounds, { interactive: false }).addTo(map);
        fetch(`/svg/${def.svgPath.split("/").pop()}`)
            .then((r) => (r.ok ? r.text() : Promise.reject(new Error(r.status))))
            .then((text) => {
                if (S.mapSeq !== seq || S.map !== map) return;
                svgEl.innerHTML = text;
                const inner = svgEl.children[0];
                if (!inner) return;
                svgEl.setAttribute("viewBox", inner.getAttribute("viewBox"));
                S.svgGroups = [...inner.children].filter((c) => c.nodeName === "g" && c.id);
                for (const g of S.svgGroups) g.isBase = g.id === def.svgLayer || g.dataset.keepWithGroup === def.svgLayer;
                applyFloor();
            })
            .catch(() => S.mapSeq === seq && toast("Map picture didn't load"));
    } else if (def.tilePath) {
        S.base = L.tileLayer(def.tilePath, {
            tileSize: def.tileSize || 256, bounds, maxNativeZoom: def.maxZoom, maxZoom: def.maxZoom + 1.5, noWrap: true,
        }).addTo(map);
    }

    for (const [k] of LAYERS) S.groups[k] = L.layerGroup();
    S.groups.hits = L.layerGroup().addTo(map);
    S.groups.target = L.layerGroup().addTo(map);
    S.groups.playerLayer = L.layerGroup().addTo(map);
    drawStatic();
    drawQuestMarks();
    drawPins();
    drawLabels();
    for (const [k] of LAYERS) if (S.prefs.layers[k]) S.groups[k].addTo(map);
    map.on("zoomend", scaleLabels);
    if (!OVERLAY) {
        map.on("contextmenu", mapMenu);
        map.on("movestart", closeMenu);
        L.control.scale({ imperial: false, position: "bottomright", maxWidth: 140 }).addTo(map);
    }
    scaleLabels();
    renderFloors();
    applyFloor();
    drawPlayer();
    renderTarget();
    const f = fixHere();
    if (OVERLAY) {
        const z = Number(localStorage.getItem("ovZoom")) || def.maxZoom - 1;
        map.setView(f ? Geo.pos(f.p) : bounds.getCenter(), Math.max(def.minZoom, Math.min(def.maxZoom + 1.5, z)), { animate: false });
        map.on("zoomend", () => localStorage.setItem("ovZoom", String(map.getZoom())));
    } else if (f) map.setView(Geo.pos(f.p), Math.max(map.getZoom(), def.minZoom + 1.5), { animate: false });
}

function itemName(id) {
    const n = (S.data && S.data.items[id]) || (S.overview && S.overview.items[id]);
    return n ? n[0] : id;
}
function itemShort(id) {
    const n = (S.data && S.data.items[id]) || (S.overview && S.overview.items[id]);
    return n ? n[1] : "";
}
const itemPrice = (id) => (S.overview && S.overview.items[id] && S.overview.items[id][2] != null ? S.overview.items[id][2] : S.data && S.data.items[id] ? S.data.items[id][2] : null);
const rub = (n) => (n == null ? "" : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M ₽` : n >= 1e4 ? `${Math.round(n / 1e3)}k ₽` : `${n.toLocaleString()} ₽`);

function itemTile(id, match) {
    const v = itemValue(id);
    const need = S.need && S.need.get(id);
    return `<div class="${match ? "match" : ""} ${v >= 100000 ? "v2" : v >= 30000 ? "v1" : ""} ${need ? "need" : ""}" data-item="${id}"><img loading="lazy" src="${itemIcon(id)}" alt="">${esc(itemShort(id))}${
        need ? `<em>${need}</em>` : v ? `<small>${rub(v)}</small>` : ""
    }</div>`;
}

// What an extract asks of you: switches, a payment, a partner, a flare. None = just walk out.
function extractNeeds(e) {
    const n = [...(e.switches || [])];
    if (e.item) n.push(MONEY[e.item] ? rub(e.count || 0).replace(" ₽", "") + " " + MONEY[e.item] : `${e.count || 1}× ${itemShort(e.item) || itemName(e.item)}`);
    if (/co-?op/i.test(e.name)) n.push("Co-op with a Scav");
    if (/flare/i.test(e.name)) n.push("Red flare");
    return n;
}

// Extracts a PMC can take, nearest first, the ones that need nothing ahead of the rest.
function exitsFrom(p) {
    if (!S.data) return [];
    return S.data.extracts
        .filter((e) => e.faction !== "scav")
        .map((e) => ({ e, d: p ? Geo.dist(p, e.p) : 0, needs: extractNeeds(e) }))
        .sort((a, b) => (a.needs.length > 0) - (b.needs.length > 0) || a.d - b.d);
}

// Targets the nearest extract you can walk out of.
function goExtract(quiet) {
    if (!S.data) return;
    if (S.gameMap && S.gameMap !== S.mapId) {
        if (!quiet) toast("Open the map you're on first");
        return;
    }
    const f = fixHere();
    const x = exitsFrom(f ? f.p : null)[0];
    if (!x) return;
    setTarget({ map: S.mapId, p: x.e.p, label: x.e.name, exit: true }, quiet);
    if (!OVERLAY && S.prefs.tab === "layers") renderExtracts();
}

function drawStatic() {
    const d = S.data;
    const G = S.groups;
    for (const e of d.extracts) {
        const kind = e.faction === "scav" ? "scav" : extractNeeds(e).length ? "cond" : "free";
        const lbl = L.divIcon({ className: "", html: `<div class="xlabel ${kind}">${esc(e.name)}</div>`, iconSize: [0, 0] });
        const gk = e.faction === "pmc" ? "extPmc" : e.faction === "scav" ? "extScav" : "extShared";
        L.marker(Geo.pos(e.p), { icon: lbl, interactive: false, keyboard: false, pane: "labels" }).addTo(G[gk]);
        const k = e.faction === "pmc" ? "extPmc" : e.faction === "scav" ? "extScav" : "extShared";
        const cls = k === "extPmc" ? "ext-pmc" : k === "extScav" ? "ext-scav" : "ext-shared";
        const color = k === "extPmc" ? "#a6e3a1" : k === "extScav" ? "#89dceb" : "#94e2d5";
        const nd = extractNeeds(e);
        const needs = nd.length ? `<div>Needs: ${nd.map(esc).join(", ")}</div>` : e.faction !== "scav" ? "<div>Open</div>" : "";
        const pay = "";
        const pop = () => targetable(`<div class="pop"><h4>${esc(e.name)}</h4><div class="sub">${esc(e.faction === "shared" ? "PMC and Scav" : e.faction.toUpperCase())} extract</div>${needs}${pay}</div>`, { p: e.p, label: e.name });
        addOutline(G[k], e.outline, color);
        addMarker(G[k], e.p, cls, "door", 22, pop, { top: e.top, bottom: e.bottom });
    }
    for (const t of d.transits) {
        addOutline(G.transits, t.outline, "#b4befe");
        addMarker(G.transits, t.p, "transit", "portal", 22, () => targetable(`<div class="pop"><h4>${esc(t.name)}</h4><div class="sub">Transit${t.to ? " to " + esc(t.to) : ""}</div></div>`, { p: t.p, label: t.name }));
    }
    for (const l of d.locks) {
        const name = itemName(l.key);
        const pop = () => {
            const div = el(`<div class="pop"><div class="key"><img src="${itemIcon(l.key)}" alt=""><div><h4>${esc(name)}</h4><div class="sub">${esc(l.type || "door")}${l.power ? " · needs power" : ""}${itemPrice(l.key) ? " · " + rub(itemPrice(l.key)) : ""}</div></div></div><div class="acts"><button data-a="item">Key info</button></div></div>`);
            div.addEventListener("click", (ev) => ev.target.dataset.a === "item" && openItem(l.key));
            return div;
        };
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
                const pop = `<div class="pop"><div class="key">${b.portrait ? `<img src="${esc(b.portrait)}" alt="">` : ""}<div><h4>${esc(b.name)}</h4><div class="sub">${Math.round((b.chance || 0) * 100)}% spawn · ${esc(spot.name)} ${Math.round(
                    (spot.chance || 0) * 100,
                )}%</div></div></div>${escortText(b) ? `<div>${esc(escortText(b))}</div>` : ""}${b.time > 0 ? `<div>Spawns after ${Math.round(b.time / 60)} min</div>` : ""}</div>`;
                addMarker(G.bosses, p, "boss", "skull", 20, pop);
            }
        }
    }
    for (const s of d.btr || []) {
        addMarker(G.btr, s.p, "btr", "bus", 20, () => targetable(`<div class="pop"><h4>${esc(s.name)}</h4><div class="sub">BTR stop</div></div>`, { p: s.p, label: s.name }));
    }
    for (const s of d.spawns) {
        if (!(s.sides || []).some((x) => x === "pmc" || x === "all") || !(s.cats || []).includes("player")) continue;
        addDot(G.spawns, s.p, "#a6e3a1", 3.5, `<div class="pop"><h4>PMC spawn</h4></div>`);
    }
    drawLoot();
}

// Quest states with the quests you track counted as active.
function trackedStates() {
    const s = { ...S.quests.states };
    for (const id of Object.keys(S.st.tracked || {})) if (isTracked(id)) s[id] = "active";
    return s;
}

// Items your active quests or next hideout levels still need: id -> "Quest" or "Hideout".
function neededIds() {
    const out = new Map();
    if (!S.overview) return out;
    const n = Logic.needed(S.overview, trackedStates(), S.st);
    for (const e of n.hideout) if (!MONEY[e.id] && (S.st.have[e.id] || 0) < e.need) out.set(e.id, "Hideout");
    for (const e of n.handIn) if (!MONEY[e.id] && (S.st.have[e.id] || 0) < e.need) out.set(e.id, "Quest");
    return out;
}

const itemValue = (id) => (S.data && S.data.items[id] && S.data.items[id][2]) || 0;
const bestValue = (l) => l.items.reduce((m, id) => Math.max(m, itemValue(id)), 0);

// Loose loot coloured by the best item that can spawn there; containers by the types you pick.
function drawLoot() {
    const d = S.data;
    const G = S.groups;
    G.loose.clearLayers();
    G.containers.clearLayers();
    S.dimmables = S.dimmables.filter((r) => !r.loot);
    for (const [k, r] of S.dots) if (r.loot) S.dots.delete(k);
    const types = S.prefs.containerTypes || [];
    for (const c of d.containers) {
        if (types.length && !types.includes(c.name)) continue;
        const key = spotKey("c", c.p);
        const ref = addDot(G.containers, c.p, "#9399b2", 3.2, () => clearButton(el(`<div class="pop"><h4>${esc(c.name)}</h4></div>`), key), key)._dimRef;
        ref.loot = true;
    }
    drawValuables();
    const min = S.prefs.lootMin || 0;
    const need = neededIds();
    S.need = need;
    for (const l of d.loose) {
        const best = bestValue(l);
        const wanted = l.items.some((id) => need.has(id));
        if (min === -1 ? !wanted : best < min) continue;
        const tier = best >= 100000 ? 2 : best >= 30000 ? 1 : 0;
        const key = spotKey("l", l.p);
        const dot = addDot(G.loose, l.p, ["#f5c2e7", "#fab387", "#f9e2af"][tier], [3.2, 4.6, 6][tier] + (wanted ? 1 : 0), () => clearButton(lootPopup(l), key), key);
        if (wanted) dot.setStyle({ color: "#a6e3a1", weight: 2.2 });
        dot._dimRef.loot = true;
    }
}

// The valuables map: the richest loose-loot spots, each with its best item's picture and price.
const VALUABLE_MIN = 50000;
function valuables() {
    if (!S.data) return [];
    return S.data.loose
        .map((l) => {
            const best = l.items.reduce((b, id) => (itemValue(id) > itemValue(b || "") ? id : b), null);
            // a spot that can hold many valuable things pays off more often than one rare spawn
            const rich = l.items.filter((id) => itemValue(id) >= VALUABLE_MIN);
            const score = rich.reduce((s, id) => s + Math.min(itemValue(id), 1e6), 0);
            return { l, best, v: best ? itemValue(best) : 0, rich: rich.length, score };
        })
        .filter((x) => x.v >= VALUABLE_MIN)
        .sort((a, b) => b.score - a.score);
}

function drawValuables() {
    const g = S.groups.valuables;
    if (!g) return;
    g.clearLayers();
    S.dimmables = S.dimmables.filter((r) => !r.valuable);
    for (const { l, best, v, rich } of valuables().slice(0, 40)) {
        const key = spotKey("l", l.p);
        if (isCleared(key)) continue;
        const icon = L.divIcon({
            className: "",
            html: `<div class="val ${rich >= 5 ? "top" : ""}"><img src="${itemIcon(best)}" alt=""><b>${rub(v).replace(" ₽", "")}</b></div>`,
            iconSize: [0, 0],
        });
        const m = L.marker(Geo.pos(l.p), { icon, keyboard: false, riseOnHover: true, pane: "loot" });
        if (!OVERLAY) m.bindPopup(() => clearButton(lootPopup(l), key), { maxWidth: 320 });
        const ref = { layer: m, x: l.p[0], y: l.p[1], z: l.p[2], valuable: true };
        m._dimRef = ref;
        S.dimmables.push(ref);
        m.on("add", () => dimOne(ref));
        m.addTo(g);
    }
}

function renderValuables() {
    const box = $("#valuableList");
    if (!box) return;
    if (!S.prefs.layers.valuables) return (box.innerHTML = "");
    const f = fixHere();
    const list = valuables().filter((x) => !isCleared(spotKey("l", x.l.p))).slice(0, 12);
    box.innerHTML = list.length
        ? `<div class="dh">Valuables · ${list.length}</div>` +
          list
              .map(({ l, best, v, rich }, i) => `<div class="xrow" data-val="${S.data.loose.indexOf(l)}"><img class="vi" src="${itemIcon(best)}" alt=""><div class="nn"><span>${esc(itemName(best))}</span><small>Up to ${rub(v)} · ${rich} valuable${
                  rich === 1 ? "" : "s"
              }</small></div>${f ? `<b>${Math.round(Geo.dist(f.p, l.p))} m</b>` : `<b>#${i + 1}</b>`}</div>`)
              .join("")
        : "";
}

// A popup with a "Target" button for any place.
function targetable(html, t) {
    const div = el(html);
    const acts = el(`<div class="acts"><button>Target</button></div>`);
    acts.addEventListener("click", () => {
        setTarget({ map: S.mapId, p: t.p, label: t.label });
        S.map.closePopup();
    });
    div.appendChild(acts);
    return div;
}

function lootPopup(l, q = S.itemQuery) {
    const ql = q.toLowerCase();
    const need = S.need || new Map();
    const items = [...l.items].sort(
        (a, b) => (matchItem(b, ql) ? 1 : 0) - (matchItem(a, ql) ? 1 : 0) || (need.has(b) ? 1 : 0) - (need.has(a) ? 1 : 0) || itemValue(b) - itemValue(a),
    );
    const best = bestValue(l);
    const div = el(`<div class="pop"><h4>Loose loot</h4><div class="sub">${l.items.length} possible item${l.items.length === 1 ? "" : "s"}${best ? ` · up to ${rub(best)}` : ""}</div><div class="items">${items
        .slice(0, 60)
        .map((id) => itemTile(id, ql && matchItem(id, ql)))
        .join("")}</div></div>`);
    div.addEventListener("click", (ev) => {
        const t = ev.target.closest("[data-item]");
        if (t) openItem(t.dataset.item);
    });
    return div;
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
            const e = m.getElement();
            if (e) e.firstChild.style.translate = "-50% -50%";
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
    for (const e of $$(".lbl", S.map.getContainer())) {
        e.style.fontSize = `${Math.max(8, Math.min(40, (e.dataset.size / 100) * 9 * k))}px`;
    }
}

/* ---------- pins ---------- */

// Right-click on the map: distance from you, target here, or a pin.
function mapMenu(e) {
    closeMenu();
    const [x, z] = Geo.unpos(e.latlng);
    const f = fixHere();
    const p = [x, f ? f.p[1] : 0, z];
    const m = document.createElement("div");
    m.className = "menu";
    const head = f ? `<div class="mh">${Math.round(Geo.dist(f.p, p))} m from you</div>` : "";
    m.innerHTML = `${head}<button data-a="target">Target here</button><button data-a="pin">Add pin</button>`;
    document.body.appendChild(m);
    const ev = e.originalEvent;
    const r = m.getBoundingClientRect();
    m.style.left = `${Math.min(ev.clientX, innerWidth - r.width - 8)}px`;
    m.style.top = `${Math.min(ev.clientY, innerHeight - r.height - 8)}px`;
    m.addEventListener("click", (c) => {
        const a = c.target.dataset.a;
        if (a === "target") setTarget({ map: S.mapId, p: p.map((v) => Math.round(v * 100) / 100), label: "Map point" }, true);
        if (a === "pin") newPin(e);
        if (a) closeMenu();
    });
    setTimeout(() => document.addEventListener("click", closeMenu, { once: true }), 0);
}

function newPin(e) {
    const [x, z] = Geo.unpos(e.latlng);
    const f = fixHere();
    const y = f ? f.p[1] : 0;
    const div = el(`<div class="pop"><h4>New pin</h4><input class="note" maxlength="60" placeholder="Note"><div class="acts"><button>Save</button></div></div>`);
    const input = $("input", div);
    const save = () => {
        const list = (S.st.pins[S.mapId] = S.st.pins[S.mapId] || []);
        list.push({ p: [Math.round(x * 100) / 100, Math.round(y * 100) / 100, Math.round(z * 100) / 100], note: input.value.trim() });
        saveState();
        drawPins();
        S.map.closePopup();
    };
    $("button", div).addEventListener("click", save);
    input.addEventListener("keydown", (ev) => ev.key === "Enter" && save());
    L.popup({ maxWidth: 260 }).setLatLng(e.latlng).setContent(div).openOn(S.map);
    setTimeout(() => input.focus(), 30);
}

function drawPins() {
    if (!S.groups.pins) return;
    S.groups.pins.clearLayers();
    S.dimmables = S.dimmables.filter((r) => !r.pin);
    (S.st.pins[S.mapId] || []).forEach((pin, i) => {
        const pop = () => {
            const div = el(`<div class="pop"><h4>${esc(pin.note || "Pin")}</h4><div class="acts"><button data-a="target">Target</button><button data-a="del">Delete</button></div></div>`);
            div.addEventListener("click", (ev) => {
                const a = ev.target.dataset.a;
                if (a === "target") setTarget({ map: S.mapId, p: pin.p, label: pin.note || "Pin" });
                if (a === "del") {
                    S.st.pins[S.mapId].splice(i, 1);
                    saveState();
                    drawPins();
                }
                S.map.closePopup();
            });
            return div;
        };
        const m = addMarker(S.groups.pins, pin.p, "pin", "pin", 22, pop);
        m._dimRef.pin = true;
    });
    if (!OVERLAY) renderLayers();
}

/* ---------- target (the arrow) ---------- */

function setTarget(t, quiet) {
    S.st.target = t;
    saveState();
    renderTarget();
    if (t && S.map && t.map === S.mapId && !OVERLAY && !quiet) {
        const f = fixHere();
        const pts = [Geo.pos(t.p)].concat(f ? [Geo.pos(f.p)] : []);
        if (pts.length > 1) S.map.flyToBounds(L.latLngBounds(pts).pad(0.35), { maxZoom: S.def.maxZoom - 0.5, duration: 0.5 });
        else S.map.flyTo(pts[0], Math.max(S.map.getZoom(), S.def.maxZoom - 1), { duration: 0.5 });
    }
}

function targetInfo() {
    const t = S.st.target;
    if (!t) return null;
    const f = S.fix && (!S.gameMap || S.gameMap === t.map) && Logic.fixCurrent(S.fix, S.raid, Date.now()) ? S.fix : null;
    if (!f) return { t, d: null };
    const d = Geo.dist(f.p, t.p);
    const bear = Geo.bearing(f.p, t.p);
    // with a heading the arrow is relative to where you face; without one it points on the map
    const rot = f.yaw === null || f.yaw === undefined ? (S.def && t.map === S.mapId ? Geo.rotationFor(S.def, bear) : null) : Geo.relative(bear, f.yaw);
    const screen = S.def && t.map === S.mapId ? Geo.rotationFor(S.def, bear) : null;
    return { t, d, dy: t.p[1] - f.p[1], rot, screen };
}

function targetHtml(info) {
    if (!info) return "";
    const { t, d, dy, rot } = info;
    const arrow = rot === null || rot === undefined ? "" : `<span class="arr" style="transform:rotate(${rot}deg)">${GLYPH.arrow}</span>`;
    const h = dy !== undefined && Math.abs(dy) >= 3 ? ` ${dy > 0 ? "▲" : "▼"}${Math.round(Math.abs(dy))}` : "";
    const card = info.screen !== undefined && info.screen !== null ? ` ${["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(info.screen / 45) % 8]}` : "";
    const dist = d === null ? "" : `<b>${Math.round(d)} m${card}${h}</b>`;
    return `${arrow}${dist}<span class="tl">${esc(t.label || "")}</span>`;
}

function renderTarget() {
    const info = targetInfo();
    if (OVERLAY) $("#ovTarget").innerHTML = targetHtml(info);
    else {
        const chip = $("#targetChip");
        chip.innerHTML = info ? targetHtml(info) + '<span class="x" data-clear="1">×</span>' : "";
        chip.style.display = info ? "" : "none";
    }
    if (!S.groups.target) return;
    S.groups.target.clearLayers();
    const t = S.st.target;
    if (!t || t.map !== S.mapId) return;
    L.circleMarker(Geo.pos(t.p), { radius: 13, color: "#cba6f7", weight: 2.5, fill: false, pane: "target", interactive: false, className: "tgt-ring" }).addTo(S.groups.target);
    const f = fixHere();
    if (f) {
        L.polyline([Geo.pos(f.p), Geo.pos(t.p)], { color: "#cba6f7", weight: 2, opacity: 0.8, dashArray: "6 8", pane: "target", interactive: false }).addTo(S.groups.target);
    }
}

// Open marks on the map you are on: objectives of active quests not yet ticked.
function openMarks() {
    if (!S.data) return [];
    return S.data.quests.filter((q) => isOpen(q.task) && !S.st.objs[q.obj]);
}

function cycleTarget() {
    if (!S.data) return;
    if (S.gameMap && S.gameMap !== S.mapId) return toast("Open the map you're on first");
    const cur = S.st.target && S.st.target.obj ? S.st.target : null;
    const f = fixHere();
    const next = Logic.nextTarget(openMarks(), f ? f.p : null, cur);
    if (!next) return toast("No open objectives on this map");
    const t = S.taskById[next.task];
    setTarget({ map: S.mapId, p: next.p, label: t ? t.name : "", task: next.task, obj: next.obj });
}

/* ---------- quests ---------- */

const taskState = (id) => S.quests.states[id] || null;
const isTracked = (id) => !!(S.st.tracked && S.st.tracked[id]) && taskState(id) !== "done" && taskState(id) !== "failed";
// quests whose objectives you are after: the active ones and the ones you track
const isOpen = (id) => taskState(id) === "active" || isTracked(id);

function toggleTrack(id) {
    S.st.tracked = S.st.tracked || {};
    if (S.st.tracked[id]) delete S.st.tracked[id];
    else S.st.tracked[id] = Date.now();
    saveState();
    refreshQuestViews();
    if (S.map) drawLoot();
    buildMapPicker();
    const t = S.taskById[id];
    if (S.st.tracked[id] && t && !onMapTask(t)) showQuestMap(id);
}

// Opens the map a quest's objectives are on (the first with places marked) and shows them.
async function showQuestMap(id) {
    const t = S.taskById[id];
    if (!t || OVERLAY) return;
    if (!onMapTask(t)) {
        const maps = [...new Set(t.objectives.filter((o) => o.placed).flatMap((o) => o.maps || []).concat(t.objectives.flatMap((o) => o.maps || [])))];
        const go = maps.find((m) => S.overview.maps.some((x) => x.id === m && x.key));
        if (!go) return;
        await selectMap(go);
    }
    flyToMarks((q) => q.task === id);
}

// Your level and faction: what you set, else what your quests show.
function profile() {
    const auto = S.overview ? Logic.inferProfile(S.overview.tasks, S.quests.states) : { faction: null, level: null };
    const faction = S.prefs.faction === "Auto" || !S.prefs.faction ? auto.faction || "Any" : S.prefs.faction;
    return { level: S.prefs.level || auto.level, faction, auto };
}

function flagsOk(t) {
    const f = S.prefs.flags;
    if (f.kappa && !t.kappa) return false;
    if (f.lightkeeper && !t.lightkeeper) return false;
    if (f.hereOnly && !onMapTask(t)) return false;
    return Logic.factionOk(t, profile());
}

function passFilter(t, f = S.prefs.questFilter) {
    const st = taskState(t.id);
    if (f === "active") return st === "active";
    if (f === "tracked") return isTracked(t.id);
    if (f === "available") return Logic.available(t, S.quests.states, profile());
    if (S.prefs.hideDone && (st === "done" || st === "failed")) return false;
    if (!S.prefs.spoilers && !st && !Logic.unlocked(t, S.quests.states)) return false;
    return true;
}

const passTrader = (t) => !S.prefs.traders.length || S.prefs.traders.includes(t.trader);

function visibleTasks() {
    if (!S.overview) return [];
    return S.overview.tasks.filter((t) => passFilter(t) && passTrader(t) && flagsOk(t));
}

function onMapTask(t) {
    return t.objectives.some((o) => (o.maps || []).includes(S.mapId)) || (S.data && S.data.quests.some((q) => q.task === t.id));
}

function mapsOf(t) {
    const ids = new Set(t.objectives.flatMap((o) => o.maps || []));
    return [...ids].map((id) => (S.mapById[id] || {}).name).filter(Boolean);
}

function drawQuestMarks() {
    if (!S.map || !S.data) return;
    S.groups.quests.clearLayers();
    S.groups.questItems.clearLayers();
    S.dimmables = S.dimmables.filter((r) => !r.quest);
    const visible = new Set(OVERLAY ? S.overview.tasks.filter((t) => isOpen(t.id)).map((t) => t.id) : visibleTasks().map((t) => t.id));
    for (const id of Object.keys(S.st.tracked || {})) if (isTracked(id)) visible.add(id);
    if (S.selTask) visible.add(S.selTask);
    for (const q of S.data.quests) {
        if (!visible.has(q.task)) continue;
        const ticked = !!S.st.objs[q.obj];
        if (ticked && q.task !== S.selTask) continue;
        const t = S.taskById[q.task];
        if (!t) continue;
        const o = t.objectives.find((x) => x.id === q.obj) || {};
        const isItem = q.kind === "questItem";
        const group = isItem ? S.groups.questItems : S.groups.quests;
        const pop = () => questPopup(t, o, q);
        const zone = isItem ? null : addOutline(group, q.outline, "#fab387", { dash: "5 4", hover: true });
        const m = addMarker(group, q.p, isItem ? "qitem" : "quest", OBJ_GLYPH[q.kind] || "dot", isItem ? 18 : 22, pop, { top: q.top, bottom: q.bottom });
        m._dimRef.quest = true;
        // hovering a quest's point or zone names the quest and the objective there
        if (!OVERLAY) {
            const tip = `<b>${esc(t.name)}</b>${o.text ? `<span>${esc(o.text)}</span>` : ""}`;
            m.bindTooltip(tip, { direction: "top", offset: [0, isItem ? -10 : -12], className: "qtip", opacity: 1 });
            if (zone) zone.bindTooltip(tip, { sticky: true, className: "qtip", opacity: 1 });
        }
        const sel = q.task === S.selTask;
        m.on("add", () => {
            const e = m.getElement() && m.getElement().firstChild;
            if (!e) return;
            e.classList.toggle("hl", sel);
            e.classList.toggle("tracked", isTracked(q.task));
            e.classList.toggle("faded", (!!S.selTask && !sel) || ticked);
        });
    }
    drawRoute();
    if (!OVERLAY) renderLayers();
}

function traderOf(t) {
    return (S.overview.traders || {})[t.trader] || { name: "", image: "" };
}

function rewardsLine(t) {
    const r = t.rewards || {};
    const parts = [];
    if (t.xp) parts.push(`${t.xp.toLocaleString()} XP`);
    for (const [tid, s] of r.standing || []) parts.push(`${((S.overview.traders[tid] || {}).name || "")} ${s > 0 ? "+" : ""}${s}`);
    return parts.join(" · ");
}

function questPopup(t, o, q) {
    const st = taskState(t.id);
    const tr = traderOf(t);
    const ticked = !!S.st.objs[o.id];
    const tracked = isTracked(t.id);
    const item = q.item ? `<div class="key" style="margin:6px 0"><img src="${itemIcon(q.item)}" alt=""><b>${esc(itemName(q.item))}</b></div>` : "";
    const div = el(`<div class="pop"><h4>${esc(t.name)}</h4><div class="sub">${esc(tr.name)}${st ? " · " + st : ""}${rewardsLine(t) ? " · " + esc(rewardsLine(t)) : ""}</div>${item}<div>${esc(o.text || "")}</div>
      <div class="acts"><button data-a="target">Target</button>${st === "active" || tracked ? `<button data-a="tick">${ticked ? "Not done" : "Objective done"}</button>` : ""}${
          st !== "done" && st !== "failed" ? `<button data-a="${tracked ? "untrack" : "track"}">${tracked ? "Untrack" : "Track"}</button>` : ""
      }${st === "done" ? "" : '<button data-a="done">Quest done</button>'}${st === "active" || st === "done" ? "" : '<button data-a="active">Active</button>'}${t.wiki ? '<button data-a="wiki">Wiki</button>' : ""}</div></div>`);
    div.addEventListener("click", (ev) => {
        const a = ev.target.dataset.a;
        if (!a) return;
        if (a === "wiki") send({ cmd: "open", url: t.wiki });
        else if (a === "track" || a === "untrack") toggleTrack(t.id);
        else if (a === "target") setTarget({ map: S.mapId, p: q.p, label: t.name, task: t.id, obj: o.id });
        else if (a === "tick") tickObjective(o.id);
        else setQuest(t.id, a);
        S.map.closePopup();
    });
    return div;
}

// What the game's Tasks screen showed: [{ id, n, done }]. Only a running quest's objective
// takes it; a full count or the game's tick ticks it, a tick is never taken away by a read.
function onProgressRead(list) {
    if (OVERLAY || !S.overview || !Array.isArray(list)) return;
    const names = [];
    for (const r of list) {
        const t = S.overview.tasks.find((x) => S.quests.states[x.id] === "active" && x.objectives.some((o) => o.id === r.id));
        const o = t && t.objectives.find((x) => x.id === r.id);
        if (!o) continue;
        const n = Number.isFinite(r.n) ? r.n : null;
        const done = !!r.done || (n !== null && n >= (o.count || 1));
        const sameCount = n === null || (S.st.prog[o.id] || 0) === n;
        if (sameCount && (!done || S.st.objs[o.id])) continue;
        if (n !== null) {
            if (n > 0) S.st.prog[o.id] = n;
            else delete S.st.prog[o.id];
        }
        if (done) S.st.objs[o.id] = 1;
        names.push(n !== null ? `${t.name} ${n}/${o.count}` : `Done: ${o.text}`);
    }
    if (!names.length) return;
    saveState();
    refreshQuestViews();
    toast(names.join(" · "));
}

// Click counts one up, right-click one down; the last one ticks the objective.
function countObjective(id, max, d) {
    const n = Math.max(0, Math.min(max, (S.st.prog[id] || 0) + d));
    if (n) S.st.prog[id] = n;
    else delete S.st.prog[id];
    if (n >= max) return tickObjective(id);
    saveState();
    refreshQuestViews();
}

function tickObjective(id) {
    if (S.st.objs[id]) delete S.st.objs[id];
    else S.st.objs[id] = 1;
    if (S.st.target && S.st.target.obj === id && S.st.objs[id]) S.st.target = null;
    saveState();
    refreshQuestViews();
}

function setQuest(id, state) {
    send({ cmd: "setQuest", mode: S.mode, id, state });
}

function renderTraders() {
    if (OVERLAY || !S.overview) return;
    const box = $("#traderChips");
    const used = new Set(S.overview.tasks.map((t) => t.trader));
    const traders = Object.entries(S.overview.traders).filter(([id]) => used.has(id));
    box.innerHTML = traders
        .map(([id, t]) => {
            const on = S.prefs.traders.includes(id);
            const n = S.overview.tasks.filter((q) => q.trader === id && taskState(q.id) === "active").length;
            return `<button data-id="${id}" class="${on ? "on" : S.prefs.traders.length ? "dim" : ""}" aria-label="${esc(t.name)}" title="${esc(t.name)}${n ? ` (${n} active)` : ""}"><img src="${esc(t.image || "")}" alt="">${on ? `<span>${esc(t.name)}</span>` : ""}${n ? `<i>${n}</i>` : ""}</button>`;
        })
        .join("");
}

function renderNextRaid() {
    const box = $("#nextRaid");
    if (!box || OVERLAY || !S.overview) return;
    if (S.prefs.questFilter !== "active" && S.prefs.questFilter !== "tracked") {
        box.innerHTML = "";
        return;
    }
    const ranked = Logic.rankMaps(S.overview, trackedStates(), S.st, profile()).slice(0, 3);
    if (!ranked.length) {
        box.innerHTML = "";
        return;
    }
    box.innerHTML = `<div class="nr-card"><div class="nr-head"><span>Next raid</span><span>${ranked[0].quests} quest${ranked[0].quests === 1 ? "" : "s"}</span></div>${ranked
        .map((m) => {
            const bring = m.bring
                .slice(0, 5)
                .map((id) => `<img src="${itemIcon(id)}" alt="" title="${esc(itemName(id))}">`)
                .join("");
            return `<div class="nr-row ${m.id === S.mapId ? "here" : ""}" data-go-map="${m.id}"><span class="nr-name">${esc(m.name)}</span>${
                bring ? `<span class="nr-bring">${bring}</span>` : ""
            }<span class="nr-meta"><b>${m.quests}Q</b> · ${m.objs} obj${m.kappa ? ` · K${m.kappa}` : ""}</span></div>`;
        })
        .join("")}</div>`;
}

function nearestMark(taskId, objId) {
    const f = fixHere();
    let best = null;
    for (const q of (S.data && S.data.quests) || []) {
        if (q.task !== taskId || q.obj !== objId) continue;
        const d = f ? Geo.dist(f.p, q.p) : 0;
        if (!best || d < best.d) best = { q, d };
    }
    return best;
}

function renderQuests() {
    if (!S.overview || OVERLAY) return;
    for (const b of $$("#questFilter button")) {
        const f = b.dataset.f;
        b.classList.toggle("on", f === S.prefs.questFilter);
        $("b", b).textContent = S.overview.tasks.filter((t) => passFilter(t, f) && passTrader(t) && flagsOk(t)).length;
    }
    for (const b of $$("#questFlags button")) {
        b.classList.toggle("on", !!S.prefs.flags[b.dataset.flag]);
        if (b.dataset.flag !== "hereOnly") b.style.display = S.overview.tasks.some((t) => t[b.dataset.flag]) ? "" : "none";
    }
    $("#questSort").value = S.prefs.sort;
    const query = $("#questSearch").value.trim().toLowerCase();
    let tasks = visibleTasks();
    if (query) {
        tasks = tasks.filter(
            (t) =>
                t.name.toLowerCase().includes(query) ||
                t.objectives.some((o) => (o.text || "").toLowerCase().includes(query) || (o.items || []).some((i) => itemName(i).toLowerCase().includes(query))),
        );
    }
    const list = $("#questList");
    if (!tasks.length) {
        const f = S.prefs.questFilter;
        list.innerHTML = `<div class="empty">${f === "active" ? "No active quests" : f === "tracked" ? "No tracked quests" : "No matches"}</div>`;
        return;
    }
    const rank = { active: 0, null: 1, done: 2, failed: 3 };
    const byStatus = (a, b) => (rank[taskState(a.id)] ?? 1) - (rank[taskState(b.id)] ?? 1) || (a.minLevel || 0) - (b.minLevel || 0) || a.name.localeCompare(b.name);
    const mapName = S.data ? S.data.name : "";
    const sort = S.prefs.sort;
    const groupOf = (t) => {
        if (sort === "map") return mapsOf(t)[0] || "Any map";
        if (sort === "trader") return traderOf(t).name;
        if (sort === "level") return t.minLevel ? `Level ${Math.floor((t.minLevel - 1) / 10) * 10 + 1}–${Math.floor((t.minLevel - 1) / 10) * 10 + 10}` : "Any level";
        return onMapTask(t) ? `On ${mapName}` : "Other maps";
    };
    const groups = new Map();
    for (const t of tasks) {
        const g = groupOf(t);
        if (!groups.has(g)) groups.set(g, []);
        groups.get(g).push(t);
    }
    let keys = [...groups.keys()];
    if (sort === "status") keys.sort((a, b) => (a === "Other maps") - (b === "Other maps"));
    else if (sort === "level") keys.sort((a, b) => (parseInt(a.slice(6)) || 0) - (parseInt(b.slice(6)) || 0));
    else keys.sort((a, b) => a.localeCompare(b));
    list.innerHTML = keys
        .map((k) => {
            const ts = groups.get(k).sort(sort === "level" ? (a, b) => (a.minLevel || 0) - (b.minLevel || 0) || byStatus(a, b) : byStatus);
            return `<div class="qhead">${esc(k)} · ${ts.length}</div>` + ts.slice(0, 200).map((t) => questCard(t, onMapTask(t))).join("");
        })
        .join("");
}

const cmp = { ">=": "≥", "<=": "≤", ">": ">", "<": "<", "=": "=" };
const hour = (h) => `${String(h).padStart(2, "0")}:00`;

// The conditions of an objective as short facts: who, where, with what, wearing what, when.
function condHtml(o) {
    const c = o.cond || {};
    const out = [];
    const names = (ids, n = 2) => {
        const list = ids.map((id) => itemShort(id) || itemName(id));
        return list.slice(0, n).join(", ") + (list.length > n ? ` +${list.length - n}` : "");
    };
    if (c.targets) out.push(c.targets.join(" or "));
    if (c.parts) out.push(c.parts.join(", "));
    if (c.distance) out.push(`${cmp[c.distance[0]] || ""} ${c.distance[1]} m`);
    if (c.weapons) out.push(`With ${names(c.weapons)}`);
    if (c.mods) out.push(`Mods ${names(c.mods)}`);
    if (c.wearing) out.push(`Wearing ${c.wearing.slice(0, 2).join(" or ")}${c.wearing.length > 2 ? ` +${c.wearing.length - 2}` : ""}`);
    if (c.notWearing) out.push(`Not wearing ${c.notWearing.slice(0, 2).join(", ")}${c.notWearing.length > 2 ? ` +${c.notWearing.length - 2}` : ""}`);
    if (c.hours) out.push(`${hour(c.hours[0])}–${hour(c.hours[1])}`);
    if (c.exitStatus) out.push(c.exitStatus.join(" or "));
    if (c.exitName) out.push(`Via ${c.exitName}`);
    if (c.effects_you) out.push(`While ${c.effects_you.join(", ")}`);
    if (c.effects_enemy) out.push(`Enemy ${c.effects_enemy.join(", ")}`);
    if (c.skill) out.push(`${c.skill[0]} ${c.skill[1]}`);
    if (c.trader) out.push(`${(S.overview.traders[c.trader[0]] || {}).name || ""} ${c.trader[1] < 1 ? c.trader[1] : "LL" + c.trader[1]}`);
    if (c.task) out.push(`${(S.taskById[c.task[0]] || {}).name || "Quest"} ${(c.task[1] || []).join("/")}`);
    if (c.dogTag) out.push(`Dogtag ${c.dogTag}+`);
    if (c.durability) out.push(`Durability ${c.durability[0]}–${c.durability[1]}%`);
    if (c.item) out.push(itemName(c.item));
    const keys = (c.keys || []).map((id) => `<img class="oi" src="${itemIcon(id)}" alt="" data-item="${id}">`).join("");
    if (!out.length && !keys) return "";
    return `<div class="cond">${keys}${out.map((x) => `<span>${esc(x)}</span>`).join("")}</div>`;
}

function objRow(t, o, active) {
    const mk = nearestMark(t.id, o.id);
    const ticked = !!S.st.objs[o.id];
    const away = !mk && (o.maps || []).length && !(o.maps || []).includes(S.mapId);
    const g = GLYPH[OBJ_GLYPH[o.type] || "dot"];
    const f = fixHere();
    const go = mk ? `<button class="go" data-obj="${o.id}" data-task="${t.id}">${f ? `${Math.round(mk.d)} m` : "Show"}</button>` : "";
    const items = (o.items || []).length && /giveItem|findItem|plantItem/.test(o.type)
        ? `<img class="oi" src="${itemIcon(o.items[0])}" alt="" data-item="${o.items[0]}">`
        : o.markerItem ? `<img class="oi" src="${itemIcon(o.markerItem)}" alt="" data-item="${o.markerItem}">` : "";
    const tick = active ? `<button class="tick ${ticked ? "on" : ""}" data-tick="${o.id}">${ticked ? GLYPH.check : ""}</button>` : `<span class="k">${g}</span>`;
    const n = o.count || 1;
    const counter = active && n > 1 && !ticked ? `<button class="count" data-count="${o.id}" data-max="${n}">${S.st.prog[o.id] || 0}/${n}</button>` : "";
    return `<div class="obj ${mk ? "here" : away ? "away" : ""} ${ticked ? "ticked" : ""}">${tick}${items}<span class="t">${esc(o.text)}${o.fir ? ' <span class="fir">FIR</span>' : ""}${
        o.optional ? ' <span class="opt">optional</span>' : ""
    }${condHtml(o)}</span>${counter}${go}</div>`;
}

// What a quest takes: items to hand in, to bring into the raid, and keys; each opens its item.
function questItemsHtml(t) {
    const q = Logic.questItems(t, S.st.objs);
    const chip = (e) =>
        `<button data-item="${e.id}"${e.optional ? ' class="opt"' : ""}><img src="${itemIcon(e.id)}" alt="">${e.n > 1 ? e.n.toLocaleString() + " × " : ""}${esc(itemShort(e.id) || itemName(e.id))}${
            e.fir ? ' <span class="fir">FIR</span>' : ""
        }${e.more ? ` <span class="more">or ${e.more} more</span>` : ""}</button>`;
    const row = (label, list) => (list.length ? `<div class="qi"><span class="dl">${label}</span><div class="chips">${list.map(chip).join("")}</div></div>` : "");
    const html = row("Hand in", q.handIn) + row("Find", q.find) + row("Bring", q.bring) + row("Keys", q.keys.map((id) => ({ id, n: 1 })));
    return html ? `<div class="qitems">${html}</div>` : "";
}

function questCard(t, onMap) {
    const st = taskState(t.id);
    const tr = traderOf(t);
    const active = st === "active";
    const tracked = isTracked(t.id);
    const pill = st ? `<span class="pill ${st}">${st === "active" ? "Active" : st === "done" ? "Done" : "Failed"}</span>` : Logic.unlocked(t, S.quests.states) ? `<span class="pill avail">Available</span>` : `<span class="pill locked">Locked</span>`;
    const tags = [tr.name, t.minLevel ? `Lv ${t.minLevel}` : "", t.kappa ? "Kappa" : "", t.lightkeeper ? "Lightkeeper" : "", t.faction && t.faction !== "Any" ? t.faction : ""].filter(Boolean).join(" · ");
    const sel = S.selTask === t.id;
    let body = "";
    if (onMap || sel || active || tracked) {
        const done = t.objectives.filter((o) => S.st.objs[o.id]).length;
        const prog = active && done ? `<div class="prog"><i style="width:${(100 * done) / t.objectives.length}%"></i></div>` : "";
        body = prog + questItemsHtml(t) + `<div class="objs">${t.objectives.map((o) => objRow(t, o, active || tracked)).join("")}</div>`;
        if (!onMap && !sel) body += `<div class="obj away"><span>${esc(mapsOf(t).join(", "))}</span></div>`;
    } else {
        const maps = mapsOf(t);
        if (maps.length) body = `<div class="obj away"><span>${esc(maps.join(", "))}</span></div>`;
    }
    if (sel) body += questDetail(t);
    const star = st === "done" || st === "failed" ? "" : `<button class="star ${tracked ? "on" : ""}" data-track="${t.id}" title="${tracked ? "Stop tracking" : "Track quest"}">${tracked ? "★" : "☆"}</button>`;
    const hasMap = t.objectives.some((o) => (o.maps || []).length);
    const jump = hasMap ? `<button class="qjump" data-qmap="${t.id}" title="Show on map">↗</button>` : "";
    return `<div class="quest ${sel ? "sel" : ""} ${st || ""} ${tracked ? "tracked" : ""}" data-id="${t.id}">
      <div class="top"><img src="${esc(tr.image || "")}" alt=""><div class="name">${esc(t.name)}<small class="${levelClass(t)}">${esc(tags)}</small></div>${pill}${jump}${star}<button class="more" data-menu="${t.id}" title="Actions">⋯</button></div>${body}</div>`;
}

// Like Questie's level colours: red above your level, yellow at it, grey far below.
function levelClass(t) {
    const me = profile().level;
    if (!me || !t.minLevel || taskState(t.id)) return "";
    if (t.minLevel > me) return "lv-high";
    if (t.minLevel >= me - 2) return "lv-even";
    if (t.minLevel < me - 15) return "lv-low";
    return "";
}

function questDetail(t) {
    const out = [];
    if (t.image) out.push(`<img class="qimg" src="${esc(t.image)}" alt="" loading="lazy">`);
    if ((t.start || []).length) {
        out.push(`<div class="dh">You get at the start</div><div class="chips">${t.start
            .map(([id, n]) => `<button data-item="${id}"><img src="${itemIcon(id)}" alt="">${n > 1 ? n.toLocaleString() + " " : ""}${esc(itemShort(id))}</button>`)
            .join("")}</div>`);
    }
    if ((t.fail || []).length) {
        out.push(
            `<div class="dh">Fails if</div>` +
                t.fail
                    .map((f) => {
                        const q = f.task && S.taskById[f.task];
                        return `<div class="dl warn">${q ? `<button class="link" data-quest="${q.id}">${esc(q.name)}</button> is ${esc((f.status || []).join("/"))}` : esc(f.text)}</div>`;
                    })
                    .join(""),
        );
    }
    if (t.delay > 0) out.push(`<div class="dl">Opens ${t.delay >= 3600 ? Math.round(t.delay / 3600) + " h" : Math.round(t.delay / 60) + " min"} after the quests before it</div>`);
    const req = (t.requires || []).map((id) => S.taskById[id]).filter(Boolean);
    if (req.length) {
        out.push(`<div class="dh">Needs</div><div class="links">${req.map((r) => `<button data-quest="${r.id}" class="${taskState(r.id) || ""}">${esc(r.name)}</button>`).join("")}</div>`);
    }
    const lv = (t.traderRequirements || []).filter((r) => r.requirementType === "level" || r.requirementType === "loyaltyLevel");
    if (lv.length) out.push(`<div class="dl">${lv.map((r) => `${esc((S.overview.traders[r.trader] || {}).name || "")} LL${r.value}`).join(" · ")}</div>`);
    const r = t.rewards || {};
    const line = rewardsLine(t);
    const items = (r.items || []).map(([id, n]) => `<button data-item="${id}"><img src="${itemIcon(id)}" alt="">${n > 1 ? n.toLocaleString() + " " : ""}${esc(itemShort(id))}</button>`).join("");
    const skills = (r.skills || []).map(([n, l]) => `${esc(n)} +${l}`).join(" · ");
    const unlocks = (r.unlocks || []).map(([id]) => `<button data-item="${id}"><img src="${itemIcon(id)}" alt="">${esc(itemShort(id))}</button>`).join("");
    if (line || items || skills || unlocks) {
        out.push(`<div class="dh">Rewards</div>${line ? `<div class="dl">${esc(line)}</div>` : ""}${skills ? `<div class="dl">${skills}</div>` : ""}${items ? `<div class="chips">${items}</div>` : ""}${
            unlocks ? `<div class="dl">Unlocks</div><div class="chips">${unlocks}</div>` : ""
        }`);
    }
    const next = Logic.leadsTo(S.overview.tasks, t.id);
    if (next.length) out.push(`<div class="dh">Leads to</div><div class="links">${next.map((n) => `<button data-quest="${n.id}" class="${taskState(n.id) || ""}">${esc(n.name)}</button>`).join("")}</div>`);
    if (t.wiki) out.push(`<div class="acts"><button data-wiki="${esc(t.wiki)}">Wiki</button></div>`);
    return `<div class="detail">${out.join("")}</div>`;
}

function selectTask(id, keep) {
    S.selTask = keep ? id : S.selTask === id ? null : id;
    drawQuestMarks();
    renderQuests();
    if (S.selTask) {
        const t = S.taskById[id];
        if (t && onMapTask(t)) flyToMarks((q) => q.task === id);
        const card = $(`.quest[data-id="${id}"]`);
        if (card) card.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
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
        st !== "failed" && st && ["failed", "Mark failed"],
        st && ["todo", "Not started"],
        manual && ["reset", "Use game's state"],
        st !== "done" && st !== "failed" && [isTracked(id) ? "untrack" : "track", isTracked(id) ? "Stop tracking" : "Track"],
        ["map", "Show on map"],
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
        else if (a === "track" || a === "untrack") toggleTrack(id);
        else if (a === "map") showQuestMap(id);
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
    const f = fixHere();
    if (!f || !S.data) return "";
    const list = S.data.extracts
        .filter((e) => e.faction !== "scav")
        .map((e) => ({ e, d: Geo.dist(e.p, f.p) }))
        .sort((a, b) => a.d - b.d)
        .slice(0, 3);
    return list.map(({ e, d }) => `<div>${esc(e.name)} · ${Math.round(d)} m</div>`).join("");
}

function drawPlayer() {
    if (!S.map) return;
    const g = S.groups.playerLayer;
    g.clearLayers();
    S.player = null;
    const f = fixHere();
    if (!f) return;
    const raid = S.trail.filter((pt) => pt.at >= f.at - 45 * 60 * 1000);
    if (raid.length > 1) {
        L.polyline(raid.map((pt) => Geo.pos(pt.p)), { color: "#cba6f7", weight: 2.5, opacity: 0.55, dashArray: "2 7", lineCap: "round", pane: "player", interactive: false }).addTo(g);
        for (const pt of raid.slice(0, -1)) L.circleMarker(Geo.pos(pt.p), { radius: 3, color: "#cba6f7", weight: 0, fillOpacity: 0.55, pane: "player", interactive: false }).addTo(g);
    }
    const rot = f.yaw === null || f.yaw === undefined ? null : Geo.rotationFor(S.def, f.yaw);
    const old = Date.now() - f.at > 10 * 60 * 1000;
    S.player = L.marker(Geo.pos(f.p), { icon: playerIcon(rot, old), pane: "player", keyboard: false, zIndexOffset: 1000 });
    if (!OVERLAY) S.player.bindPopup(() => `<div class="pop"><h4>You</h4><div class="sub">Height ${f.p[1].toFixed(1)} m${floorName() ? " · " + esc(floorName()) : ""}</div>${nearestExtracts()}</div>`);
    S.player.addTo(g);
}

/* ---------- floors ---------- */

function activeFloor() {
    if (!S.def) return null;
    if (S.floor === "auto") return fixHere() ? Geo.floorOf(S.def, S.fix.p[0], S.fix.p[1], S.fix.p[2]) : null;
    return S.floor === "ground" ? null : S.floor;
}
const floorName = () => activeFloor();

function renderFloors() {
    const box = $("#floors");
    const layers = (S.def && S.def.layers) || [];
    if (!layers.length || OVERLAY) {
        box.innerHTML = "";
        return;
    }
    const f = fixHere();
    const here = f ? Geo.floorOf(S.def, f.p[0], f.p[1], f.p[2]) : undefined;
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
    if (!ref || !S.def) return;
    if (ref.dot) return styleDot(ref);
    if (!(S.def.layers || []).length) return;
    const on = Geo.floorOf(S.def, ref.x, ref.y, ref.z, ref.top, ref.bottom) === (S.currentFloor ?? null);
    const e = ref.layer.getElement && ref.layer.getElement();
    if (e && e.firstChild) e.firstChild.classList.toggle("off-level", !on);
}

/* ---------- layers + loot search ---------- */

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
    if (OVERLAY) return;
    const box = $("#layerList");
    box.innerHTML = LAYERS.map(([k, label, color]) => {
        const on = S.prefs.layers[k];
        const n = layerCount(k);
        if (!n && k !== "quests" && k !== "questItems" && k !== "pins") return "";
        return `<label class="layer ${on ? "" : "off"}" data-k="${k}"><span class="sw" style="background:${color}"></span><span class="n">${label}</span><span class="c">${n}</span><input type="checkbox" ${on ? "checked" : ""}></label>`;
    }).join("");
    const style = $("#styleRow");
    if (S.def && S.def.svgPath && S.def.tilePath) {
        style.style.display = "";
        style.innerHTML = `<button data-style="svg" class="${S.prefs.style !== "tile" ? "on" : ""}">Drawn</button><button data-style="tile" class="${S.prefs.style === "tile" ? "on" : ""}">Satellite</button>`;
    } else style.style.display = "none";
    renderClearedCount();
    renderMapInfo();
    renderPlan();
    renderValuables();
    renderBosses();
    renderKeys();
    renderExtracts();
    renderLootControls();
}

function renderClearedCount() {
    $("#clearedCount").textContent = Object.keys(S.st.cleared[S.mapId] || {}).length;
}

function renderExtracts() {
    const box = $("#extractList");
    if (!box || !S.data) return;
    const f = fixHere();
    const scav = S.prefs.layers.extScav;
    const list = S.data.extracts
        .filter((e) => e.faction !== "scav" || scav)
        .map((e) => ({ e, d: f ? Geo.dist(f.p, e.p) : null }))
        .sort((a, b) => (a.d ?? 0) - (b.d ?? 0) || a.e.name.localeCompare(b.e.name));
    const cls = (e) => (e.faction === "pmc" ? "pmc" : e.faction === "scav" ? "scav" : "shared");
    const tgt = S.st.target;
    box.innerHTML = list.length
        ? `<div class="dh">Extracts · ${list.length}</div>` +
          list
              .map(({ e, d }) => {
                  const need = e.faction === "scav" ? "Scav only" : extractNeeds(e).join(" · ") || "Open";
                  const on = tgt && tgt.p[0] === e.p[0] && tgt.p[2] === e.p[2];
                  return `<div class="xrow ${on ? "on" : ""}" data-x="${S.data.extracts.indexOf(e)}"><span class="xd ${cls(e)}"></span><div class="nn"><span>${esc(e.name)}</span>${need ? `<small>${esc(need)}</small>` : ""}</div>${d !== null ? `<b>${Math.round(d)} m</b>` : ""}</div>`;
              })
              .join("")
        : "";
}

function renderLootControls() {
    const v = S.prefs.lootMin || 0;
    $("#lootValue").innerHTML = [[0, "All loot"], [-1, "Needed"], [30000, "30k+"], [100000, "100k+"]].map(([n, l]) => `<button data-min="${n}" class="${v === n ? "on" : ""}">${l}</button>`).join("");
    const counts = new Map();
    for (const c of (S.data && S.data.containers) || []) counts.set(c.name, (counts.get(c.name) || 0) + 1);
    const picked = S.prefs.containerTypes || [];
    $("#containerTypes").innerHTML = S.prefs.layers.containers
        ? [...counts.entries()]
              .sort((a, b) => b[1] - a[1])
              .map(([n, c]) => `<button data-ct="${esc(n)}" class="${picked.includes(n) ? "on" : picked.length ? "dim" : ""}">${esc(n)} <b>${c}</b></button>`)
              .join("")
        : "";
}

function renderKeys() {
    const box = $("#keyList");
    const locks = (S.data && S.data.locks) || [];
    const need = new Set();
    for (const t of (S.overview && S.overview.tasks) || []) {
        if (taskState(t.id) !== "active") continue;
        for (const k of t.keys || []) for (const id of k.keys || []) need.add(id);
    }
    const byKey = new Map();
    for (const l of locks) byKey.set(l.key, (byKey.get(l.key) || 0) + 1);
    const keys = [...byKey.keys()].sort((a, b) => need.has(b) - need.has(a) || (itemPrice(b) || 0) - (itemPrice(a) || 0));
    box.innerHTML = keys.length
        ? `<div class="dh">Keys · ${keys.length}</div>` +
          keys.map((id) => `<div class="nrow ${need.has(id) ? "need" : ""}" data-item="${id}"><img src="${itemIcon(id)}" alt="" loading="lazy"><div class="nn"><span>${esc(itemName(id))}</span><small>${need.has(id) ? "Active quest · " : ""}${byKey.get(id)} lock${byKey.get(id) > 1 ? "s" : ""}</small></div><span class="money">${rub(itemPrice(id))}</span></div>`).join("")
        : "";
}

function escortText(b) {
    return (b.escorts || []).map(([n, lo, hi]) => `${lo === hi ? lo : `${lo}–${hi}`}× ${n}`).join(", ");
}

function renderBosses() {
    const box = $("#bossList");
    const bosses = (S.data && S.data.bosses) || [];
    box.innerHTML = bosses.length
        ? `<div class="dh">Bosses</div>` +
          bosses
              .map(
                  (b) => `<div class="boss"><img src="${esc(b.portrait || "")}" alt=""><div class="nn"><span>${esc(b.name)}</span><small>${esc(escortText(b) || "Alone")}${
                      b.time > 0 ? ` · after ${Math.round(b.time / 60)} min` : ""
                  }</small></div><b>${Math.round((b.chance || 0) * 100)}%</b></div>`,
              )
              .join("")
        : "";
}

// The raid plan: this map's open objectives in 2-opt walking order from where you are, plus
// the nearest open PMC extract after the final stop.
function raidPlan() {
    if (!S.data) return { stops: [], total: 0, exit: null };
    const f = fixHere();
    const required = openMarks().filter((q) => {
        const t = S.taskById[q.task];
        const o = t && t.objectives.find((x) => x.id === q.obj);
        return o && !o.optional;
    });
    const openExits = S.data.extracts.filter((e) => e.faction !== "scav" && !extractNeeds(e).length);
    const exits = openExits.length ? openExits : S.data.extracts.filter((e) => e.faction !== "scav");
    return Logic.route(required, f ? f.p : null, exits);
}

function drawRoute() {
    const g = S.groups && S.groups.route;
    if (!g) return;
    g.clearLayers();
    const { stops, exit } = raidPlan();
    if (!stops.length) return;
    const f = fixHere();
    const pts = (f ? [f.p] : []).concat(stops.map((s) => s.p)).map((p) => Geo.pos(p));
    if (pts.length > 1) L.polyline(pts, { color: "#cba6f7", weight: 2.5, opacity: 0.55, pane: "zones", interactive: false }).addTo(g);
    if (exit) {
        const tail = [Geo.pos(stops[stops.length - 1].p), Geo.pos(exit.p)];
        L.polyline(tail, { color: "#a6e3a1", weight: 2.2, opacity: 0.65, dashArray: "6 6", pane: "zones", interactive: false }).addTo(g);
    }
    stops.forEach((s, i) => {
        const icon = L.divIcon({ className: "", html: `<div class="rnum">${i + 1}</div>`, iconSize: [18, 18], iconAnchor: [9, 26] });
        L.marker(Geo.pos(s.p), { icon, pane: "target", interactive: false, keyboard: false }).addTo(g);
    });
}

function renderPlan() {
    const box = $("#raidPlan");
    if (!box) return;
    const { stops, total, exit } = raidPlan();
    if (!stops.length) return (box.innerHTML = "");
    const tgt = S.st.target;
    // what to take in for the quests on this route: items to plant or mark, and keys
    const bring = new Set();
    for (const s of stops) {
        const t = S.taskById[s.task];
        const o = t && t.objectives.find((x) => x.id === s.obj);
        if (!o) continue;
        if (o.type === "mark" && o.markerItem) bring.add(o.markerItem);
        if (o.type === "plantItem" && o.items && o.items[0]) bring.add(o.items[0]);
        for (const k of (o.cond && o.cond.keys) || []) bring.add(k);
        for (const k of t.keys || []) if (k.map === S.mapId) for (const id of k.keys || []) bring.add(id);
    }
    const chips = [...bring].map((id) => `<button data-item="${id}"><img src="${itemIcon(id)}" alt="">${esc(itemShort(id) || itemName(id))}</button>`).join("");
    const fullDist = total + (exit ? exit.leg : 0);
    const fmtD = (d) => (d >= 1000 ? (d / 1000).toFixed(1) + " km" : Math.round(d) + " m");
    const exitRow = exit
        ? `<div class="prow exit ${tgt && tgt.exit && tgt.p[0] === exit.p[0] && tgt.p[2] === exit.p[2] ? "on" : ""}" data-exit="1"><span class="rnum">E</span><div class="nn"><span>${esc(exit.name)}</span><small>Nearest open extract</small></div><b>${Math.round(exit.leg)} m</b></div>`
        : "";
    box.innerHTML =
        `<div class="dh">Raid plan · ${stops.length}${fullDist >= 1 ? " · " + fmtD(fullDist) : ""}</div>` +
        (chips ? `<div class="dl">Bring</div><div class="chips">${chips}</div>` : "") +
        stops
            .map((s, i) => {
                const t = S.taskById[s.task] || {};
                const o = (t.objectives || []).find((x) => x.id === s.obj) || {};
                const on = tgt && tgt.obj === s.obj;
                return `<div class="prow ${on ? "on" : ""}" data-stop="${i}"><span class="rnum">${i + 1}</span><div class="nn"><span>${esc(o.text || "")}</span><small>${esc(t.name || "")}</small></div>${
                    s.leg !== null ? `<b>${Math.round(s.leg)} m</b>` : ""
                }</div>`;
            })
            .join("") +
        exitRow;
    box.onclick = (e) => {
        const it = e.target.closest("[data-item]");
        if (it) return openItem(it.dataset.item);
        if (e.target.closest("[data-exit]")) {
            const ex = raidPlan().exit;
            if (ex) setTarget({ map: S.mapId, p: ex.p, label: ex.name, exit: true });
            renderPlan();
            return;
        }
        const r = e.target.closest("[data-stop]");
        if (!r) return;
        const s = raidPlan().stops[Number(r.dataset.stop)];
        if (!s) return;
        const t = S.taskById[s.task];
        setTarget({ map: S.mapId, p: s.p, label: t ? t.name : "", task: s.task, obj: s.obj });
        renderPlan();
    };
}

function renderMapInfo() {
    const box = $("#mapInfo");
    const i = S.data && S.data.info;
    if (!i) return (box.innerHTML = "");
    const facts = [
        i.players ? `${i.players} players` : "",
        i.duration ? `${i.duration} min` : "",
        i.minLevel > 0 || (i.maxLevel && i.maxLevel < 79) ? `Level ${i.minLevel || 1}–${i.maxLevel}` : "",
    ].filter(Boolean);
    const keys = (i.accessKeys || []).map((id) => `<button data-item="${id}"><img src="${itemIcon(id)}" alt="">${esc(itemShort(id) || itemName(id))}</button>`).join("");
    box.innerHTML = `<div class="mapcard"><div class="top"><b>${esc(S.data.name)}</b><small>${esc(facts.join(" · "))}</small></div>${
        keys ? `<div class="dl">Needs to enter</div><div class="chips">${keys}</div>` : ""
    }${i.description ? `<p class="desc">${esc(i.description)}</p>` : ""}</div>`;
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
    if (OVERLAY) return;
    const q = S.itemQuery.trim().toLowerCase();
    const box = $("#itemHits");
    if (S.groups.hits) S.groups.hits.clearLayers();
    S.dimmables = S.dimmables.filter((r) => !r.hit);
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
        box.innerHTML = `<div class="empty">No loose spawns</div>`;
        return;
    }
    const pick = S.itemPick && byItem.has(S.itemPick) ? S.itemPick : null;
    box.innerHTML = hits
        .slice(0, 30)
        .map(([id, spots]) => `<div class="hit ${pick === id ? "on" : ""}" data-item="${id}"><img src="${itemIcon(id)}" alt=""><span>${esc(itemName(id))}</span><b>${spots.length}</b></div>`)
        .join("");
    const spots = new Set(pick ? byItem.get(pick) : hits.flatMap(([, s]) => s));
    for (const l of spots) {
        const m = addMarker(S.groups.hits, l.p, "hit", "dot", 14, () => lootPopup(l));
        m._dimRef.hit = true;
    }
}

function fitHits() {
    const pts = [];
    S.groups.hits.eachLayer((l) => pts.push(l.getLatLng()));
    if (pts.length && S.map) S.map.flyToBounds(L.latLngBounds(pts).pad(0.25), { maxZoom: S.def.maxZoom - 0.5, duration: 0.5 });
}

/* ---------- items tab ---------- */

let lookupTimer = null;
function onLookup() {
    clearTimeout(lookupTimer);
    const q = $("#itemLookup").value.trim();
    if (q.length < 2) {
        $("#lookupResults").innerHTML = "";
        if (!q) {
            S.item = null;
            $("#itemDetail").innerHTML = "";
            $("#neededBox").style.display = "";
        }
        return;
    }
    lookupTimer = setTimeout(async () => {
        const r = await fetch(apiUrl("search", `&q=${encodeURIComponent(q)}`)).then((x) => x.json()).catch(() => []);
        if ($("#itemLookup").value.trim() !== q) return;
        $("#lookupResults").innerHTML = (r || []).length
            ? r.map((i) => `<div class="hit" data-item="${i.id}"><img src="${itemIcon(i.id)}" alt="" loading="lazy"><span>${esc(i.name)}</span></div>`).join("")
            : `<div class="empty">No items</div>`;
    }, 180);
}

async function openItem(id) {
    if (OVERLAY) return;
    if (S.map) S.map.closePopup();
    S.prefs.panel = true;
    applyPrefsToUI();
    showTab("items");
    savePrefs();
    $("#lookupResults").innerHTML = "";
    $("#neededBox").style.display = "none";
    $("#itemDetail").innerHTML = `<div class="empty">Loading…</div>`;
    const seq = ++S.itemSeq;
    const it = await fetch(apiUrl("item", `&id=${encodeURIComponent(id)}`)).then((r) => r.json()).catch(() => null);
    if (S.itemSeq !== seq) return;
    if (!it || it.error) {
        $("#itemDetail").innerHTML = `<div class="empty">Item unavailable</div>`;
        return;
    }
    S.item = it;
    renderItem();
}

function itemMetaHtml(it) {
    const parts = [];
    if (Array.isArray(it.ammo)) {
        const [dmg, pen, admg, proj] = it.ammo;
        const tiers = Logic.ammoTiers(pen);
        const cells = tiers.map((lv, i) => `<i class="pen p${lv}" title="Class ${i + 1}">${i + 1}</i>`).join("");
        parts.push(`<span class="ammo-bar"><b>${proj > 1 ? `${proj}×${dmg}` : dmg} DMG · ${pen} PEN${admg ? ` · ${admg}% AD` : ""}</b>${cells}</span>`);
    }
    if (Array.isArray(it.armor)) {
        const [cls, dur] = it.armor;
        parts.push(`<span class="stat-pill"><b>Class ${cls}</b>${dur ? ` · ${dur} dur` : ""}</span>`);
    }
    if (it.uses) {
        parts.push(`<span class="stat-pill"><b>${it.uses}</b> uses</span>`);
    }
    return parts.length ? `<div class="meta-strip">${parts.join("")}</div>` : "";
}

const MONEY = { "5449016a4bdc2d6f028b456f": "₽", "5696686a4bdc2da3298b456a": "$", "569668774bdc2da2298b4568": "€" };

function haveStepper(id, need) {
    if (MONEY[id]) return `<span class="money">${need >= 1000 ? Math.round(need / 1000) + "k" : need} ${MONEY[id]}</span>`;
    const have = S.st.have[id] || 0;
    return `<span class="step ${need && have >= need ? "ok" : ""}"><button data-have="${id}" data-d="-1">−</button><input data-havein="${id}" value="${have}" inputmode="numeric">${
        need ? `<i>/${need}</i>` : ""
    }<button data-have="${id}" data-d="1">+</button></span>`;
}

function renderItem() {
    const it = S.item;
    if (!it) return;
    const st = (id) => taskState(id);
    const qrows = it.quests
        .map((q) => {
            const t = S.taskById[q.task];
            if (!t) return "";
            const what = q.type === "key" ? "Key" : q.any ? "Any of a list" : `×${q.count || 1}${q.fir ? " FIR" : ""}`;
            return `<div class="irow" data-quest="${t.id}"><span class="dotst ${st(t.id) || ""}"></span><span>${esc(t.name)}</span><small>${esc(what)}</small></div>`;
        })
        .join("");
    const built = S.st.hideout;
    const hrows = it.hideout
        .map((h) => `<div class="irow"><span class="dotst ${(built[h.station] || 0) >= h.level ? "done" : ""}"></span><span>${esc(h.name)} ${h.level}</span><small>×${h.count}${h.fir ? " FIR" : ""}</small></div>`)
        .join("");
    const rrows = it.rewards.map((id) => S.taskById[id]).filter(Boolean).map((t) => `<div class="irow" data-quest="${t.id}"><span class="dotst ${st(t.id) || ""}"></span><span>${esc(t.name)}</span></div>`).join("");
    const opens = it.opens.map((o, i) => `<div class="irow" data-open="${i}"><span>${esc(o.mapName)}</span><small>${esc(o.type || "door")}</small><button class="go">Show</button></div>`).join("");
    const loose = it.loose.map((l) => `<div class="irow" data-loose="${l.map}"><span>${esc(l.mapName)}</span><small>${l.spots} spot${l.spots === 1 ? "" : "s"}</small><button class="go">Show</button></div>`).join("");
    const need = it.quests.filter((q) => q.type !== "key" && !q.any && st(q.task) !== "done" && st(q.task) !== "failed").reduce((a, q) => a + (q.count || 1), 0) + it.hideout.filter((h) => (built[h.station] || 0) < h.level).reduce((a, h) => a + h.count, 0);
    const sec = (title, rows) => (rows ? `<div class="dh">${title}</div>${rows}` : "");
    const flea = it.avg || it.low || 0;
    const tr = Array.isArray(it.trader) && it.trader[1] ? it.trader : null;
    const trName = tr ? (S.overview && (S.overview.traders[tr[0]] || {}).name) || "Trader" : "";
    const advice = Logic.sellAdvice(flea, tr ? tr[1] : 0, it.base);
    $("#itemDetail").innerHTML = `<div class="itemhead"><img src="${itemIcon(it.id)}" alt=""><div><h3>${esc(it.name)}</h3><small>${esc(it.short)}${it.size ? ` · ${it.size[0]}×${it.size[1]}` : ""}</small></div></div>
      ${itemMetaHtml(it)}
      <div class="prices">${it.avg ? `<div><small>Flea 24 h${advice && advice.fee ? ` (net ${rub(advice.fleaNet)})` : ""}</small><b>${rub(it.avg)}</b></div>` : ""}${
          tr ? `<div><small>${esc(trName)}${advice && advice.best === "trader" ? " · Best" : ""}</small><b>${rub(tr[1])}</b></div>` : it.low ? `<div><small>Last low</small><b>${rub(it.low)}</b></div>` : ""
      }${it.base ? `<div><small>Base</small><b>${rub(it.base)}</b></div>` : ""}</div>
      <div class="row"><span>Stash</span>${haveStepper(it.id, need)}</div>
      ${sec("Quests", qrows)}${sec("Hideout", hrows)}${sec("Reward from", rrows)}${sec("Opens", opens)}${sec("Loose spawns", loose)}
      ${it.wiki ? `<div class="acts"><button data-wiki="${esc(it.wiki)}">Wiki</button></div>` : ""}`;
}

async function showLock(o) {
    if (o.map !== S.mapId) await selectMap(o.map);
    if (!S.map) return;
    if (!S.prefs.layers.locks) toggleLayer("locks", true);
    S.map.flyTo(Geo.pos(o.p), S.def.maxZoom - 0.5, { duration: 0.5 });
    setTarget({ map: o.map, p: o.p, label: S.item ? S.item.name : "Lock" });
}

async function showLoose(mapId) {
    if (mapId !== S.mapId) await selectMap(mapId);
    const it = S.item;
    if (!it) return;
    S.itemQuery = it.short.length > 2 ? it.short : it.name;
    $("#itemSearch").value = S.itemQuery;
    S.itemPick = it.id;
    runItemSearch();
    fitHits();
}

function renderNeeded() {
    if (OVERLAY || !S.overview) return;
    const n = Logic.needed(S.overview, trackedStates(), S.st);
    const row = (e) => {
        const have = S.st.have[e.id] || 0;
        return `<div class="nrow ${!MONEY[e.id] && have >= e.need ? "met" : ""}"><img src="${itemIcon(e.id)}" alt="" data-item="${e.id}" loading="lazy"><div class="nn" data-item="${e.id}"><span>${esc(itemName(e.id))}${e.any ? ` <span class="opt">or ${e.any - 1} more</span>` : ""}${e.fir ? ' <span class="fir">FIR</span>' : ""}</span><small>${esc(e.from.slice(0, 2).join(", "))}${e.from.length > 2 ? ` +${e.from.length - 2}` : ""}</small></div>${haveStepper(e.id, e.need)}</div>`;
    };
    const sec = (title, list) => (list.length ? `<div class="dh">${title} · ${list.length}</div>` + list.map(row).join("") : "");
    const html = sec("Bring", n.bring) + sec("Hand in", n.handIn) + sec("Hideout next", n.hideout);
    $("#neededBox").innerHTML = html || `<div class="empty">Nothing needed</div>`;
    // loot dots ring what you still need: redraw them when that changes
    const key = [...neededIds().keys()].sort().join();
    if (S.map && S.data && S.needKey !== undefined && key !== S.needKey) drawLoot();
    S.needKey = key;
}

/* ---------- hideout ---------- */

function renderHideout() {
    if (OVERLAY || !S.overview) return;
    const built = S.st.hideout;
    const stations = [...(S.overview.hideout || [])].sort((a, b) => a.name.localeCompare(b.name));
    const max = (s) => Math.max(0, ...s.levels.map((l) => l.level));
    const ready = (s) => {
        const next = s.levels.find((l) => l.level === (built[s.id] || 0) + 1);
        if (!next) return false;
        return next.stations.every(([sid, lv]) => (built[sid] || 0) >= lv) && next.items.every(([id, n]) => MONEY[id] || (S.st.have[id] || 0) >= n);
    };
    const total = stations.reduce((a, s) => a + max(s), 0);
    const have = stations.reduce((a, s) => a + Math.min(max(s), built[s.id] || 0), 0);
    const rank = (s) => ((built[s.id] || 0) >= max(s) ? 2 : ready(s) ? 0 : 1);
    stations.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
    const maxed = stations.filter((s) => rank(s) === 2);
    $("#hideoutList").innerHTML =
        `<div class="prog big"><i style="width:${total ? (100 * have) / total : 0}%"></i></div><div class="dl">${have} of ${total} levels built${
            stations.some((s) => ready(s)) ? ` · ${stations.filter((s) => ready(s)).length} ready to build` : ""
        }</div>` +
        stations
            .filter((s) => rank(s) < 2)
            .map((s) => {
                const lv = built[s.id] || 0;
                const next = s.levels.find((l) => l.level === lv + 1);
                let body = "";
                if (next) {
                    const reqs = [
                        ...next.stations.filter(([sid]) => sid !== s.id).map(([sid, l]) => `<span class="${(built[sid] || 0) >= l ? "ok" : "no"}">${esc((S.stationById[sid] || {}).name || "")} ${l}</span>`),
                        ...next.traders.map(([tid, l]) => `<span>${esc((S.overview.traders[tid] || {}).name || "")} LL${l}</span>`),
                        ...next.skills.map(([n, l]) => `<span>${esc(n)} ${l}</span>`),
                        next.time ? `<span>${Math.round((next.time / 3600) * 10) / 10} h</span>` : "",
                    ].filter(Boolean);
                    body = `<div class="reqs">${reqs.join("")}</div><div class="hitems">${next.items
                        .map(([id, n, fir]) => {
                            const h = S.st.have[id] || 0;
                            const label = MONEY[id] ? `${n >= 1000 ? Math.round(n / 1000) + "k" : n} ${MONEY[id]}` : `${h}/${n}${fir ? " FIR" : ""}`;
                            return `<div class="${!MONEY[id] && h >= n ? "met" : ""}" data-item="${id}"><img src="${itemIcon(id)}" alt="" loading="lazy"><small>${label}</small></div>`;
                        })
                        .join("")}</div>`;
                }
                return `<div class="station ${ready(s) ? "ready" : ""}"><div class="top"><span class="name">${esc(s.name)}${ready(s) ? ' <span class="pill done">Ready</span>' : ""}</span><span class="step"><button data-st="${s.id}" data-d="-1">−</button><b>${lv}/${max(s)}</b><button data-st="${s.id}" data-d="1">+</button></span></div>${
                    next ? body : '<div class="dl">Max level</div>'
                }</div>`;
            })
            .join("") +
        (maxed.length
            ? `<div class="dh">Done</div><div class="maxed">${maxed.map((s) => `<span>${esc(s.name)} <button data-st="${s.id}" data-d="-1">−</button></span>`).join("")}</div>`
            : "");
}

/* ---------- journal ---------- */

function renderJournal() {
    if (OVERLAY || !S.overview) return;
    const tasks = S.overview.tasks;
    const count = (f) => {
        const all = tasks.filter(f);
        return [all.filter((t) => taskState(t.id) === "done").length, all.length];
    };
    const bar = (label, [a, b]) => `<div class="pbar"><div><span>${label}</span><b>${a} / ${b}</b></div><div class="prog"><i style="width:${b ? (100 * a) / b : 0}%"></i></div></div>`;
    const prof = profile();
    const fac = (t) => Logic.factionOk(t, prof);
    const bars = [["Kappa", count((t) => t.kappa && fac(t))], ["Lightkeeper", count((t) => t.lightkeeper && fac(t))], ["All quests", count(fac)]];
    let html = bars.filter(([, c]) => c[1]).map(([l, c]) => bar(l, c)).join("");
    const j = S.journey;
    if (!j || j.mode !== S.mode) {
        $("#journal").innerHTML = html + `<div class="empty">Loading…</div>`;
        send({ cmd: "journey", mode: S.mode });
        return;
    }
    const word = { 10: "Started", 11: "Failed", 12: "Finished" };
    const raids = [...j.raids].reverse().slice(0, 40);
    html += `<div class="dh">Raids · ${j.raids.length}</div>`;
    html += raids.length
        ? raids
              .map((r) => {
                  const m = S.mapById[mapFromRecord(r)];
                  const start = Logic.logTime(r.started || r.loaded);
                  const end = Logic.logTime(r.ended);
                  const len = Number.isFinite(end) && Number.isFinite(start) ? `${Math.round((end - start) / 60000)} min` : r.started ? "" : "loaded";
                  const qs = (r.quests || []).map(([id, s]) => `<span class="q s${s}">${esc((S.taskById[id] || {}).name || "Quest")}</span>`).join("");
                  return `<div class="raid"><div class="top"><b>${esc(m ? m.name : "Raid")}</b><small>${esc(fmtTime(r.started || r.loaded))}${len ? " · " + len : ""}</small></div>${qs ? `<div class="qs">${qs}</div>` : ""}</div>`;
              })
              .join("")
        : `<div class="empty">No raids</div>`;
    const qev = j.entries.filter((e) => e.k === "quest").reverse().slice(0, 150);
    html += `<div class="dh">Quest log</div>`;
    html += qev.length
        ? qev.map((e) => `<div class="irow" data-quest="${esc(e.id)}"><span class="dotst ${e.status === 12 ? "done" : e.status === 11 ? "failed" : "active"}"></span><span>${esc((S.taskById[e.id] || {}).name || e.id)}</span><small>${word[e.status] || ""} · ${esc(fmtTime(e.at))}</small></div>`).join("")
        : `<div class="empty">No quest messages</div>`;
    $("#journal").innerHTML = html;
}

function fmtTime(s) {
    const t = Logic.logTime(s);
    if (!Number.isFinite(t)) return "";
    const d = new Date(t);
    const today = new Date().toDateString() === d.toDateString();
    const hm = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    return today ? hm : `${d.toLocaleDateString([], { month: "short", day: "numeric" })} ${hm}`;
}

/* ---------- raid summary ---------- */

function onRaidEnd(r) {
    const ended = (r && (r.ended || (r.record && r.record.ended))) || null;
    S.raid = ended ? { state: "menu", ended } : { state: "menu" };
    drawPlayer();
    renderFloors();
    renderDistances();
    drawRoute();
    renderStatus();
    S.journey = null;
    if (OVERLAY || !S.prefs.summary || !S.overview) return;
    const rec = r.record || {};
    const mapId = mapFromRecord(rec) || S.gameMap;
    const m = S.mapById[mapId];
    const start = Logic.logTime(rec.started);
    const end = Logic.logTime(rec.ended || r.ended);
    const mins = Number.isFinite(start) && Number.isFinite(end) ? Math.round((end - start) / 60000) : null;
    const by = { 12: [], 10: [], 11: [] };
    for (const [id, s] of rec.quests || []) if (by[s] && S.taskById[id]) by[s].push(S.taskById[id]);
    const list = (title, ts, cls) => (ts.length ? `<div class="dh">${title}</div>${ts.map((t) => `<div class="irow"><span class="dotst ${cls}"></span><span>${esc(t.name)}</span></div>`).join("")}` : "");
    const finished = new Set(by[12].map((t) => t.id));
    const open = S.overview.tasks.filter((t) => taskState(t.id) === "active" && !finished.has(t.id) && t.objectives.some((o) => (o.maps || []).includes(mapId) && !S.st.objs[o.id]));
    const confirm = open.length
        ? `<div class="dh">Anything else done?</div>` +
          open
              .map((t) => `<div class="quest active" data-id="${t.id}"><div class="top"><div class="name">${esc(t.name)}</div></div><div class="objs">${t.objectives.filter((o) => (o.maps || []).includes(mapId)).map((o) => objRow(t, o, true)).join("")}</div></div>`)
              .join("")
        : "";
    $("#sheet").innerHTML = `<h3>Raid over</h3><div class="dl">${esc(m ? m.name : "")}${mins !== null ? ` · ${mins} min` : ""}</div>${list("Finished", by[12], "done")}${list("Started", by[10], "active")}${list("Failed", by[11], "failed")}${
        !by[12].length && !by[10].length && !by[11].length ? '<div class="dl">No quest messages this raid</div>' : ""
    }${confirm}<div class="acts"><button data-close="1">Close</button></div>`;
    $("#modal").classList.remove("hidden");
}

/* ---------- overlay ---------- */

function onOverlay(o) {
    S.overlay = o || S.overlay;
    if (OVERLAY) {
        document.body.classList.toggle("unlocked", !S.overlay.locked);
        return;
    }
    $("#overlayBtn").classList.toggle("on", !!S.overlay.shown);
    $("#overlayToggle").textContent = S.overlay.shown ? "Hide" : "Show";
}

function renderOverlayList() {
    if (!OVERLAY || !S.overview) return;
    const f = fixHere();
    const rows = [];
    const seen = new Set();
    for (const q of openMarks()) {
        const k = q.task + q.obj;
        const d = f ? Geo.dist(f.p, q.p) : null;
        if (seen.has(k)) {
            const r = rows.find((x) => x.k === k);
            if (d !== null && d < r.d) r.d = d;
            continue;
        }
        seen.add(k);
        const t = S.taskById[q.task];
        const o = t && t.objectives.find((x) => x.id === q.obj);
        rows.push({ k, d, obj: q.obj, text: o ? o.text : "", name: t ? t.name : "" });
    }
    rows.sort((a, b) => (a.d ?? 0) - (b.d ?? 0));
    const tgt = S.st.target && S.st.target.obj;
    let exit = "";
    if (f && S.data) {
        const x = exitsFrom(f.p)[0];
        if (x) exit = `<div class="exit"><span>${esc(x.e.name)}</span><b>${Math.round(x.d)} m</b></div>`;
    }
    $("#ovList").innerHTML =
        exit +
        rows
            .slice(0, 4)
            .map((r) => `<div class="${r.obj === tgt ? "on" : ""}"><span>${esc(r.text)}</span>${r.d !== null ? `<b>${Math.round(r.d)} m</b>` : ""}</div>`)
            .join("");
}

function onHotkey(name) {
    if (name === "exit") {
        if (!OVERLAY) goExtract();
        return;
    }
    if (name === "next") {
        if (!OVERLAY) cycleTarget();
        return;
    }
    const mine = OVERLAY ? S.overlay.shown : !S.overlay.shown;
    if (!mine || !S.map) return;
    if (name === "zoomIn") S.map.zoomIn(0.5);
    if (name === "zoomOut") S.map.zoomOut(0.5);
}

/* ---------- prefs + ui wiring ---------- */

let prefsTimer = null;
// Price check: the item a right-click in the game read, shown on this screen.
// "Keep": the quests and hideout levels that still take this item, the running ones first.
function keepHtml(keep, id) {
    if (!keep) return "";
    const rs = keep.reasons.slice(0, 4);
    const more = keep.reasons.length - rs.length;
    const totalNeed = keep.reasons.reduce((a, r) => a + (r.n || 1), 0);
    const have = S.st.have[id] || 0;
    const counter = `<span class="keep-have"><b>${have}/${totalNeed}</b><button data-keep-add="${id}" title="Add 1 to stash">+1</button></span>`;
    return `<div class="keepbar"><b>Keep</b>${rs
        .map((r) => `<span class="${r.now ? "now" : ""}">${esc(r.what)}${r.n > 1 ? " × " + r.n.toLocaleString() : ""}${r.fir ? ' <i class="fir">FIR</i>' : ""}</span>`)
        .join("")}${more > 0 ? `<span>+${more} more</span>` : ""}${counter}</div>`;
}

// The core read the screen around a right-click in the game and matched the item there.
function onPriceRead(it) {
    if (OVERLAY || !it || !it.id) return;
    S.lastPrice = it;
    const id = it.id;
    const flea = it.avg || it.low || null;
    const slots = it.size ? (it.size[0] || 1) * (it.size[1] || 1) : 1;
    const tr = it.trader && it.trader[1] ? it.trader : null;
    const trader = tr ? it.traderName || (S.overview && (S.overview.traders[tr[0]] || {}).name) || "" : "";
    const keep = S.overview ? Logic.keepList(S.overview, trackedStates(), S.st, MONEY, profile()).get(id) : null;
    const advice = Logic.sellAdvice(flea || 0, tr ? tr[1] : 0, it.base);
    const verdict = advice && tr && advice.best === "trader" ? `<span class="verdict">Sell ${esc(trader || "trader")}</span>` : "";
    const box = $("#priceCard");
    box.classList.toggle("keep", !!keep);
    box.classList.toggle("now", !!(keep && keep.reasons.some((r) => r.now)));
    box.innerHTML = `${keepHtml(keep, id)}<img src="${itemIcon(id)}" alt=""><div class="nn"><b>${esc(it.name)}</b><span>${
        flea ? `Flea <b>${rub(flea)}</b>${advice && advice.fee ? ` (net ${rub(advice.fleaNet)})` : ""}${slots > 1 ? ` · ${rub(Math.round(flea / slots))}/slot` : ""}` : "No flea price"
    }</span>${tr ? `<span>${esc(trader)} <b>${rub(tr[1])}</b>${verdict}</span>` : ""}${itemMetaHtml(it)}</div><button class="x" data-close="1" title="Dismiss">×</button>`;
    box.dataset.item = id;
    box.classList.remove("hidden");
    clearTimeout(S.priceTimer);
    S.priceTimer = setTimeout(() => box.classList.add("hidden"), 30000);
}

function savePrefs() {
    if (OVERLAY) return;
    clearTimeout(prefsTimer);
    prefsTimer = setTimeout(() => send({ cmd: "ui", ui: S.prefs }), 400);
}

function applyPrefsToUI() {
    if (OVERLAY) return;
    document.body.classList.toggle("no-panel", !S.prefs.panel);
    $("#panelBtn").classList.toggle("on", S.prefs.panel);
    $("#followBtn").classList.toggle("on", S.prefs.follow);
    $("#followPref").checked = S.prefs.follow;
    $("#autoMap").checked = S.prefs.autoMap;
    $("#hideDone").checked = S.prefs.hideDone;
    $("#spoilers").checked = S.prefs.spoilers;
    $("#summaryPref").checked = S.prefs.summary;
    renderProfile();
    $("#targetPref").checked = S.prefs.autoTarget;
    $("#lang").value = S.prefs.lang || "en";
    showTab(S.prefs.tab || "quests");
    const p = $("#paths");
    const row = (k, v) => `<dt>${k}</dt><dd class="${v ? "" : "bad"}">${esc(v || "Not found")}</dd>`;
    p.innerHTML = row("Screenshots", S.status.screenshots) + row("Game logs", S.status.logs) + `<dt>Version</dt><dd>${esc(S.status.version || "")}</dd>`;
    $("#hotkeys").innerHTML = (S.status.hotkeys || []).map(([n, k]) => `<dt>${esc(HOTKEY_NAMES[n] || n)}</dt><dd>${esc(k)}</dd>`).join("");
}

function updateOverlayEditHint() {
    const lockKey = ((S.status.hotkeys || []).find(([n]) => n === "lock") || [])[1] || "Ctrl+Alt+L";
    const elEdit = $("#ovEdit");
    if (elEdit) elEdit.textContent = `Drag to move · ${lockKey} to lock`;
}

function showTab(tab) {
    S.prefs.tab = tab;
    for (const b of $$(".tabs button")) b.classList.toggle("on", b.dataset.tab === tab);
    for (const s of $$(".tab")) s.classList.toggle("on", s.id === `tab-${tab}`);
    if (tab === "journal") renderJournal();
    if (tab === "hideout") renderHideout();
    if (tab === "items") renderNeeded();
}

let toastTimer = null;
function toast(text) {
    const t = $("#toast");
    t.textContent = text;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
}

function setPref(k, v, rerender = true) {
    S.prefs[k] = v;
    savePrefs();
    if (rerender) {
        renderQuests();
        drawQuestMarks();
    }
}

function stepHave(id, d, abs) {
    const n = Math.max(0, Math.min(1e6, abs ?? (S.st.have[id] || 0) + d));
    if (n) S.st.have[id] = n;
    else delete S.st.have[id];
    saveState();
    renderNeeded();
    renderHideout();
    if (S.item && S.item.id === id) renderItem();
}

// Shared clicks inside the panel: quest links, item links, ticks, have steppers.
function panelClick(e) {
    const cnt = e.target.closest("[data-count]");
    if (cnt) return countObjective(cnt.dataset.count, Number(cnt.dataset.max), 1);
    const tick = e.target.closest("[data-tick]");
    if (tick) return tickObjective(tick.dataset.tick);
    const have = e.target.closest("[data-have]");
    if (have) return stepHave(have.dataset.have, Number(have.dataset.d));
    const wiki = e.target.closest("[data-wiki]");
    if (wiki) return send({ cmd: "open", url: wiki.dataset.wiki });
    const go = e.target.closest(".go[data-obj]");
    if (go) {
        const mk = nearestMark(go.dataset.task, go.dataset.obj);
        const t = S.taskById[go.dataset.task];
        if (mk) setTarget({ map: S.mapId, p: mk.q.p, label: t ? t.name : "", task: go.dataset.task, obj: go.dataset.obj });
        return;
    }
    const q = e.target.closest("[data-quest]");
    if (q) {
        $("#modal").classList.add("hidden");
        S.prefs.questFilter = "all";
        showTab("quests");
        $("#questSearch").value = "";
        selectTask(q.dataset.quest, true);
        return;
    }
    const it = e.target.closest("[data-item]");
    if (it && !e.target.closest("#itemHits")) return openItem(it.dataset.item);
}

function wire() {
    if (OVERLAY) {
        document.body.classList.add("overlay");
        $("#ovEdit").addEventListener("mousedown", () => send({ cmd: "drag" }));
        return;
    }
    $("#findBtn").innerHTML = GLYPH.find;
    $("#exitBtn").innerHTML = GLYPH.door;
    $("#exitBtn").addEventListener("click", () => goExtract());
    $("#followBtn").innerHTML = GLYPH.follow;
    $("#panelBtn").innerHTML = GLYPH.panel;
    $("#overlayBtn").innerHTML = GLYPH.overlay;
    $(".tabs .gear").innerHTML = GLYPH.gear;
    $("#lang").innerHTML = LANGS.map(([k, n]) => `<option value="${k}">${n}</option>`).join("");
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
    const toggleOverlay = () => send({ cmd: "overlay", shown: !S.overlay.shown });
    $("#overlayBtn").addEventListener("click", toggleOverlay);
    $("#overlayToggle").addEventListener("click", toggleOverlay);
    $("#targetChip").addEventListener("click", (e) => {
        if (e.target.closest("[data-clear]")) return setTarget(null);
        const t = S.st.target;
        if (!t) return;
        if (t.map !== S.mapId) selectMap(t.map).then(() => setTarget(t));
        else setTarget(t);
    });
    for (const b of $$(".tabs button")) b.addEventListener("click", () => (showTab(b.dataset.tab), savePrefs()));
    $("#questFilter").addEventListener("click", (e) => {
        const b = e.target.closest("button");
        if (b) setPref("questFilter", b.dataset.f);
    });
    $("#questFlags").addEventListener("click", (e) => {
        const b = e.target.closest("button");
        if (!b) return;
        S.prefs.flags[b.dataset.flag] = !S.prefs.flags[b.dataset.flag];
        setPref("flags", S.prefs.flags);
    });
    $("#questSort").addEventListener("change", (e) => setPref("sort", e.target.value));
    $("#traderChips").addEventListener("click", (e) => {
        const b = e.target.closest("button");
        if (!b) return;
        const id = b.dataset.id;
        const i = S.prefs.traders.indexOf(id);
        if (i >= 0) S.prefs.traders.splice(i, 1);
        else S.prefs.traders.push(id);
        renderTraders();
        setPref("traders", S.prefs.traders);
    });
    $("#questSearch").addEventListener("input", renderQuests);
    $("#panel").addEventListener("contextmenu", (e) => {
        const cnt = e.target.closest("[data-count]");
        if (!cnt) return;
        e.preventDefault();
        countObjective(cnt.dataset.count, Number(cnt.dataset.max), -1);
    });
    $("#nextRaid").addEventListener("click", (e) => {
        const r = e.target.closest("[data-go-map]");
        if (r && r.dataset.goMap !== S.mapId) selectMap(r.dataset.goMap);
    });
    $("#questList").addEventListener("click", (e) => {
        const more = e.target.closest("[data-menu]");
        if (more) {
            e.stopPropagation();
            openMenu(more.dataset.menu, e.clientX, e.clientY);
            return;
        }
        const jm = e.target.closest("[data-qmap]");
        if (jm) return showQuestMap(jm.dataset.qmap);
        const tr = e.target.closest("[data-track]");
        if (tr) return toggleTrack(tr.dataset.track);
        const name = e.target.closest(".name");
        if (name) return selectTask(name.closest(".quest").dataset.id);
        panelClick(e);
    });
    $("#valuableList").addEventListener("click", (e) => {
        const r = e.target.closest("[data-val]");
        if (!r) return;
        const l = S.data.loose[Number(r.dataset.val)];
        const best = valuables().find((x) => x.l === l);
        setTarget({ map: S.mapId, p: l.p, label: best ? itemName(best.best) : "Loot" });
    });
    $("#extractList").addEventListener("click", (e) => {
        const r = e.target.closest("[data-x]");
        if (!r) return;
        const x = S.data.extracts[Number(r.dataset.x)];
        setTarget({ map: S.mapId, p: x.p, label: x.name });
        renderExtracts();
    });
    $("#lootValue").addEventListener("click", (e) => {
        const b = e.target.closest("[data-min]");
        if (!b) return;
        S.prefs.lootMin = Number(b.dataset.min);
        savePrefs();
        if (!S.prefs.layers.loose) toggleLayer("loose", true);
        if (S.map) drawLoot();
        renderLayers();
    });
    $("#containerTypes").addEventListener("click", (e) => {
        const b = e.target.closest("[data-ct]");
        if (!b) return;
        const list = S.prefs.containerTypes || (S.prefs.containerTypes = []);
        const i = list.indexOf(b.dataset.ct);
        if (i >= 0) list.splice(i, 1);
        else list.push(b.dataset.ct);
        savePrefs();
        if (S.map) drawLoot();
        renderLayers();
    });
    for (const id of ["#itemDetail", "#neededBox", "#hideoutList", "#journal", "#sheet", "#lookupResults", "#keyList"]) {
        $(id).addEventListener("click", (e) => {
            const st = e.target.closest("[data-st]");
            if (st) {
                const s = S.stationById[st.dataset.st];
                const max = Math.max(0, ...s.levels.map((l) => l.level));
                S.st.hideout[s.id] = Math.max(0, Math.min(max, (S.st.hideout[s.id] || 0) + Number(st.dataset.d)));
                saveState();
                renderHideout();
                renderNeeded();
                return;
            }
            if (e.target.closest("[data-close]")) return $("#modal").classList.add("hidden");
            const open = e.target.closest("[data-open]");
            if (open && S.item) return showLock(S.item.opens[Number(open.dataset.open)]);
            const loose = e.target.closest("[data-loose]");
            if (loose) return showLoose(loose.dataset.loose);
            if (id === "#sheet" && e.target.closest("[data-tick]")) {
                tickObjective(e.target.closest("[data-tick]").dataset.tick);
                const b = e.target.closest("[data-tick]");
                b.classList.toggle("on");
                b.innerHTML = b.classList.contains("on") ? GLYPH.check : "";
                return;
            }
            panelClick(e);
        });
    }
    $("#panel").addEventListener("change", (e) => {
        const i = e.target.closest("[data-havein]");
        if (i) stepHave(i.dataset.havein, 0, parseInt(i.value, 10) || 0);
    });
    $("#panel").addEventListener("focusin", (e) => e.target.matches("[data-havein]") && e.target.select());
    $("#modal").addEventListener("click", (e) => e.target.id === "modal" && $("#modal").classList.add("hidden"));
    $("#mapInfo").addEventListener("click", (e) => {
        const d = e.target.closest(".desc");
        if (d) return d.classList.toggle("open");
        const it = e.target.closest("[data-item]");
        if (it) openItem(it.dataset.item);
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
    $("#resetCleared").addEventListener("click", () => {
        delete S.st.cleared[S.mapId];
        saveState();
        restyleDots();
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
        fitHits();
    });
    $("#itemLookup").addEventListener("input", onLookup);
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
    $("#autoMap").addEventListener("change", (e) => setPref("autoMap", e.target.checked, false));
    $("#hideDone").addEventListener("change", (e) => setPref("hideDone", e.target.checked));
    $("#spoilers").addEventListener("change", (e) => setPref("spoilers", e.target.checked));
    $("#summaryPref").addEventListener("change", (e) => setPref("summary", e.target.checked, false));
    $("#level").addEventListener("change", (e) => {
        const v = Math.max(0, Math.min(79, parseInt(e.target.value, 10) || 0));
        setPref("level", v || null);
        renderProfile();
    });
    $("#faction").addEventListener("change", (e) => {
        setPref("faction", e.target.value);
        renderNeeded();
        renderProfile();
    });
    $("#targetPref").addEventListener("change", (e) => {
        setPref("autoTarget", e.target.checked, false);
        autoTarget();
    });
    $("#overlayAuto").addEventListener("change", (e) => send({ cmd: "overlayAuto", on: e.target.checked }));
    $("#autostart").addEventListener("change", (e) => send({ cmd: "autostart", on: e.target.checked }));
    $("#priceCheck").addEventListener("change", (e) => send({ cmd: "priceCheck", on: e.target.checked }));
    $("#questRead").addEventListener("change", (e) => send({ cmd: "questRead", on: e.target.checked }));
    $("#priceCard").addEventListener("click", (e) => {
        const box = $("#priceCard");
        const add = e.target.closest("[data-keep-add]");
        if (add) {
            e.stopPropagation();
            stepHave(add.dataset.keepAdd, 1);
            if (S.lastPrice && S.lastPrice.id === add.dataset.keepAdd) onPriceRead(S.lastPrice);
            return;
        }
        if (e.target.closest("[data-close]")) return box.classList.add("hidden");
        if (box.dataset.item) openItem(box.dataset.item);
    });
    $("#quit").addEventListener("click", () => send({ cmd: "quit" }));
    $("#uninstall").addEventListener("click", (e) => {
        const b = e.currentTarget;
        if (b.dataset.sure) return send({ cmd: "uninstall" });
        b.dataset.sure = "1";
        b.textContent = "Uninstall: click again";
        setTimeout(() => {
            delete b.dataset.sure;
            b.textContent = "Uninstall";
        }, 4000);
    });
    $("#lang").addEventListener("change", (e) => {
        setPref("lang", e.target.value, false);
        toast("Loading…");
        loadOverview();
    });
    $("#refreshData").addEventListener("click", () => {
        toast("Updating…");
        loadOverview(true);
    });
    document.addEventListener("keydown", (e) => {
        if (e.key === "/" || (e.ctrlKey && (e.key === "f" || e.key === "F"))) {
            const box = { quests: "#questSearch", layers: "#itemSearch", items: "#itemLookup" }[S.prefs.tab] || "#questSearch";
            if (!e.target.matches("input") || e.ctrlKey) {
                e.preventDefault();
                if (!S.prefs.panel) $("#panelBtn").click();
                if (box === "#questSearch" && S.prefs.tab !== "quests") showTab("quests");
                $(box).focus();
                $(box).select();
                return;
            }
        }
        if (e.target.matches("input, select, textarea")) return;
        if (e.key === "Escape") {
            closeMenu();
            $("#modal").classList.add("hidden");
            $("#priceCard").classList.add("hidden");
            if (S.selTask) selectTask(S.selTask);
            return;
        }
        if (e.ctrlKey || e.altKey || e.metaKey) return;
        if (e.key === "f" || e.key === "F") findMe();
        if (e.key === "n" || e.key === "N") cycleTarget();
        if (e.key >= "1" && e.key <= "5") {
            const tab = ["quests", "layers", "items", "hideout", "journal"][Number(e.key) - 1];
            if (!S.prefs.panel) $("#panelBtn").click();
            showTab(tab);
            savePrefs();
        }
        if (e.key === "[" || e.key === "]") {
            const layers = (S.def && S.def.layers) || [];
            if (!layers.length) return;
            const order = ["auto", "ground", ...layers.map((l) => l.name)];
            const idx = Math.max(0, order.indexOf(S.floor));
            const next = (idx + (e.key === "]" ? 1 : order.length - 1)) % order.length;
            S.floor = order[next];
            applyFloor();
        }
    });
}

function findMe() {
    const f = fixHere();
    if (!f) {
        if (S.fix && S.gameMap && S.gameMap !== S.mapId && Logic.fixCurrent(S.fix, S.raid, Date.now())) {
            selectMap(S.gameMap);
            return;
        }
        return toast("No position");
    }
    if (S.map) S.map.flyTo(Geo.pos(f.p), Math.max(S.map.getZoom(), S.def.maxZoom - 1), { duration: 0.5 });
    if (S.player) setTimeout(() => S.player && S.player.openPopup(), 550);
}

wire();
send({ cmd: "ready", lang: S.prefs.lang });
