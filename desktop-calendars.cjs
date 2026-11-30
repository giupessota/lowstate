// Read-only calendar subscriptions for the desktop app.
//
// People paste a calendar's secret iCal address (Google "Secret address in
// iCal format", Outlook "Publish calendar → ICS", iCloud public calendar).
// The main process fetches and parses it — browsers can't, Google's feed has
// no CORS — and hands the renderer plain events. The address is a password
// to the calendar, so it never leaves this process: it is stored encrypted
// when the OS offers it, kept out of the renderer's backups, and only a
// masked host is ever shown.

const fs = require("fs");
const https = require("https");
const path = require("path");
const core = require("./calendar-core.js");

const { CalendarError, normalizeCalendarUrl, maskUrl, isMeetingUrl, eventsFromCalendar, expansionWindow, CALENDAR_COLORS } = core;

const MAX_BYTES = 10 * 1024 * 1024;
const FETCH_TIMEOUT = 20000;

function fetchCalendar(url, { redirects = 5, timeout = FETCH_TIMEOUT } = {}) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, {
      headers: { "User-Agent": "Lowstate", Accept: "text/calendar, text/plain, */*" },
      timeout,
    }, (response) => {
      const { statusCode = 0, headers } = response;
      if (statusCode >= 300 && statusCode < 400 && headers.location) {
        response.resume();
        if (redirects <= 0) return reject(new CalendarError("network"));
        const next = normalizeCalendarUrl(new URL(headers.location, url).toString());
        if (!next) return reject(new CalendarError("invalid-url"));
        return resolve(fetchCalendar(next, { redirects: redirects - 1, timeout }));
      }
      if (statusCode !== 200) {
        response.resume();
        const code = statusCode === 401 || statusCode === 403 ? "forbidden" : statusCode === 404 ? "not-found" : "http";
        return reject(new CalendarError(code));
      }
      let size = 0;
      const chunks = [];
      response.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_BYTES) {
          request.destroy();
          reject(new CalendarError("too-large"));
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        if (!/BEGIN:VCALENDAR/i.test(text)) reject(new CalendarError("not-calendar"));
        else resolve(text);
      });
      response.on("error", () => reject(new CalendarError("network")));
    });
    request.on("timeout", () => {
      request.destroy();
      reject(new CalendarError("timeout"));
    });
    request.on("error", () => reject(new CalendarError("network")));
  });
}

// ---------- calendars in a backup, behind a password ----------
// The links are secrets, so a backup only carries them encrypted with a key
// derived from a password the person chooses (scrypt → AES-256-GCM).
const crypto = require("crypto");
const SEAL_VERSION = 1;

function sealSecrets(value, password) {
  if (typeof password !== "string" || password.length < 4) throw new CalendarError("password-short");
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(password, salt, 32);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return {
    v: SEAL_VERSION,
    kdf: "scrypt",
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: data.toString("base64"),
  };
}

function openSecrets(sealed, password) {
  if (!sealed || sealed.v !== SEAL_VERSION || sealed.kdf !== "scrypt") throw new CalendarError("sealed-format");
  try {
    const key = crypto.scryptSync(String(password || ""), Buffer.from(sealed.salt, "base64"), 32);
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(sealed.iv, "base64"));
    decipher.setAuthTag(Buffer.from(sealed.tag, "base64"));
    const text = Buffer.concat([decipher.update(Buffer.from(sealed.data, "base64")), decipher.final()]).toString("utf8");
    return JSON.parse(text);
  } catch {
    throw new CalendarError("password");
  }
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value), { mode: 0o600 });
  fs.renameSync(temporary, file);
}

// The desktop's store: the list and the events cache are files on disk.
function createCalendarStore({ file, cacheFile, encrypt, decrypt, fetchText = fetchCalendar, now = () => Date.now() }) {
  return core.createCalendarStore({ file, cacheFile, files: { read: (name) => readJson(name, null), write: writeJson }, encrypt, decrypt, fetchText, now });
}

// What the little desk screen gets of the calendars (lowstate-agenda.json in
// the Drive app folder): the next days' meetings with title and time only —
// no links, places or notes, and never the calendars' secret addresses.
// Timed events keep their UTC instants; all-day ones their dates.
const AGENDA_DAYS = 8;
const AGENDA_MAX = 120;

function gadgetAgenda(events, now = new Date(), days = AGENDA_DAYS) {
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const to = new Date(from.getFullYear(), from.getMonth(), from.getDate() + days);
  const day = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const fromDay = day(from);
  const toDay = day(to);
  const kept = (events || []).filter((event) => {
    if (!event || typeof event.start !== "string" || typeof event.end !== "string") return false;
    if (event.allDay) return event.end > fromDay && event.start < toDay;
    const start = new Date(event.start);
    const end = new Date(event.end);
    return end > from && start < to;
  }).sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0))
    .slice(0, AGENDA_MAX)
    .map((event) => ({
      title: String(event.title || "").slice(0, 120),
      start: event.start,
      end: event.end,
      allDay: Boolean(event.allDay),
      busy: event.busy !== false,
    }));
  return { app: "lowstate", kind: "agenda", version: 1, from: fromDay, to: toDay, events: kept };
}

module.exports = {
  gadgetAgenda,
  sealSecrets,
  openSecrets,
  CalendarError,
  normalizeCalendarUrl,
  maskUrl,
  isMeetingUrl,
  fetchCalendar,
  eventsFromCalendar,
  expansionWindow,
  createCalendarStore,
  CALENDAR_COLORS,
};
