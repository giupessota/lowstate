// Calendars on the iPhone/iPad app: the same `desktopCalendars` bridge the
// desktop app offers (see main.cjs), built from the shared calendar code
// (calendar-core.js) and the same password sealing (seal.js). The native
// side fetches the feeds (pages can't: no CORS) and keeps the list with its
// secret links and the sync password in the device's keychain. It does
// nothing outside the iOS app.
(function lowstateIOSCalendars(root) {
  const native = root.desktopStorage;
  const Core = root.LowstateCalendarCore;
  const Seal = root.LowstateSeal;
  const Store = root.LowstateStorage;
  if (!native || native.platform !== "ios" || typeof native.call !== "function" || !Core || !Seal || !Store) return;

  const CAL_SYNC_KEY = "type-todo.sync.calendars.v1";
  const REFRESH_EVERY = 15 * 60 * 1000;
  const updateListeners = new Set();
  const sealedListeners = new Set();
  let store = null;
  let password = null;
  let refreshing = null;
  let refreshedAt = 0;
  // The list as last sealed or received, so an unchanged one isn't sent again.
  let syncedList = null;

  // The links already live in the keychain with the whole list.
  const encrypt = (text) => `p:${btoa(unescape(encodeURIComponent(text)))}`;
  const decrypt = (value) => decodeURIComponent(escape(atob(String(value).slice(2))));

  async function fetchText(url) {
    const result = await native.call({ type: "calendarFetch", url }).catch(() => ({ error: "network" }));
    if (!result || result.error) throw new Core.CalendarError(result?.error || "network");
    return result.text;
  }

  const ready = native.call({ type: "calendarsLoad" }).catch(() => ({})).then((loaded) => {
    const kept = { calendars: loaded?.calendars || null, cache: loaded?.cache || null };
    password = typeof loaded?.password === "string" ? loaded.password : null;
    store = Core.createCalendarStore({
      file: "calendars",
      cacheFile: "cache",
      files: {
        read: (name) => (kept[name] ? JSON.parse(JSON.stringify(kept[name])) : null),
        write: (name, value) => {
          kept[name] = value;
          native.call({ type: "calendarsWrite", name, value }).catch(() => {});
        },
      },
      encrypt,
      decrypt,
      fetchText,
    });
  });

  const payload = () => ({ calendars: store.list(), events: store.events() });
  const announce = () => {
    const next = payload();
    updateListeners.forEach((listener) => listener(next));
  };
  const listKey = (list) => JSON.stringify([...list]
    .sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0))
    .map((entry) => [entry.url, entry.name, entry.color, entry.enabled !== false]));

  function refresh() {
    if (!refreshing) {
      refreshing = store.refresh().catch(() => {}).finally(() => {
        refreshing = null;
        refreshedAt = Date.now();
        announce();
      });
    }
    return refreshing;
  }

  // This device's calendars changed: seal the list and hand it to the page,
  // which saves it, so sync carries it to the computers.
  async function push() {
    if (!password) return;
    const list = store.exportAll();
    const key = listKey(list);
    if (key === syncedList) return;
    syncedList = key;
    const sealed = JSON.stringify(await Seal.seal(list, password));
    sealedListeners.forEach((listener) => listener(CAL_SYNC_KEY, sealed));
  }

  // A sealed list from a computer: open it and follow it (the first time,
  // keep both sides and send the result back).
  async function applyRemote(value, { join = false } = {}) {
    if (!password || !value) return { ok: false, error: "no-password" };
    let list;
    try {
      list = await Seal.open(JSON.parse(value), password);
    } catch (error) {
      return { ok: false, error: error.code || "password" };
    }
    const changed = store.syncTo(list, { keepLocal: join });
    syncedList = join ? null : listKey(list);
    if (changed) {
      announce();
      refresh();
    }
    if (join) await push();
    return { ok: true };
  }

  const syncInfo = (extra = {}) => ({ on: Boolean(password), remote: Boolean(Store.getRaw(CAL_SYNC_KEY)), count: store.list().length, ...extra });

  async function setPassword(value) {
    password = value;
    await native.call({ type: "calendarPassword", value }).catch(() => {});
  }

  ready.then(() => {
    // Calendars that came from a computer while this app was closed.
    const remote = Store.getRaw(CAL_SYNC_KEY);
    if (password && remote) applyRemote(remote);
    setTimeout(refresh, 3000);
    setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, REFRESH_EVERY);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && Date.now() - refreshedAt > 5 * 60 * 1000) refresh();
    });
  });

  // A new sealed list arriving through sync (the page reloads right after;
  // the check at startup above covers that case too).
  root.desktopSync?.onIncoming?.((changes) => {
    if (typeof changes[CAL_SYNC_KEY] === "string") ready.then(() => applyRemote(changes[CAL_SYNC_KEY]));
  });

  root.desktopCalendars = {
    get: async () => {
      await ready;
      return payload();
    },
    async add(input) {
      await ready;
      const { name, color, url } = input || {};
      const result = await store.add({ name: String(name || ""), color: String(color || ""), url: String(url || "") });
      if (result.ok) {
        announce();
        push();
      }
      return result;
    },
    async update(id, changes) {
      await ready;
      store.update(String(id), changes && typeof changes === "object" ? changes : {});
      push();
      return payload();
    },
    async remove(id) {
      await ready;
      store.remove(String(id));
      push();
      return payload();
    },
    async refresh() {
      await ready;
      await refresh();
      return payload();
    },
    async sealBackup(backupPassword) {
      await ready;
      const list = store.exportAll();
      if (!list.length) return { ok: true, sealed: null, count: 0 };
      try {
        return { ok: true, sealed: await Seal.seal(list, String(backupPassword || "")), count: list.length };
      } catch (error) {
        return { ok: false, error: error.code || "failed" };
      }
    },
    async openBackup(sealed, backupPassword) {
      await ready;
      try {
        const added = store.restore(await Seal.open(sealed, String(backupPassword || "")));
        if (added) {
          refresh();
          push();
        }
        return { ok: true, added };
      } catch (error) {
        return { ok: false, error: error.code || "failed" };
      }
    },
    async syncGet() {
      await ready;
      return syncInfo();
    },
    async syncEnable(value) {
      await ready;
      if (typeof value !== "string" || value.length < 4) return syncInfo({ error: "password-short" });
      await setPassword(value);
      syncedList = null;
      const remote = Store.getRaw(CAL_SYNC_KEY);
      if (remote) {
        const result = await applyRemote(remote, { join: true });
        if (!result.ok) {
          await setPassword(null);
          return syncInfo({ error: result.error });
        }
      } else {
        await push();
      }
      return syncInfo();
    },
    async syncDisable() {
      await ready;
      await setPassword(null);
      syncedList = null;
      return syncInfo();
    },
    onSealed: (listener) => sealedListeners.add(listener),
    onUpdate: (listener) => updateListeners.add(listener),
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
