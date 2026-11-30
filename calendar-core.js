// Read-only calendar subscriptions: everything that isn't fetching or
// storing — parsing iCalendar into plain events and keeping the list of
// calendars. Shared by the desktop app (desktop-calendars.cjs) and the iOS
// app (ios-calendars.js). Needs ical.js (`require` or the global ICAL).
(function exposeLowstateCalendars(root, factory) {
  const commonJS = typeof module === "object" && module.exports;
  const api = factory(commonJS ? require("ical.js") : root.ICAL);
  if (commonJS) module.exports = api;
  else root.LowstateCalendarCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, (ICAL) => {
const MAX_OCCURRENCES = 3000;
const DAY = 86400000;
// Events are expanded for this window around "now".
const WINDOW_PAST_DAYS = 62;
const WINDOW_FUTURE_DAYS = 400;

class CalendarError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

// webcal:// is how calendar apps advertise subscription links; it is plain
// https underneath. Anything that isn't https is refused.
function normalizeCalendarUrl(input) {
  const text = String(input || "").trim().replace(/^webcals?:\/\//i, "https://");
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  return url.protocol === "https:" && url.hostname ? url.toString() : null;
}

function maskUrl(url) {
  try {
    return `${new URL(url).hostname}/…`;
  } catch {
    return "…";
  }
}

// ---------- parsing ----------

function isCancelled(component) {
  return String(component.getFirstPropertyValue("status") || "").toUpperCase() === "CANCELLED";
}

// Google and Outlook put HTML in descriptions; the app shows plain text.
const MAX_DESCRIPTION = 1000;
function plainDescription(text) {
  return String(text || "")
    .replace(/<br\s*\/?>|<\/p>|<\/div>|<\/li>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_DESCRIPTION);
}

// Video-call links, so a meeting can be joined from its details. Only these
// hosts are ever opened by the app.
const VIDEO_HOSTS = [
  "meet.google.com", "zoom.us", "teams.microsoft.com", "teams.live.com",
  "webex.com", "whereby.com", "meet.jit.si", "chime.aws", "meet.goto.com", "gotomeeting.com",
];
function isMeetingUrl(text) {
  try {
    const url = new URL(text);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" && VIDEO_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
  } catch {
    return false;
  }
}
function meetingLink(item) {
  const component = item.component;
  const candidates = [
    component.getFirstPropertyValue("x-google-conference"),
    component.getFirstPropertyValue("url"),
    item.location,
    item.description,
  ];
  for (const text of candidates) {
    const found = String(text || "").match(/https:\/\/[^\s<>"')]+/g) || [];
    const link = found.find(isMeetingUrl);
    if (link) return link;
  }
  return null;
}

function toEvent(calendarId, item, start, end) {
  const allDay = start.isDate;
  const base = {
    calendarId,
    title: String(item.summary || "").trim(),
    location: String(item.location || "").trim(),
    description: plainDescription(item.description),
    link: meetingLink(item),
    busy: String(item.component.getFirstPropertyValue("transp") || "").toUpperCase() !== "TRANSPARENT",
    allDay,
  };
  if (allDay) {
    const startDate = start.toString().slice(0, 10);
    // DTEND of an all-day event is exclusive; a missing one means one day.
    let endDate = end && end.isDate ? end.toString().slice(0, 10) : null;
    if (!endDate || endDate <= startDate) {
      const next = start.clone();
      next.day += 1;
      endDate = next.toString().slice(0, 10);
    }
    return { ...base, id: `${calendarId}:${item.uid}:${startDate}`, start: startDate, end: endDate };
  }
  const startAt = start.toJSDate();
  const endAt = end ? end.toJSDate() : new Date(startAt.getTime());
  return {
    ...base,
    id: `${calendarId}:${item.uid}:${startAt.toISOString()}`,
    start: startAt.toISOString(),
    end: (endAt > startAt ? endAt : startAt).toISOString(),
  };
}

function overlaps(event, from, to) {
  if (event.allDay) {
    const fromDay = from.toISOString().slice(0, 10);
    const toDay = to.toISOString().slice(0, 10);
    return event.end > fromDay && event.start <= toDay;
  }
  return new Date(event.end) >= from && new Date(event.start) <= to;
}

// Turns an iCalendar text into plain events between `from` and `to`,
// expanding recurrences (with EXDATEs and moved/cancelled occurrences).
function eventsFromCalendar(text, { calendarId = "cal", from, to }) {
  const root = new ICAL.Component(ICAL.parse(text));
  root.getAllSubcomponents("vtimezone").forEach((zone) => {
    const timezone = new ICAL.Timezone(zone);
    if (timezone.tzid && !ICAL.TimezoneService.has(timezone.tzid)) ICAL.TimezoneService.register(timezone);
  });

  const masters = new Map();
  const exceptions = [];
  root.getAllSubcomponents("vevent").forEach((component) => {
    const event = new ICAL.Event(component);
    if (!event.uid || !event.startDate) return;
    if (event.isRecurrenceException()) exceptions.push(event);
    else masters.set(event.uid, event);
  });
  const orphans = [];
  exceptions.forEach((exception) => {
    const master = masters.get(exception.uid);
    if (master) master.relateException(exception);
    else orphans.push(exception);
  });

  const out = [];
  const push = (event) => {
    if (overlaps(event, from, to)) out.push(event);
  };

  [...masters.values(), ...orphans].forEach((event) => {
    if (!event.isRecurring() || event.isRecurrenceException()) {
      if (!isCancelled(event.component)) push(toEvent(calendarId, event, event.startDate, event.endDate));
      return;
    }
    const iterator = event.iterator();
    let next;
    let count = 0;
    while ((next = iterator.next()) && count++ < MAX_OCCURRENCES) {
      if (next.toJSDate() > to) break;
      const details = event.getOccurrenceDetails(next);
      if (isCancelled(details.item.component)) continue;
      push(toEvent(calendarId, details.item, details.startDate, details.endDate));
    }
  });

  return out.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
}

function expansionWindow(now = Date.now()) {
  return { from: new Date(now - WINDOW_PAST_DAYS * DAY), to: new Date(now + WINDOW_FUTURE_DAYS * DAY) };
}

// ---------- subscriptions ----------

const COLORS = ["#34508a", "#d64a32", "#7c8c4a", "#e2a43a", "#8b78bd", "#3e9aa8", "#e59aa6", "#8d8a85"];

// `encrypt`/`decrypt` wrap the place secrets are kept (Electron's safeStorage
// on the desktop; the iOS app keeps the whole list in the keychain).
// `files.read/write` hold the list and the events cache; `fetchText` gets a
// calendar's text (Node on the desktop, native code on iOS, where a page
// can't: calendar feeds have no CORS).
function createCalendarStore({ file, cacheFile, files, encrypt, decrypt, fetchText, now = () => Date.now() }) {
  const readJson = (name, fallback) => files.read(name) ?? fallback;
  const writeJson = (name, value) => files.write(name, value);
  let calendars = (readJson(file, {}).calendars || []).filter((calendar) => calendar && calendar.id && calendar.secret);
  let cache = readJson(cacheFile, {});
  if (!cache || typeof cache !== "object") cache = {};

  const save = () => writeJson(file, { version: 1, calendars });
  const saveCache = () => writeJson(cacheFile, cache);
  const urlOf = (calendar) => decrypt(calendar.secret);

  function publicInfo(calendar) {
    let host = "…";
    try {
      host = maskUrl(urlOf(calendar));
    } catch {
      // A secret that can't be decrypted (e.g. moved to another machine)
      // shows up as an error on the next refresh.
    }
    return {
      id: calendar.id,
      name: calendar.name,
      color: calendar.color,
      enabled: calendar.enabled !== false,
      host,
      lastSync: calendar.lastSync || null,
      error: calendar.error || null,
      count: cache[calendar.id]?.events?.length || 0,
    };
  }

  async function load(calendar) {
    let url;
    try {
      url = urlOf(calendar);
    } catch {
      throw new CalendarError("decrypt");
    }
    const text = await fetchText(url);
    let events;
    try {
      events = eventsFromCalendar(text, { calendarId: calendar.id, ...expansionWindow(now()) });
    } catch {
      throw new CalendarError("not-calendar");
    }
    cache[calendar.id] = { events, syncedAt: now() };
    return events;
  }

  return {
    list: () => calendars.map(publicInfo),

    // For an encrypted backup only: names, colors and the links themselves.
    exportAll() {
      return calendars.flatMap((calendar) => {
        try {
          return [{ name: calendar.name, color: calendar.color, enabled: calendar.enabled !== false, url: urlOf(calendar) }];
        } catch {
          return [];
        }
      });
    },

    // Making this computer's calendars match a list from another computer
    // (calendar sync): missing ones are added, names/colors/on-off follow
    // the list, and — unless `keepLocal` (the first time, when both sides
    // are kept) — ones not in the list are removed. Returns what changed.
    syncTo(list, { keepLocal = false } = {}) {
      const wanted = new Map();
      (Array.isArray(list) ? list : []).forEach((entry) => {
        const url = normalizeCalendarUrl(entry?.url);
        if (url) wanted.set(url, entry);
      });
      let changed = 0;
      const kept = [];
      calendars.forEach((calendar) => {
        let url = null;
        try {
          url = urlOf(calendar);
        } catch {
          // Unreadable here: left alone.
        }
        const entry = url && wanted.get(url);
        if (entry) {
          const next = {
            ...calendar,
            name: String(entry.name || "").trim().slice(0, 60) || calendar.name,
            color: COLORS.includes(entry.color) ? entry.color : calendar.color,
            enabled: entry.enabled !== false,
          };
          if (next.name !== calendar.name || next.color !== calendar.color || next.enabled !== (calendar.enabled !== false)) changed += 1;
          kept.push(next);
          wanted.delete(url);
        } else if (keepLocal || !url) {
          kept.push(calendar);
        } else {
          delete cache[calendar.id];
          changed += 1;
        }
      });
      calendars = kept;
      const added = this.restore([...wanted.values()]);
      if (changed) {
        save();
        saveCache();
      }
      return changed + added;
    },

    // Restoring them: links already here are skipped; events come with the
    // next refresh.
    restore(list) {
      let added = 0;
      (Array.isArray(list) ? list : []).forEach((entry) => {
        const normalized = normalizeCalendarUrl(entry?.url);
        if (!normalized) return;
        const exists = calendars.some((calendar) => {
          try {
            return urlOf(calendar) === normalized;
          } catch {
            return false;
          }
        });
        if (exists) return;
        calendars = [...calendars, {
          id: `cal-${now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
          name: String(entry.name || "").trim().slice(0, 60) || maskUrl(normalized).replace("/…", ""),
          color: COLORS.includes(entry.color) ? entry.color : COLORS[calendars.length % COLORS.length],
          enabled: entry.enabled !== false,
          secret: encrypt(normalized),
        }];
        added += 1;
      });
      if (added) save();
      return added;
    },

    events: () => calendars
      .filter((calendar) => calendar.enabled !== false)
      .flatMap((calendar) => cache[calendar.id]?.events || []),

    async add({ name, color, url }) {
      const normalized = normalizeCalendarUrl(url);
      if (!normalized) return { ok: false, error: "invalid-url" };
      if (calendars.some((calendar) => {
        try {
          return urlOf(calendar) === normalized;
        } catch {
          return false;
        }
      })) return { ok: false, error: "duplicate" };
      const calendar = {
        id: `cal-${now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        name: String(name || "").trim().slice(0, 60) || maskUrl(normalized).replace("/…", ""),
        color: COLORS.includes(color) ? color : COLORS[calendars.length % COLORS.length],
        enabled: true,
        secret: encrypt(normalized),
      };
      try {
        await load(calendar);
      } catch (error) {
        return { ok: false, error: error.code || "network" };
      }
      calendar.lastSync = now();
      calendars = [...calendars, calendar];
      save();
      saveCache();
      return { ok: true, calendar: publicInfo(calendar) };
    },

    update(id, changes = {}) {
      calendars = calendars.map((calendar) => {
        if (calendar.id !== id) return calendar;
        const next = { ...calendar };
        if (typeof changes.name === "string" && changes.name.trim()) next.name = changes.name.trim().slice(0, 60);
        if (COLORS.includes(changes.color)) next.color = changes.color;
        if (typeof changes.enabled === "boolean") next.enabled = changes.enabled;
        return next;
      });
      save();
    },

    remove(id) {
      calendars = calendars.filter((calendar) => calendar.id !== id);
      delete cache[id];
      save();
      saveCache();
    },

    // Fetches every enabled calendar; a failure keeps the last good events
    // and records the error to show in Settings.
    async refresh() {
      await Promise.all(calendars.filter((calendar) => calendar.enabled !== false).map(async (calendar) => {
        try {
          await load(calendar);
          calendar.lastSync = now();
          calendar.error = null;
        } catch (error) {
          calendar.error = error.code || "network";
        }
      }));
      save();
      saveCache();
    },
  };
}

  return {
    CalendarError,
    normalizeCalendarUrl,
    maskUrl,
    isMeetingUrl,
    eventsFromCalendar,
    expansionWindow,
    createCalendarStore,
    CALENDAR_COLORS: COLORS,
  };
});
