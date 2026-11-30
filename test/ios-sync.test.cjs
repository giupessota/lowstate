// The iPhone/iPad sync (ios-sync.js) against a fake native side: Drive is a
// map of files, the page's store is the real storage.js over a fake
// localStorage. Checks that the tablet joins the computers' files, takes in
// their data, and sends its own changes back.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Sync = require("../sync-core.js");
const { createStorage } = require("../storage.js");

const ITEMS = "type-todo.planner.items.v1";
const WATER = "type-todo.planner.water.v1";
const code = fs.readFileSync(path.join(__dirname, "..", "ios-sync.js"), "utf8");

function fakeLocalStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    key: (index) => [...map.keys()][index] ?? null,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}

function setup({ driveFiles = new Map(), signInError = null } = {}) {
  const nativeFiles = { config: null, meta: null };
  let nextId = 100;
  const calls = [];
  const native = {
    platform: "ios",
    device: "iPad",
    loadSnapshot: () => ({ data: {} }),
    saveSnapshot: () => ({ ok: true, savedAt: new Date().toISOString() }),
    saveRestorePoint: () => ({ ok: true }),
    async call(message) {
      calls.push(message.type === "drive" ? `drive:${message.op}` : message.type);
      switch (message.type) {
        case "syncLoad": return { ...nativeFiles };
        case "syncWrite": nativeFiles[message.name] = message.value; return { ok: true };
        case "googleInfo": return { configured: true, builtIn: true, signedIn: !signInError, account: "me@example.com" };
        case "googleLogin": return signInError ? { error: signInError } : { ok: true, account: "me@example.com" };
        case "googleSignOut": return { ok: true };
        case "drive":
          if (message.op === "list") return { result: [...driveFiles].map(([id, file]) => ({ id, name: file.name })) };
          if (message.op === "download") return { result: driveFiles.get(message.id).content };
          if (message.op === "create") {
            const id = `f${nextId++}`;
            driveFiles.set(id, { name: message.name, content: message.content });
            return { result: id };
          }
          if (message.op === "update") {
            driveFiles.get(message.id).content = message.content;
            return { result: true };
          }
          return { error: "failed" };
        default: return { ok: false };
      }
    },
  };
  const storage = fakeLocalStorage();
  const Store = createStorage(storage, native, { schedule: () => 0, cancel: () => {} });
  const context = {
    desktopStorage: native,
    LowstateSync: Sync,
    LowstateStorage: Store,
    document: { visibilityState: "hidden", addEventListener() {} },
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
  };
  context.globalThis = context;
  vm.runInNewContext(code, context);
  return { sync: context.desktopSync, Store, native, driveFiles, nativeFiles, calls };
}

const macFile = (items, at) => ({
  name: "lowstate-device-dmac.json",
  content: JSON.stringify({
    app: "lowstate", version: 1, device: "dmac", name: "MacBook", platform: "darwin", savedAt: at,
    keys: { [ITEMS]: { value: JSON.stringify(items), at, by: "dmac" } },
  }),
});

test("does nothing outside the iOS app", () => {
  const context = { desktopStorage: { platform: undefined }, LowstateSync: Sync, LowstateStorage: {}, document: {} };
  context.globalThis = context;
  vm.runInNewContext(code, context);
  assert.equal(context.desktopSync, undefined);
});

test("offers Google only, signed out at first", async () => {
  const { sync } = setup();
  const info = await sync.get();
  assert.equal(info.target, null);
  assert.equal(info.folders, false);
  assert.equal(info.google.configured, true);
});

test("signing in joins the computers' files, takes their data and writes the tablet's own file", async () => {
  const driveFiles = new Map([["m1", macFile([{ id: "a", title: "From the Mac" }], 1000)]]);
  const { sync, Store, nativeFiles } = setup({ driveFiles });
  Store.save(ITEMS, [{ id: "b", title: "Typed on the iPad" }]);
  Store.save(WATER, { "2026-11-29": 2 });
  const seen = [];
  sync.onIncoming((changes) => seen.push(Object.keys(changes)));

  const info = await sync.googleLogin();
  assert.equal(info.target.kind, "google");
  assert.equal(info.state, "idle");
  assert.deepEqual(Array.from(info.others, (other) => other.name), ["MacBook"]);
  // First join: both lists are kept.
  const items = Store.loadArray(ITEMS).map((item) => item.id).sort();
  assert.deepEqual(items, ["a", "b"]);
  assert.deepEqual(JSON.parse(JSON.stringify(seen)), [[ITEMS]]);
  // The tablet's file is on Drive with its data, next to the Mac's.
  const own = [...driveFiles.values()].find((file) => file.name !== "lowstate-device-dmac.json");
  assert.match(own.name, /^lowstate-device-d.+\.json$/);
  const parsed = JSON.parse(own.content);
  assert.equal(parsed.platform, "ios");
  assert.equal(parsed.name, "iPad");
  assert.deepEqual(JSON.parse(parsed.keys[ITEMS].value).map((item) => item.id).sort(), ["a", "b"]);
  assert.equal(parsed.keys[WATER].value, JSON.stringify({ "2026-11-29": 2 }));
  // Which device this is, and that it joined, are kept by the native side.
  assert.equal(nativeFiles.config.joined, true);
  assert.equal(nativeFiles.config.target.kind, "google");
});

test("later changes go both ways: newest change of each key wins", async () => {
  const driveFiles = new Map([["m1", macFile([{ id: "a", title: "From the Mac" }], 1000)]]);
  const { sync, Store } = setup({ driveFiles });
  await sync.googleLogin();

  // Changed on the iPad: goes out on the next exchange.
  Store.save(WATER, { "2026-11-29": 5 });
  Store.persist();
  await sync.now();
  const own = () => JSON.parse([...driveFiles.values()].find((file) => file.name !== "lowstate-device-dmac.json").content);
  assert.equal(own().keys[WATER].value, JSON.stringify({ "2026-11-29": 5 }));

  // Changed later on the Mac: comes in.
  driveFiles.set("m1", macFile([{ id: "a", title: "Renamed on the Mac" }], Date.now() + 60000));
  await sync.now();
  assert.equal(Store.loadArray(ITEMS).find((item) => item.id === "a").title, "Renamed on the Mac");
});

test("a refused sign-in reports the error and stays off", async () => {
  const { sync, calls } = setup({ signInError: "cancelled" });
  const info = await sync.googleLogin();
  assert.equal(info.error, "cancelled");
  assert.equal(info.target, null);
  assert.equal(calls.includes("drive:list"), false);
});

test("stopping disconnects and signs out", async () => {
  const { sync, calls } = setup();
  await sync.googleLogin();
  const info = await sync.stop();
  assert.equal(info.target, null);
  assert.equal(info.google.signedIn, false);
  assert.ok(calls.includes("googleSignOut"));
});
