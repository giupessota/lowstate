// Copies the web app (the same files the desktop app and the PWA use) into
// www/, the folder Capacitor packs into the iPhone/iPad app.
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const out = path.join(root, "www");
const FILES = ["index.html", "styles.css", "storage.js", "i18n.js", "core.js", "planner.js", "sync-core.js", "ios-sync.js", "app.js", "manifest.webmanifest"];
const DIRS = ["assets"];

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
FILES.forEach((file) => fs.copyFileSync(path.join(root, file), path.join(out, file)));
DIRS.forEach((dir) => fs.cpSync(path.join(root, dir), path.join(out, dir), { recursive: true }));
// The iOS app's Google client ID (not a secret, but kept out of the
// repository like the desktop's google-client.json). Without it, Google sync
// is simply unavailable in that build.
const iosClient = path.join(root, "google-ios-client.json");
if (fs.existsSync(iosClient)) fs.copyFileSync(iosClient, path.join(out, "google-ios-client.json"));
console.log(`www/ ready (${FILES.length} files, ${DIRS.join(", ")})`);
