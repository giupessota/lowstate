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

// Calendars on iOS: ical.js (MPL-2.0, unchanged) and the shared calendar
// code, loaded before app.js only in the app's copy of the page.
const IOS_SCRIPTS = ["calendar-core.js", "seal.js", "ios-calendars.js"];
IOS_SCRIPTS.forEach((file) => fs.copyFileSync(path.join(root, file), path.join(out, file)));
fs.mkdirSync(path.join(out, "vendor"), { recursive: true });
fs.copyFileSync(path.join(root, "node_modules", "ical.js", "dist", "ical.es5.min.cjs"), path.join(out, "vendor", "ical.min.js"));
const page = path.join(out, "index.html");
const html = fs.readFileSync(page, "utf8");
const tags = ["vendor/ical.min.js", ...IOS_SCRIPTS].map((src) => `<script src="${src}"></script>`).join("\n    ");
if (!html.includes('<script src="app.js"></script>')) throw new Error("index.html: app.js script tag not found");
fs.writeFileSync(page, html.replace('<script src="app.js"></script>', `${tags}\n    <script src="app.js"></script>`));
DIRS.forEach((dir) => fs.cpSync(path.join(root, dir), path.join(out, dir), { recursive: true }));
// The iOS app's Google client ID (not a secret, but kept out of the
// repository like the desktop's google-client.json). Without it, Google sync
// is simply unavailable in that build.
const iosClient = path.join(root, "google-ios-client.json");
if (fs.existsSync(iosClient)) fs.copyFileSync(iosClient, path.join(out, "google-ios-client.json"));
console.log(`www/ ready (${FILES.length} files, ${DIRS.join(", ")})`);
