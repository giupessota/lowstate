(function exposeLowstateSync(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.LowstateSync = api;
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
// Keeping the same data on several computers through a folder that a sync
// app already keeps in step (Google Drive for desktop, iCloud Drive,
// OneDrive, Dropbox). No account, no server: each computer writes only its
// own file in "<folder>/Lowstate/devices/<device>.json", so two computers
// never write the same file, and reads the others' files.
//
// Every app key carries when it last changed and on which computer. When
// files are combined, the newest change of each key wins (one person using
// one computer at a time is the expected case). The first time a computer
// joins a folder that already has data, lists of things (tasks, habits,
// notes by day…) from both sides are added together instead, and a copy of
// the local data is kept before anything changes.

const SYNC_VERSION = 1;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
// Settings that belong to one computer (keyboard shortcuts differ between
// macOS and Windows; "always on top" and the folded sidebar are per-screen
// choices).
const LOCAL_ONLY = new Set(["type-todo.always-on-top.v1", "type-todo.shortcuts.v1", "type-todo.sidebar-rail.v1"]);

function isAppKey(key) {
  return typeof key === "string" && (key.startsWith("type-todo.") || key.startsWith("quest-log."));
}

const isSyncedKey = (key) => isAppKey(key) && !LOCAL_ONLY.has(key);

// ---------- change tracking ----------

// Marks the keys whose value changed between two snapshots (null = removed).
function trackChanges(previous, next, meta, device, now = Date.now()) {
  const result = { ...meta };
  const keys = new Set([...Object.keys(previous || {}), ...Object.keys(next || {})]);
  keys.forEach((key) => {
    if (!isSyncedKey(key)) return;
    const before = previous?.[key] ?? null;
    const after = next?.[key] ?? null;
    if (before !== after) result[key] = { at: now, by: device };
  });
  return result;
}

// ---------- combining ----------

function parseJSON(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const isRecordList = (value) => Array.isArray(value) && value.every((entry) => entry && typeof entry === "object" && typeof entry.id === "string");
const isPlainObject = (value) => value && typeof value === "object" && !Array.isArray(value);

// First join only: two versions of the same key are added together when
// they are lists of records (by id) or maps (by key, e.g. notes by day);
// the incoming version wins where both have the same entry.
function unionValues(local, incoming) {
  const a = parseJSON(local);
  const b = parseJSON(incoming);
  if (isRecordList(a) && isRecordList(b)) {
    const byId = new Map(a.map((entry) => [entry.id, entry]));
    b.forEach((entry) => byId.set(entry.id, entry));
    return JSON.stringify([...byId.values()]);
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    // One level down too (the shopping list's { items, history }).
    const merged = { ...a, ...b };
    Object.keys(merged).forEach((key) => {
      if ((isRecordList(a[key]) && isRecordList(b[key])) || (isPlainObject(a[key]) && isPlainObject(b[key]))) {
        merged[key] = JSON.parse(unionValues(JSON.stringify(a[key]), JSON.stringify(b[key])));
      }
    });
    return JSON.stringify(merged);
  }
  return incoming;
}

// Picks, for each key, the newest change among this computer and the
// others. Returns what this computer has to take in (`incoming`: key →
// value or null for removed) and the combined data and change times.
function combine({ data, meta }, others, { join = false, device, now = Date.now() } = {}) {
  const merged = { ...data };
  const mergedMeta = { ...meta };
  const incoming = {};
  const sources = {};
  others.forEach((other) => {
    Object.entries(other.keys || {}).forEach(([key, entry]) => {
      if (!isSyncedKey(key) || !entry || typeof entry.at !== "number") return;
      const best = sources[key];
      if (!best || entry.at > best.at) sources[key] = { ...entry, device: other.device };
    });
  });
  Object.entries(sources).forEach(([key, remote]) => {
    const value = typeof remote.value === "string" ? remote.value : null;
    const mine = data[key] ?? null;
    if (value === mine) {
      if ((mergedMeta[key]?.at || 0) < remote.at) mergedMeta[key] = { at: remote.at, by: remote.by };
      return;
    }
    if (join && mine !== null && value !== null) {
      const union = unionValues(mine, value);
      if (union !== mine) {
        merged[key] = union;
        incoming[key] = union;
      }
      mergedMeta[key] = { at: now, by: device };
      return;
    }
    const localAt = join ? 0 : mergedMeta[key]?.at || 0;
    if (remote.at > localAt) {
      if (value === null) delete merged[key];
      else merged[key] = value;
      incoming[key] = value;
      mergedMeta[key] = { at: remote.at, by: remote.by };
    }
  });
  if (join) {
    // Keys only this computer has now count as changed here, so they spread.
    Object.keys(merged).forEach((key) => {
      if (isSyncedKey(key) && !sources[key]) mergedMeta[key] = { at: now, by: device };
    });
  }
  return { data: merged, meta: mergedMeta, incoming };
}

// ---------- files ----------

// This computer's file: every synced key with its value and change time.
function ownFile({ device, name, platform, data, meta, now = Date.now() }) {
  const keys = {};
  Object.entries(meta).forEach(([key, entry]) => {
    if (!isSyncedKey(key)) return;
    keys[key] = { value: typeof data[key] === "string" ? data[key] : null, at: entry.at, by: entry.by };
  });
  Object.keys(data).forEach((key) => {
    if (isSyncedKey(key) && !keys[key]) keys[key] = { value: data[key], at: 0, by: device };
  });
  return { app: "lowstate", version: SYNC_VERSION, device, name, platform, savedAt: now, keys };
}

const isDeviceFile = (file, device) => Boolean(file && file.app === "lowstate" && file.version <= SYNC_VERSION
  && file.device && file.device !== device && isPlainObject(file.keys));

// ---------- the sync engine ----------
//
// Used by the desktop app (files on disk) and the iOS app (files kept by the
// native side): `files.read(name)` / `files.write(name, value)` hold the two
// small JSON files below.
//
// `loadData`/`saveData` read and write the local snapshot's data; config and
// change times live in two small files next to it. `transportFor(target)`
// gives the place the files are exchanged with: { kind: "folder", folder }
// or another kind the app provides (Google Drive).
function createSync({ configFile, metaFile, files, loadData, saveData, restorePoint, hostname, platform, transportFor, now = () => Date.now(), exchangeLimit = 90 * 1000 }) {
  const readJSONFile = files.read;
  const writeJSONFile = files.write;
  let config = readJSONFile(configFile) || {};
  // 2.5 kept only `folder`.
  if (config.folder && !config.target) config = { ...config, target: { kind: "folder", folder: config.folder } };
  if (!config.device) config = { ...config, device: `d${now().toString(36)}${Math.random().toString(36).slice(2, 8)}` };
  writeJSONFile(configFile, config);
  let meta = readJSONFile(metaFile) || {};
  let last = loadData() || {};
  let status = { state: config.target ? "idle" : "off", lastSync: config.lastSync || null, error: null, others: [] };
  let running = Promise.resolve();

  const saveConfig = () => writeJSONFile(configFile, config);
  const saveMeta = () => writeJSONFile(metaFile, meta);
  const deviceName = () => config.name || hostname;
  const transport = () => (config.target ? transportFor(config.target) : null);

  function info() {
    const target = config.target || null;
    return {
      target: target ? { kind: target.kind, label: target.kind === "folder" ? target.folder : target.label || null } : null,
      folder: target?.kind === "folder" ? target.folder : null,
      device: config.device,
      name: deviceName(),
      ...status,
    };
  }

  // Exchanges with the target: takes in newer changes, writes this
  // computer's file. Resolves to { incoming } (empty when nothing changed).
  async function exchange({ join = false } = {}) {
    const place = transport();
    if (!place) return { incoming: {} };
    // Changes saved while syncing was off (or before it was turned on in
    // this session) are counted now, so the newest local data is what goes
    // out — not the data from when the app started.
    const current = loadData() || {};
    meta = trackChanges(last, current, meta, config.device, now());
    last = { ...current };
    let others;
    try {
      others = await place.readOthers(config.device);
    } catch (error) {
      status = { ...status, state: error.code === "auth" ? "auth" : "unavailable", error: error.code || "unavailable", detail: String(error.message || error).slice(0, 200) };
      return { incoming: {} };
    }
    const firstTime = join || !config.joined;
    if (firstTime && others.length && restorePoint) restorePoint(last);
    const result = combine({ data: last, meta }, others, { join: firstTime, device: config.device, now: now() });
    if (Object.keys(result.incoming).length) saveData(result.data);
    last = result.data;
    meta = result.meta;
    saveMeta();
    try {
      await place.writeOwn(ownFile({ device: config.device, name: deviceName(), platform, data: last, meta, now: now() }));
    } catch (error) {
      status = { ...status, state: error.code === "auth" ? "auth" : "unavailable", error: error.code || "write", detail: String(error.message || error).slice(0, 200) };
      return { incoming: result.incoming };
    }
    config = { ...config, joined: true, lastSync: now() };
    saveConfig();
    status = {
      state: "idle",
      lastSync: config.lastSync,
      error: null,
      detail: null,
      others: others.map((other) => ({ device: other.device, name: other.name || other.device, platform: other.platform || "", savedAt: other.savedAt || null })),
    };
    return { incoming: result.incoming };
  }

  // One exchange at a time (a timer and a window focus can ask together).
  // If one never finishes, the next ones don't wait for it past a limit.
  function sync(options) {
    const next = running.then(() => exchange(options));
    let timer;
    running = Promise.race([next, new Promise((resolve) => { timer = setTimeout(resolve, exchangeLimit); })])
      .catch(() => {})
      .finally(() => clearTimeout(timer));
    return next;
  }

  return {
    info,
    get active() { return Boolean(config.target); },
    get folder() { return config.target?.kind === "folder" ? config.target.folder : null; },
    // Called after every local snapshot save.
    noteLocal(data) {
      meta = trackChanges(last, data, meta, config.device, now());
      last = { ...data };
      saveMeta();
    },
    sync,
    connect(target) {
      const next = typeof target === "string" ? { kind: "folder", folder: target } : target;
      const { folder: _old, ...rest } = config;
      config = { ...rest, target: next, joined: false };
      saveConfig();
      return sync({ join: true });
    },
    disconnect() {
      const { folder: _folder, target: _target, joined: _joined, ...rest } = config;
      config = rest;
      saveConfig();
      status = { state: "off", lastSync: null, error: null, others: [] };
    },
  };
}

  return {
    SYNC_VERSION,
    MAX_FILE_BYTES,
    LOCAL_ONLY,
    isAppKey,
    isSyncedKey,
    trackChanges,
    unionValues,
    combine,
    ownFile,
    isDeviceFile,
    createSync,
  };
});
