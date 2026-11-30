// Sync on the iPhone/iPad app: the same engine as the desktop app
// (sync-core.js) and the same Google Drive files, so the phone or tablet is
// one more "computer" next to the Mac and the PC. The native side
// (LowstateGoogle.swift) signs in and talks to Drive; this file runs the
// engine in the page and offers the page the same `desktopSync` bridge the
// desktop app has. It does nothing outside the iOS app.
(function lowstateIOSSync(root) {
  const native = root.desktopStorage;
  const Sync = root.LowstateSync;
  const Store = root.LowstateStorage;
  if (!native || native.platform !== "ios" || typeof native.call !== "function" || !Sync || !Store) return;

  const FILE_PREFIX = "lowstate-device-";
  const SYNC_DELAY = 2000;
  const SYNC_INTERVAL = 30 * 1000;
  const RETRY = 10 * 1000;
  const fileName = (device) => `${FILE_PREFIX}${device}.json`;

  const incomingListeners = new Set();
  const statusListeners = new Set();
  let engine = null;
  let google = { configured: false, builtIn: true, signedIn: false, account: null };
  let changeTimer = null;
  let retryTimer = null;

  function failure(result) {
    const error = new Error(result?.detail || result?.error || "unavailable");
    error.code = result?.error || "unavailable";
    return error;
  }

  async function drive(op, args = {}) {
    const result = await native.call({ type: "drive", op, ...args });
    if (!result || result.error) throw failure(result);
    return result.result;
  }

  // Same contract as desktop-google.cjs driveTransport.
  function driveTransport(label) {
    let ownId = null;
    return {
      kind: "google",
      label,
      async readOthers(device) {
        const files = await drive("list");
        ownId = files.find((file) => file.name === fileName(device))?.id || ownId;
        const others = await Promise.all(files
          .filter((file) => file.name !== fileName(device))
          .map((file) => drive("download", { id: file.id }).then((text) => {
            try {
              return JSON.parse(text);
            } catch {
              return null;
            }
          }, () => null)));
        return others.filter((file) => Sync.isDeviceFile(file, device));
      },
      async writeOwn(file) {
        const content = JSON.stringify(file);
        if (!ownId) ownId = (await drive("list")).find((entry) => entry.name === fileName(file.device))?.id || null;
        if (ownId) await drive("update", { id: ownId, content });
        else ownId = await drive("create", { name: fileName(file.device), content });
      },
    };
  }

  // The engine's two files live on the native side; it reads them from
  // memory and every write is sent there.
  const ready = Promise.all([
    native.call({ type: "syncLoad" }).catch(() => ({})),
    native.call({ type: "googleInfo" }).catch(() => null),
  ]).then(([files, info]) => {
    if (info) google = { ...google, ...info };
    const kept = { config: files?.config || null, meta: files?.meta || null };
    let transport = null;
    engine = Sync.createSync({
      configFile: "config",
      metaFile: "meta",
      files: {
        read: (name) => (kept[name] ? JSON.parse(JSON.stringify(kept[name])) : null),
        write: (name, value) => {
          kept[name] = value;
          native.call({ type: "syncWrite", name, value }).catch(() => {});
        },
      },
      loadData: () => Store.collect(),
      // What came in is applied after the exchange (see run()).
      saveData: () => {},
      restorePoint: (data) => native.saveRestorePoint(data),
      hostname: native.device || "iPhone",
      platform: "ios",
      transportFor: (target) => {
        if (target?.kind !== "google") throw new Error(`No transport for ${target?.kind}`);
        if (!transport || transport.label !== (target.label || null)) transport = driveTransport(target.label || null);
        return transport;
      },
    });
  });

  function info() {
    return { ...(engine ? engine.info() : { target: null, state: "off", others: [] }), suggestions: [], folders: false, google };
  }

  function announce() {
    const payload = info();
    statusListeners.forEach((listener) => listener(payload));
  }

  // Takes in what another device changed: into the page's store, then into
  // the file on this device right away (so a later wipe of the page's store
  // can't bring back the older values), then the page shows it.
  function apply(incoming) {
    if (!incoming || !Object.keys(incoming).length) return;
    Store.applyIncoming(incoming);
    Store.persist();
    const payload = info();
    incomingListeners.forEach((listener) => listener(incoming, payload));
  }

  async function run() {
    clearTimeout(changeTimer);
    changeTimer = null;
    await ready;
    if (!engine.active) return info();
    const { incoming } = await engine.sync().catch(() => ({ incoming: {} }));
    apply(incoming);
    clearTimeout(retryTimer);
    retryTimer = engine.info().state === "unavailable" ? setTimeout(run, RETRY) : null;
    announce();
    return info();
  }

  // Every local save is counted for the engine and synced shortly after.
  const saveSnapshot = native.saveSnapshot;
  native.saveSnapshot = function saveAndNote(data) {
    const result = saveSnapshot.call(native, data);
    if (engine?.active) {
      engine.noteLocal(data);
      if (!changeTimer) changeTimer = setTimeout(run, SYNC_DELAY);
    }
    return result;
  };

  ready.then(() => {
    if (engine.active) run();
  });
  setInterval(() => {
    if (document.visibilityState === "visible") run();
  }, SYNC_INTERVAL);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") run();
  });

  root.desktopSync = {
    get: async () => {
      await ready;
      return info();
    },
    // Folders a cloud app keeps in step don't exist on iOS.
    choose: async () => info(),
    use: async () => info(),
    googleClient: async () => info(),
    async googleLogin() {
      await ready;
      const result = await native.call({ type: "googleLogin" }).catch(() => ({ error: "failed" }));
      google = { ...google, ...((await native.call({ type: "googleInfo" }).catch(() => null)) || {}) };
      if (!result || result.error) return { ...info(), error: result?.error || "failed" };
      const { incoming } = await engine.connect({ kind: "google", label: result.account || null }).catch(() => ({ incoming: {} }));
      apply(incoming);
      announce();
      return info();
    },
    async googleCancel() {
      await native.call({ type: "googleCancel" }).catch(() => {});
      return info();
    },
    now: run,
    async stop() {
      await ready;
      engine.disconnect();
      // Stopping signs out here, as on the desktop.
      await native.call({ type: "googleSignOut" }).catch(() => {});
      google = { ...google, signedIn: false, account: null };
      return info();
    },
    onIncoming: (listener) => incomingListeners.add(listener),
    onStatus: (listener) => statusListeners.add(listener),
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
