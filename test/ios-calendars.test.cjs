// Calendars in the iPhone/iPad app (ios-calendars.js) against a fake native
// side: a feed to fetch, the keychain as a map. The sealed list must be the
// desktop's format both ways.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const CalendarCore = require("../calendar-core.js");
const Seal = require("../seal.js");
const { createStorage } = require("../storage.js");
const { sealSecrets, openSecrets } = require("../desktop-calendars.cjs");

const code = fs.readFileSync(path.join(__dirname, "..", "ios-calendars.js"), "utf8");
const CAL_SYNC_KEY = "type-todo.sync.calendars.v1";
const FEED_URL = "https://calendar.example.com/secret/work.ics";
const OTHER_URL = "https://calendar.example.com/secret/home.ics";

function feed(title) {
  const start = new Date(Date.now() + 2 * 86400000).toISOString().replace(/[-:]/g, "").slice(0, 15);
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", `UID:${title}@example.com`, `DTSTART:${start}Z`,
    `DTEND:${start}Z`, `SUMMARY:${title}`, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
}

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

function setup({ stored = {}, synced = null } = {}) {
  const keychain = { calendars: stored.calendars || null, password: stored.password || null };
  const feeds = { [FEED_URL]: feed("Weekly"), [OTHER_URL]: feed("Dentist") };
  const native = {
    platform: "ios",
    loadSnapshot: () => ({ data: {} }),
    saveSnapshot: () => ({ ok: true }),
    async call(message) {
      switch (message.type) {
        case "calendarsLoad": return { calendars: keychain.calendars, cache: null, password: keychain.password };
        case "calendarsWrite": if (message.name === "calendars") keychain.calendars = message.value; return { ok: true };
        case "calendarPassword": keychain.password = message.value; return { ok: true };
        case "calendarFetch": return feeds[message.url] ? { text: feeds[message.url] } : { error: "not-found" };
        default: return { ok: false };
      }
    },
  };
  const Store = createStorage(fakeLocalStorage(), native, { schedule: () => 0, cancel: () => {} });
  if (synced) Store.setRaw(CAL_SYNC_KEY, synced);
  const context = {
    desktopStorage: native,
    LowstateCalendarCore: CalendarCore,
    LowstateSeal: Seal,
    LowstateStorage: Store,
    document: { visibilityState: "hidden", addEventListener() {} },
    setTimeout: () => 0,
    setInterval: () => 0,
    btoa,
    atob,
  };
  context.globalThis = context;
  vm.runInNewContext(code, context);
  const sealed = [];
  context.desktopCalendars.onSealed((key, value) => sealed.push([key, value]));
  return { api: context.desktopCalendars, keychain, sealed, Store };
}

test("adding a calendar fetches it, keeps the link in the keychain and shows its events", async () => {
  const { api, keychain } = setup();
  const result = await api.add({ name: "Work", url: FEED_URL.replace("https://", "webcal://") });
  assert.equal(result.ok, true);
  const { calendars, events } = await api.get();
  assert.equal(calendars.length, 1);
  assert.equal(calendars[0].host, "calendar.example.com/…");
  assert.deepEqual(Array.from(events, (event) => event.title), ["Weekly"]);
  // Only a masked host reaches the page's list; the link itself is stored.
  assert.equal(JSON.stringify(calendars).includes("secret"), false);
  assert.equal(keychain.calendars.calendars.length, 1);
});

test("a feed that can't be fetched is refused with the desktop's error code", async () => {
  const { api } = setup();
  const result = await api.add({ url: "https://calendar.example.com/missing.ics" });
  assert.equal(result.ok, false);
  assert.equal(result.error, "not-found");
});

test("turning sync on with the computers' sealed list joins both sides and sends the result back", async () => {
  const fromComputer = JSON.stringify(sealSecrets([{ name: "Work", color: "#34508a", enabled: true, url: FEED_URL }], "segredo123"));
  const { api, sealed, keychain } = setup({ synced: fromComputer });
  await api.add({ name: "Home", url: OTHER_URL });
  assert.equal((await api.syncGet()).remote, true);

  const wrong = await api.syncEnable("errada123");
  assert.equal(wrong.error, "password");
  assert.equal(wrong.on, false);

  const info = await api.syncEnable("segredo123");
  assert.equal(info.on, true);
  assert.equal(info.count, 2);
  assert.equal(keychain.password, "segredo123");
  // The joined list goes out sealed, readable by the computers.
  const [key, value] = sealed.at(-1);
  assert.equal(key, CAL_SYNC_KEY);
  const list = openSecrets(JSON.parse(value), "segredo123");
  assert.deepEqual(list.map((entry) => entry.url).sort(), [OTHER_URL, FEED_URL].sort());
});

test("with no list from the computers, turning sync on seals this device's list", async () => {
  const { api, sealed } = setup();
  await api.add({ name: "Work", url: FEED_URL });
  await api.syncEnable("segredo123");
  assert.equal(sealed.length, 1);
  assert.equal(openSecrets(JSON.parse(sealed[0][1]), "segredo123")[0].url, FEED_URL);
  // Unchanged list: not sealed again.
  await api.update("nope", {});
  assert.equal(sealed.length, 1);
});

test("a backup's sealed calendars can be restored, and this device's sealed for a backup", async () => {
  const { api } = setup();
  const restored = await api.openBackup(sealSecrets([{ name: "Work", url: FEED_URL }], "backup123"), "backup123");
  assert.deepEqual({ ok: restored.ok, added: restored.added }, { ok: true, added: 1 });
  const backup = await api.sealBackup("backup123");
  assert.equal(backup.count, 1);
  assert.equal(openSecrets(backup.sealed, "backup123")[0].url, FEED_URL);
});
