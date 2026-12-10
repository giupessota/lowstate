const test = require("node:test");
const assert = require("node:assert/strict");
const { toISODate } = require("../core.js");
const P = require("../planner.js");

// Tuesday, 20 Oct 2026, 14:30 local time
const NOW = new Date(2026, 9, 20, 14, 30);

test("weeks start on the configured weekday", () => {
  assert.equal(toISODate(P.startOfWeek(NOW, 1)), "2026-10-19");
  assert.equal(toISODate(P.startOfWeek(NOW, 0)), "2026-10-18");
  // A Sunday belongs to the week that started the previous Monday.
  assert.equal(toISODate(P.startOfWeek(new Date(2026, 9, 25), 1)), "2026-10-19");
  const days = P.weekDays(NOW, 1).map(toISODate);
  assert.deepEqual(days, ["2026-10-19", "2026-10-20", "2026-10-21", "2026-10-22", "2026-10-23", "2026-10-24", "2026-10-25"]);
});

test("ISO week numbers", () => {
  assert.equal(P.isoWeekNumber(NOW), 43);
  assert.equal(P.isoWeekNumber(new Date(2026, 0, 1)), 1);
  assert.equal(P.isoWeekNumber(new Date(2027, 0, 1)), 53);
});

test("time helpers validate and convert", () => {
  assert.equal(P.isTime("09:30"), true);
  assert.equal(P.isTime("24:00"), false);
  assert.equal(P.timeToMinutes("09:30"), 570);
  assert.equal(P.minutesToTime(570), "09:30");
  assert.equal(P.minutesToTime(2000), "23:59");
});

test("normalizeItem drops time data that cannot apply", () => {
  const item = P.normalizeItem({ title: "  Call  ", date: null, start: "09:00", duration: 30 }, 1);
  assert.equal(item.title, "Call");
  assert.equal(item.start, null);
  assert.equal(item.duration, null);
  assert.equal(P.normalizeItem({ title: "x", date: "2026-02-30" }).date, null);
  const timed = P.normalizeItem({ title: "x", date: "2026-10-20", start: "09:00", duration: 45 });
  assert.equal(timed.start, "09:00");
  assert.equal(timed.duration, 45);
});

test("days list untimed tasks first, then timed items by start", () => {
  const items = [
    P.normalizeItem({ id: "b", title: "b", date: "2026-10-20", start: "14:00" }),
    P.normalizeItem({ id: "a", title: "a", date: "2026-10-20", order: 10 }),
    P.normalizeItem({ id: "c", title: "c", date: "2026-10-20", start: "09:00" }),
    P.normalizeItem({ id: "d", title: "d", date: "2026-10-20", order: 0 }),
    P.normalizeItem({ id: "e", title: "e", date: "2026-10-21" }),
  ];
  assert.deepEqual(P.itemsForDay(items, "2026-10-20").map((item) => item.id), ["d", "a", "c", "b"]);
});

test("createItem appends to the end of its bucket", () => {
  const items = [P.normalizeItem({ id: "a", title: "a", date: "2026-10-20", order: 30 })];
  assert.equal(P.createItem(items, { title: "b", date: "2026-10-20" }).order, 40);
  assert.equal(P.createItem(items, { title: "c" }).order, 0);
});

test("moveItem reschedules and reorders the target day", () => {
  const items = [
    P.normalizeItem({ id: "a", title: "a", date: "2026-10-20", order: 0 }),
    P.normalizeItem({ id: "b", title: "b", date: "2026-10-20", order: 10 }),
    P.normalizeItem({ id: "x", title: "x", date: null, order: 0 }),
  ];
  const moved = P.moveItem(items, "x", { date: "2026-10-20", beforeId: "b" });
  assert.deepEqual(P.itemsForDay(moved, "2026-10-20").map((item) => item.id), ["a", "x", "b"]);
  assert.equal(P.inboxItems(moved).length, 0);
  // Original array is not mutated.
  assert.equal(items[2].date, null);
});

test("moving back to the inbox clears time and completion", () => {
  const items = [P.normalizeItem({ id: "a", title: "a", date: "2026-10-20", start: "10:00", duration: 30, done: true, doneAt: 5 })];
  const [item] = P.moveItem(items, "a", { date: null });
  assert.deepEqual([item.date, item.start, item.duration, item.done], [null, null, null, false]);
});

test("completing an unscheduled item puts it on today", () => {
  const item = P.normalizeItem({ title: "a" });
  const done = P.toggleDone(item, "2026-10-20", 99);
  assert.equal(done.done, true);
  assert.equal(done.date, "2026-10-20");
  assert.equal(P.toggleDone(done, "2026-10-20").done, false);
});

test("overdue lists past, unfinished items oldest first", () => {
  const items = [
    P.normalizeItem({ id: "old", title: "a", date: "2026-10-01" }),
    P.normalizeItem({ id: "older", title: "b", date: "2026-09-30" }),
    P.normalizeItem({ id: "done", title: "c", date: "2026-10-01", done: true }),
    P.normalizeItem({ id: "today", title: "d", date: "2026-10-20" }),
  ];
  assert.deepEqual(P.overdueItems(items, "2026-10-20").map((item) => item.id), ["older", "old"]);
});

test("parseCapture understands time, date, urgency and category", () => {
  assert.deepEqual(P.parseCapture("Dentist @tomorrow 14:30 #Health !urgent", NOW), {
    title: "Dentist",
    date: "2026-10-21",
    start: "14:30",
    priority: "urgent",
    category: "HEALTH",
    categories: ["HEALTH"],
  });
  assert.equal(P.parseCapture("Gym 7h", NOW).start, "07:00");
  assert.equal(P.parseCapture("Standup 9h30", NOW).start, "09:30");
  assert.equal(P.parseCapture("Buy 3 apples", NOW).start, null);
  assert.equal(P.parseCapture("Room 27h", NOW).start, null);
});

test("migrateLegacy converts 1.x tasks and categories", () => {
  const { items, categories } = P.migrateLegacy({
    todos: [
      { id: "1", title: "Report", dueDate: "2026-10-20", priority: "boss", category: "WORK", order: -200, createdAt: 200 },
      { id: "2", title: "Gym", dueDate: "2026-10-20", priority: "normal", category: null, order: -100, createdAt: 100 },
      { id: "3", title: "   ", dueDate: null },
      { id: "4", title: "Someday", dueDate: null, done: true, createdAt: 50 },
    ],
    categories: ["WORK", "HOME"],
    categoryColors: { WORK: "#c9dfd5" },
  });
  assert.deepEqual(categories, [
    { id: "work", name: "WORK", color: "#c9dfd5" },
    { id: "home", name: "HOME", color: P.PALETTE[1] },
  ]);
  assert.equal(items.length, 3);
  const report = items.find((item) => item.id === "1");
  assert.deepEqual([report.priority, report.category, report.date, report.order], ["urgent", "work", "2026-10-20", 0]);
  assert.equal(items.find((item) => item.id === "2").order, 10);
});

test("ISO week keys follow the ISO week-year", () => {
  assert.equal(P.isoWeekKey(NOW), "2026-W43");
  assert.equal(P.isoWeekKey(new Date(2027, 0, 1)), "2026-W53");
  assert.equal(P.isoWeekKey(new Date(2026, 11, 31)), "2026-W53");
  assert.equal(P.isoWeekKey(new Date(2025, 11, 29)), "2026-W01");
});

test("moon phase matches known 2026 new and full moons", () => {
  assert.equal(P.moonPhaseName(P.moonPhase(new Date(2026, 9, 10))), "new");
  assert.equal(P.moonPhaseName(P.moonPhase(new Date(2026, 9, 26))), "full");
  assert.equal(P.moonPhaseName(P.moonPhase(new Date(2026, 0, 3))), "full");
  assert.equal(P.moonPhaseName(P.moonPhase(new Date(2026, 1, 17))), "new");
  const phase = P.moonPhase(NOW);
  assert.ok(phase >= 0 && phase < 1);
});

test("moon path draws a crescent, a half and a full disc", () => {
  assert.match(P.moonLitPath(0.25), /A0 5/);
  // Full moon: left half arc, then the terminator sweeps back over the right half.
  assert.equal(P.moonLitPath(0.5), "M6 1A5 5 0 0 0 6 11A5 5 0 0 0 6 1Z");
  assert.ok(P.moonLitPath(0.1).startsWith("M6 1A5 5 0 0 1 6 11"));
  assert.ok(P.moonLitPath(0.9).startsWith("M6 1A5 5 0 0 0 6 11"));
});

test("US federal holidays, with the weekday off when one falls on a weekend", () => {
  const us = P.usHolidays(2026);
  assert.deepEqual(
    ["2026-01-01", "2026-01-19", "2026-02-16", "2026-05-25", "2026-06-19", "2026-07-03", "2026-07-04", "2026-09-07", "2026-10-12", "2026-11-11", "2026-11-26", "2026-12-25"].map((iso) => us.get(iso)),
    ["newYear", "mlk", "presidents", "memorial", "juneteenth", "independence:observed", "independence", "labor", "columbus", "veterans", "thanksgiving", "christmas"]);
  // 2027: Christmas on Saturday → Friday 24; New Year 2028 on Saturday → Friday 31 Dec 2027.
  assert.equal(P.usHolidays(2027).get("2027-12-24"), "christmas:observed");
  assert.equal(P.usHolidays(2027).get("2027-12-31"), "newYear:observed");
  assert.equal(P.usHolidays(2027).get("2027-07-05"), "independence:observed"); // Sunday → Monday
  assert.equal(P.usHolidays(2020).get("2020-06-19"), undefined); // Juneteenth from 2021
});

test("holiday names for Brazil, the US or both", () => {
  assert.equal(P.holidayName("2026-11-26", "pt", ["br"]), null);
  assert.equal(P.holidayName("2026-11-26", "pt", ["us"]), "Ação de Graças");
  assert.equal(P.holidayName("2026-11-26", "pt", ["br", "us"]), "Ação de Graças (EUA)");
  assert.equal(P.holidayName("2026-07-03", "en", ["us"]), "Independence Day (observed)");
  assert.equal(P.holidayName("2026-12-25", "pt", ["br", "us"]), "Natal");
  assert.equal(P.holidayName("2026-01-01", "pt", ["br", "us"]), "Confraternização Universal");
  assert.equal(P.holidayName("2026-09-07", "pt", ["br", "us"]), "Independência do Brasil · Labor Day (EUA)");
  assert.equal(P.holidayName("2026-10-12", "en", ["br", "us"]), "Our Lady of Aparecida · Columbus Day (US)");
  assert.equal(P.holidayName("2026-11-02", "pt", []), null);
  assert.deepEqual([P.normalizeHolidayRegions("br"), P.normalizeHolidayRegions("off"), P.normalizeHolidayRegions(["us", "xx", "br"])], [["br"], [], ["br", "us"]]);
});

test("Easter and the Brazilian holidays derived from it", () => {
  assert.equal(toISODate(P.easterSunday(2026)), "2026-04-05");
  assert.equal(toISODate(P.easterSunday(2027)), "2027-03-28");
  const holidays = P.brazilHolidays(2026);
  assert.equal(holidays.get("2026-02-16"), "carnival");
  assert.equal(holidays.get("2026-02-17"), "carnival");
  assert.equal(holidays.get("2026-04-03"), "goodFriday");
  assert.equal(holidays.get("2026-06-04"), "corpusChristi");
  assert.equal(holidays.get("2026-11-20"), "blackConsciousness");
  assert.equal(P.holidayName("2026-11-02", "pt"), "Finados");
  assert.equal(P.holidayName("2026-10-12", "en"), "Our Lady of Aparecida");
  assert.equal(P.holidayName("2026-10-20", "pt"), null);
  assert.equal(P.brazilHolidays(2023).has("2023-11-20"), false);
});

test("mental load estimate grows with must-dos, busy hours, overdue and heavy days", () => {
  const day = "2026-10-21";
  const item = (fields) => P.normalizeItem({ title: "t", date: day, ...fields });
  assert.equal(P.mentalLoad([], day).score, 0);
  const busy = [
    item({ focus: "must" }), item({ focus: "must" }), item({ focus: "must", priority: "urgent" }),
    item({ start: "09:00", duration: 120 }), item({ start: "14:00", duration: 120 }),
    item({ focus: "must", done: true }),
    P.normalizeItem({ title: "old", date: "2026-10-19" }),
  ];
  const load = P.mentalLoad(busy, day, { todayISO: day, moods: { "2026-10-20": "stressed" } });
  assert.deepEqual(load.factors, { must: 4, could: 2, urgent: 1, hours: 4, meetings: 0, calls: 0, backToBack: 0, overdue: 1, heavyDays: 1 });
  assert.equal(load.score, 8);
  assert.equal(P.mentalLoad(busy, day, { todayISO: "2026-10-20" }).factors.overdue, 0);
  assert.equal(P.loadLevel(2), "light");
  assert.equal(P.loadLevel(7), "heavy");
  assert.equal(P.loadLevel(10), "veryHeavy");
});

test("cover picker converts between hex and hue/saturation/value", () => {
  assert.deepEqual(P.hexToHsv("#ff0000"), { h: 0, s: 1, v: 1 });
  assert.deepEqual(P.hexToHsv("#000000"), { h: 0, s: 0, v: 0 });
  assert.equal(P.hsvToHex(120, 1, 1), "#00ff00");
  assert.equal(P.hsvToHex(0, 0, 1), "#ffffff");
  ["#2b3d63", "#7a2e8c", "#d64a32", "#3e9aa8"].forEach((hex) => {
    const { h, s, v } = P.hexToHsv(hex);
    const back = P.hsvToHex(h, s, v);
    const diff = [1, 3, 5].map((i) => Math.abs(parseInt(back.slice(i, i + 2), 16) - parseInt(hex.slice(i, i + 2), 16)));
    assert.ok(Math.max(...diff) <= 2, `${hex} -> ${back}`);
  });
  assert.equal(P.hexToHsv("nope"), null);
});

test("custom cover colors are darkened only as much as the light text needs", () => {
  assert.equal(P.readableCover("#2b3d63"), "#2b3d63");
  assert.equal(P.readableCover("2B3D63"), "#2b3d63");
  const yellow = P.readableCover("#ffe066");
  assert.notEqual(yellow, "#ffe066");
  const lum = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  assert.ok(lum(yellow) <= 0.139);
  assert.equal(P.readableCover("#ffffff").length, 7);
  assert.equal(P.readableCover("blue"), null);
});

test("habits: toggling, streaks that survive an unchecked today, monthly progress", () => {
  assert.deepEqual(P.normalizeHabits([{ id: "a", name: " Ler " }, { id: "a", name: "dup" }, { id: "b", name: "" }, null]), [
    { id: "a", name: "Ler", color: P.PALETTE[0], icon: null, days: [], start: null, duration: null, times: {}, since: null, until: null },
  ]);
  let log = {};
  ["2026-10-18", "2026-10-19", "2026-10-20"].forEach((iso) => { log = P.toggleHabit(log, iso, "read"); });
  log = P.toggleHabit(log, "2026-10-20", "walk");
  assert.equal(P.habitStreak(log, "read", "2026-10-21"), 3);
  log = P.toggleHabit(log, "2026-10-21", "read");
  assert.equal(P.habitStreak(log, "read", "2026-10-21"), 4);
  assert.equal(P.habitStreak(log, "walk", "2026-10-22"), 0);
  log = P.toggleHabit(log, "2026-10-21", "read");
  assert.deepEqual(log["2026-10-21"], undefined);
  assert.deepEqual(P.habitMonth(log, "read", 2026, 9, "2026-10-21"), { done: 3, little: 0, rest: 0, extra: 0, elapsed: 21, total: 31, score: 3 });
  assert.deepEqual(P.habitMonth(log, "read", 2026, 8, "2026-10-21"), { done: 0, little: 0, rest: 0, extra: 0, elapsed: 30, total: 30, score: 0 });
  assert.deepEqual(P.forgetHabit(log, "walk")["2026-10-20"], { read: "done" });
  assert.equal(P.habitDone(P.forgetHabit(log, "read"), "2026-10-18", "read"), false);
});

test("gentle habits: a little counts half, rest days are neither missed nor counted", () => {
  // Older logs ({ iso: [ids] }) read as done.
  assert.deepEqual(P.normalizeHabitLog({ "2026-10-20": ["gym", 3], "2026-10-19": { gym: "little", x: "nope" }, bad: ["gym"] }),
    { "2026-10-20": { gym: "done" }, "2026-10-19": { gym: "little" } });
  assert.equal(P.habitState({ "2026-10-20": ["gym"] }, "2026-10-20", "gym"), "done");
  const [gym] = P.normalizeHabits([{ id: "gym", name: "Academia", days: [1, 3, 5], since: "2026-10-01" }]);
  let log = {};
  log = P.setHabitState(log, "2026-10-19", "gym", "done");   // Mon
  log = P.setHabitState(log, "2026-10-16", "gym", "rest");   // Fri — on purpose
  log = P.setHabitState(log, "2026-10-14", "gym", "little"); // Wed
  log = P.setHabitState(log, "2026-10-12", "gym", "done");   // Mon
  assert.equal(P.habitDone(log, "2026-10-14", "gym"), true);
  assert.equal(P.habitDone(log, "2026-10-16", "gym"), false);
  // Rest doesn't break the streak and isn't counted in it.
  assert.equal(P.habitStreak(log, gym, "2026-10-20"), 3);
  // Oct 1–20 planned: 2,5,7,9,12,14,16,19 → 8; one rest → 7 counted; score 1 + 0.5 + 1.
  assert.deepEqual(P.habitMonth(log, gym, 2026, 9, "2026-10-20"), { done: 3, little: 1, rest: 1, extra: 0, elapsed: 7, total: 13, score: 2.5 });
  // Clearing and toggling.
  assert.equal(P.habitState(P.setHabitState(log, "2026-10-14", "gym", null), "2026-10-14", "gym"), null);
  assert.equal(P.habitState(P.toggleHabit(log, "2026-10-16", "gym"), "2026-10-16", "gym"), null);
  assert.equal(P.habitState(P.toggleHabit({}, "2026-10-16", "gym"), "2026-10-16", "gym"), "done");
});

test("habits planned for some weekdays: icons, schedule, streaks and month counts", () => {
  const [gym] = P.normalizeHabits([{ id: "gym", name: "Academia", icon: "dumbbell", days: [5, 1, 3, 3, 9] }]);
  assert.deepEqual([gym.icon, gym.days, gym.start], ["dumbbell", [1, 3, 5], null]);
  const [timed] = P.normalizeHabits([{ id: "t", name: "Academia", start: "07:00", duration: 75 }]);
  assert.deepEqual([timed.start, timed.duration], ["07:00", 75]);
  assert.deepEqual(P.normalizeHabits([{ id: "t", name: "x", start: "25:00", duration: 60 }])[0].duration, null);
  // Different times per weekday: Mon/Wed 07:00, Fri 18:00 for 90 minutes; Sunday has no time.
  const [split] = P.normalizeHabits([{ id: "s", name: "Academia", days: [0, 1, 3, 5],
    times: { 1: { start: "07:00" }, 3: { start: "07:00", duration: 60 }, 5: { start: "18:00", duration: 90 }, 9: { start: "08:00" }, 0: { start: "nope" } } }]);
  assert.deepEqual(split.times, { 1: { start: "07:00", duration: 60 }, 3: { start: "07:00", duration: 60 }, 5: { start: "18:00", duration: 90 } });
  assert.deepEqual(P.habitTimeOn(split, "2026-10-19"), { start: "07:00", duration: 60 });
  assert.deepEqual(P.habitTimeOn(split, "2026-10-23"), { start: "18:00", duration: 90 });
  assert.equal(P.habitTimeOn(split, "2026-10-25"), null);
  assert.equal(P.habitTimeOn(split, "2026-10-22"), null);
  assert.deepEqual(P.habitTimeOn(timed, "2026-10-22"), { start: "07:00", duration: 75 });

  // The editor's rows: days that share a time are one row.
  assert.deepEqual(P.scheduleRows(split), [
    { days: [0], start: null, duration: 60 },
    { days: [1, 3], start: "07:00", duration: 60 },
    { days: [5], start: "18:00", duration: 90 },
  ]);
  assert.deepEqual(P.scheduleRows(timed), [{ days: [], start: "07:00", duration: 75 }]);
  assert.deepEqual(P.habitFromRows([{ days: [3, 1], start: "07:00", duration: 60 }, { days: [5], start: "18:00", duration: 90 }]), {
    days: [1, 3, 5], start: null, duration: null,
    times: { 1: { start: "07:00", duration: 60 }, 3: { start: "07:00", duration: 60 }, 5: { start: "18:00", duration: 90 } },
  });
  assert.deepEqual(P.habitFromRows([{ days: [1, 3, 5], start: "07:00", duration: 45 }, { days: [], start: "09:00", duration: 60 }]),
    { days: [1, 3, 5], start: "07:00", duration: 45, times: {} });
  assert.deepEqual(P.habitFromRows([{ days: [], start: null, duration: 60 }]), { days: [], start: null, duration: null, times: {} });
  // Round trip keeps the habit the same.
  assert.deepEqual(P.normalizeHabits([{ ...split, ...P.habitFromRows(P.scheduleRows(split)) }])[0], split);
  assert.deepEqual(P.normalizeHabits([{ id: "x", name: "x", icon: "rocket", days: [0, 1, 2, 3, 4, 5, 6] }])[0].icon, null);
  assert.deepEqual(P.normalizeHabits([{ id: "x", name: "x", days: [0, 1, 2, 3, 4, 5, 6] }])[0].days, []);
  // October 2026: the 19th is a Monday, the 21st a Wednesday, the 22nd a Thursday.
  assert.equal(P.habitScheduled(gym, "2026-10-21"), true);
  assert.equal(P.habitScheduled(gym, "2026-10-22"), false);
  let log = {};
  ["2026-10-16", "2026-10-19", "2026-10-21"].forEach((iso) => { log = P.toggleHabit(log, iso, "gym"); });
  // Unplanned Thursday today, unplanned Tuesday and weekend skipped, missed Wed 14th stops it.
  assert.equal(P.habitStreak(log, gym, "2026-10-22"), 3);
  log = P.toggleHabit(log, "2026-10-20", "gym");
  assert.equal(P.habitStreak(log, gym, "2026-10-22"), 4);
  assert.deepEqual(P.habitMonth(log, gym, 2026, 9, "2026-10-22"), { done: 3, little: 0, rest: 0, extra: 1, elapsed: 9, total: 13, score: 3 });
});

test("patterns need enough days on both sides and a clear difference", () => {
  const today = "2026-10-21";
  const back = (n) => { const d = new Date(2026, 9, 21 - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  // Three days of data say nothing.
  let moods = { [back(1)]: "great", [back(2)]: "rough", [back(3)]: "good" };
  let water = { [back(1)]: 8, [back(2)]: 2, [back(3)]: 8 };
  assert.deepEqual(P.patterns({ moods, water, waterTarget: 8, todayISO: today }).patterns, []);
  // Twelve days: good moods when the goal is met, low ones when it isn't.
  moods = {};
  water = {};
  for (let n = 1; n <= 12; n++) {
    const met = n % 2 === 0;
    moods[back(n)] = met ? "good" : "tiring";
    water[back(n)] = met ? 8 : 3;
  }
  const result = P.patterns({ moods, water, waterTarget: 8, todayISO: today });
  assert.equal(result.moodDays, 12);
  assert.equal(result.patterns.length, 1);
  assert.deepEqual(
    [result.patterns[0].kind, result.patterns[0].na, result.patterns[0].nb, result.patterns[0].diff],
    ["mood-water", 6, 6, 2]);
  // Same mood whatever the water: no pattern.
  const flat = Object.fromEntries(Object.keys(moods).map((iso) => [iso, "good"]));
  assert.deepEqual(P.patterns({ moods: flat, water, waterTarget: 8, todayISO: today }).patterns, []);
  // Reported load lower the day after a walk.
  const [walk] = P.normalizeHabits([{ id: "walk", name: "Caminhar", since: "2026-08-01" }]);
  let log = {};
  const loads = {};
  for (let n = 2; n <= 17; n++) {
    if (n % 2 === 0) log = P.toggleHabit(log, back(n), "walk");
    loads[back(n - 1)] = n % 2 === 0 ? 3 : 7;
  }
  const after = P.patterns({ habits: [walk], habitLog: log, loads, todayISO: today }).patterns;
  assert.equal(after[0].kind, "load-habit");
  assert.equal(after[0].habitId, "walk");
  assert.ok(after[0].a < after[0].b);
});

test("habit insight names the most reliable weekday, or says there isn't enough yet", () => {
  // Wednesday 21 October 2026; gym planned Mon/Wed/Fri since September.
  const [gym] = P.normalizeHabits([{ id: "g", name: "Academia", days: [1, 3, 5], since: "2026-09-01" }]);
  assert.deepEqual(P.habitInsight({}, gym, "2026-10-21"), { kind: "none" });
  let log = {};
  // Every Wednesday done, Mondays half, Fridays never (last three weeks).
  ["2026-10-07", "2026-10-14", "2026-09-30", "2026-10-12", "2026-09-28"].forEach((iso) => { log = P.toggleHabit(log, iso, "g"); });
  const insight = P.habitInsight(log, gym, "2026-10-21", 3);
  assert.equal(insight.kind, "best");
  assert.equal(insight.day, 3);
  assert.equal(insight.rate, 1);
  let all = {};
  ["2026-10-05", "2026-10-07", "2026-10-09", "2026-10-12", "2026-10-14", "2026-10-16", "2026-10-19"].forEach((iso) => { all = P.toggleHabit(all, iso, "g"); });
  assert.deepEqual(P.habitInsight(all, gym, "2026-10-21", 2), { kind: "perfect" });
});

test("habits only count between their start and end dates", () => {
  const [walk] = P.normalizeHabits([{ id: "w", name: "Caminhar", since: "2026-10-12", until: "2026-10-23" }]);
  assert.deepEqual(P.normalizeHabits([{ id: "x", name: "x", since: "2026-10-12", until: "2026-10-01" }])[0].until, null);
  assert.equal(P.habitScheduled(walk, "2026-10-11"), false);
  assert.equal(P.habitScheduled(walk, "2026-10-12"), true);
  assert.equal(P.habitScheduled(walk, "2026-10-24"), false);
  assert.equal(P.habitTimeOn({ ...walk, start: "07:00" }, "2026-10-30"), null);
  assert.equal(P.habitActiveBetween(walk, "2026-09-01", "2026-09-30"), false);
  assert.equal(P.habitActiveBetween(walk, "2026-10-01", "2026-10-31"), true);
  assert.equal(P.habitActiveBetween(walk, "2026-11-01", "2026-11-30"), false);
  // October 2026, today the 25th: planned from the 12th to the 23rd only.
  let log = {};
  ["2026-10-12", "2026-10-13", "2026-10-23"].forEach((iso) => { log = P.toggleHabit(log, iso, "w"); });
  assert.deepEqual(P.habitMonth(log, walk, 2026, 9, "2026-10-25"), { done: 3, little: 0, rest: 0, extra: 0, elapsed: 12, total: 12, score: 3 });
  const fresh = { ...walk, until: null };
  log = P.toggleHabit(P.toggleHabit({}, "2026-10-12", "w"), "2026-10-13", "w");
  assert.equal(P.habitStreak(log, fresh, "2026-10-13"), 2);
});

test("brain dump splits lines, drops bullets and blanks, and imports old notes", () => {
  assert.deepEqual(P.parseDump("comprar café\n\n- ligar pra mãe\n  • ideia: app de receitas \n1. revisar contrato #trabalho\n[ ] pagar boleto !urgente\n* 14h dentista"), [
    "comprar café", "ligar pra mãe", "ideia: app de receitas", "revisar contrato #trabalho", "pagar boleto !urgente", "14h dentista",
  ]);
  assert.deepEqual(P.parseDump("   \n  "), []);
  const notes = P.legacyDumpNotes([
    { id: "n1", text: "ideia solta", processed: false, createdAt: 5 },
    { id: "n2", text: "já virou tarefa", processed: true, createdAt: 6 },
    { id: "n3", text: "  ", processed: false },
  ]);
  assert.deepEqual(notes, [{ id: "n1", text: "ideia solta", createdAt: 5 }]);
});

test("inbox operations are checked before they are applied", () => {
  const ops = P.normalizeInboxOps([
    { id: "a1", type: "task", text: "  Ligar pro banco @amanhã 14h ", focus: "must" },
    { id: "a2", type: "note", text: "Lembrar do aniversário", date: "2026-10-27" },
    { type: "shopping", text: "leite, pão" },
    { id: "bad id!", type: "dump", text: "ideia", focus: "must", date: "ontem" },
    { type: "delete-everything", text: "x" },
    { type: "task", text: "   " },
    null,
  ]);
  assert.deepEqual(ops.map((op) => [op.type, op.text, op.date, op.focus]), [
    ["task", "Ligar pro banco @amanhã 14h", null, "must"],
    ["note", "Lembrar do aniversário", "2026-10-27", null],
    ["shopping", "leite, pão", null, null],
    ["dump", "ideia", null, null],
  ]);
  assert.deepEqual(ops.slice(0, 2).map((op) => op.id), ["a1", "a2"]);
  assert.match(ops[3].id, /^[\w-]+$/);
  assert.equal(P.normalizeInboxOps("junk").length, 0);
});

test("working hours and lunch: a fact of workdays, not a habit", () => {
  assert.deepEqual(P.normalizeWorkday(undefined), P.WORKDAY_DEFAULT);
  const plan = P.normalizeWorkday({ days: [5, 1, 1, 9], hoursOn: true, start: "08:30", end: "17:30", lunchOn: true, lunchStart: "12:30", lunchDuration: 45 });
  assert.deepEqual(plan.days, [1, 5]);
  assert.deepEqual(P.workdayOn(plan, "2026-10-26"), { hours: { start: 510, end: 1050 }, lunch: { start: 750, end: 795 } });
  assert.equal(P.workdayOn(plan, "2026-10-27"), null); // Tuesday is off in this plan
  assert.deepEqual(P.workdayOn({ ...plan, hoursOn: false }, "2026-10-26").hours, null);
  assert.equal(P.normalizeWorkday({ start: "18:00", end: "09:00" }).end, "19:00");
  assert.equal(P.normalizeWorkday({ lunchDuration: 50 }).lunchDuration, 60);
  // Her "Lunch" routine (weekdays, 12:00, 1h) becomes the lunch break.
  assert.deepEqual(P.lunchFromHabit({ name: "Lunch", days: [5, 1, 2, 3, 4], start: "12:00", duration: 60 }),
    { days: [1, 2, 3, 4, 5], lunchStart: "12:00", lunchDuration: 60 });
  assert.equal(P.lunchFromHabit({ name: "Almoço com a Ana", start: "13:00", duration: 50 }).lunchDuration, 45);
  assert.equal(P.lunchFromHabit({ name: "Gym", start: "17:00" }), null);
  assert.equal(P.lunchFromHabit({ name: "Lunch" }), null);
});

test("the lunch break can remind, on workdays only", () => {
  const now = new Date(2026, 9, 26, 11, 0); // Monday
  const due = P.reminders({ now, workday: { lunchOn: true, lunchStart: "12:00", lunchDuration: 60 } }).filter((reminder) => reminder.kind === "lunch");
  assert.deepEqual(due.map((reminder) => [reminder.iso, reminder.start, reminder.end]), [["2026-10-26", "12:00", "13:00"], ["2026-10-27", "12:00", "13:00"]]);
  assert.equal(P.reminders({ now, workday: { lunchOn: true }, kinds: { lunch: false } }).some((reminder) => reminder.kind === "lunch"), false);
  assert.equal(P.reminders({ now: new Date(2026, 9, 24, 11), workday: { lunchOn: true } }).filter((reminder) => reminder.kind === "lunch").length, 0); // Saturday/Sunday
});

test("day page modules default to open and keep only known states", () => {
  assert.deepEqual(P.normalizeDayModules(undefined), { load: "open", water: "open", habits: "open", mood: "open", notes: "open" });
  assert.deepEqual(P.normalizeDayModules({ water: "hidden", mood: "collapsed", load: "gone", timeline: "hidden" }),
    { load: "open", water: "hidden", habits: "open", mood: "collapsed", notes: "open" });
  assert.deepEqual(P.normalizeDayModules([1]), P.normalizeDayModules({}));
});

test("several hashtags: the first is the main category, all are kept", () => {
  const parsed = P.parseCapture("Revisar deck #trabalho #jun @amanhã 14h", new Date(2026, 9, 26, 9));
  assert.deepEqual([parsed.title, parsed.category, parsed.categories, parsed.date, parsed.start],
    ["Revisar deck", "TRABALHO", ["TRABALHO", "JUN"], "2026-10-27", "14:00"]);
  assert.deepEqual(P.parseCapture("Ligar #família").categories, ["FAMÍLIA"]);
  assert.deepEqual(P.parseCapture("Sem categoria").categories, []);
  assert.deepEqual(P.parseCapture("#a #a #b x").categories, ["A", "B"]);
  const item = P.normalizeItem({ title: "t", category: "trabalho", tags: ["jun", "trabalho", "jun", 3] });
  assert.deepEqual(item.tags, ["jun"]);
  assert.deepEqual(P.itemTags(item), ["trabalho", "jun"]);
  assert.deepEqual(P.normalizeItem({ title: "old" }).tags, []);
});

test("hashtags left in a title are taken out; numbers alone are not hashtags", () => {
  assert.deepEqual(P.splitHashtags("Colocar o Exec Summary no site #executive_summary #abi_web_tool"),
    { title: "Colocar o Exec Summary no site", names: ["EXECUTIVE_SUMMARY", "ABI_WEB_TOOL"] });
  assert.deepEqual(P.splitHashtags("Responder o chamado #123"), { title: "Responder o chamado #123", names: [] });
  assert.deepEqual(P.splitHashtags("#jun revisar #jun"), { title: "revisar", names: ["JUN"] });
  assert.deepEqual(P.splitHashtags("Sem nada"), { title: "Sem nada", names: [] });
});

test("searching by hashtag finds tasks by any of their categories", () => {
  const categories = [{ id: "trabalho", name: "Trabalho" }, { id: "jun", name: "Jun" }, { id: "saude", name: "Saúde" }];
  const items = [
    P.normalizeItem({ id: "a", title: "Revisar deck", category: "trabalho", tags: ["jun"] }),
    P.normalizeItem({ id: "b", title: "Planilha", category: "trabalho" }),
    P.normalizeItem({ id: "c", title: "Dentista", category: "saude" }),
    P.normalizeItem({ id: "d", title: "Ligar pro Jun", notes: "sobre #jun" }),
  ];
  const ids = (query) => P.search({ items, categories, dayNotes: { "2026-10-26": "falar com #jun" } }, query).filter((r) => r.kind !== "tag").map((r) => r.id);
  assert.deepEqual(ids("#jun"), ["a", "d", "2026-10-26"]);
  assert.deepEqual(ids("#trabalho"), ["a", "b"]);
  assert.deepEqual(ids("#trabalho #jun"), ["a"]);
  assert.deepEqual(ids("#trab planilha"), ["b"]);
  assert.deepEqual(ids("#saude"), ["c"]);
  // "#" lists the categories (most used first); "#tr" narrows them.
  assert.deepEqual(P.search({ items, categories }, "#").map((r) => [r.kind, r.title, r.count]),
    [["tag", "Trabalho", 2], ["tag", "Jun", 1], ["tag", "Saúde", 1]]);
  assert.deepEqual(P.search({ items, categories }, "#tr").filter((r) => r.kind === "tag").map((r) => r.id), ["trabalho"]);
  // Once the hashtag is finished (a space after it), only the results.
  assert.equal(P.search({ items, categories }, "#trabalho ").some((r) => r.kind === "tag"), false);
  // Plain words also find tasks by their category names.
  assert.deepEqual(ids("saude"), ["c"]);
  assert.deepEqual(ids("jun").filter((id) => id.length === 1), ["a", "d"]);
});

test("done tasks go to the bottom of the day, keeping their own order", () => {
  const day = "2026-10-27";
  const items = [
    P.normalizeItem({ id: "a", title: "a", date: day, order: 0, done: true }),
    P.normalizeItem({ id: "b", title: "b", date: day, order: 1 }),
    P.normalizeItem({ id: "c", title: "c", date: day, order: 2, done: true }),
    P.normalizeItem({ id: "d", title: "d", date: day, start: "09:00", order: 3 }),
    P.normalizeItem({ id: "e", title: "e", date: day, order: 4 }),
  ];
  assert.deepEqual(P.itemsForDay(items, day).map((item) => item.id), ["b", "e", "d", "a", "c"]);
});

test("search finds words anywhere, ignoring accents and case", () => {
  const sources = {
    items: [
      P.normalizeItem({ id: "a", title: "Dentista às 14h", date: "2026-10-20" }),
      P.normalizeItem({ id: "b", title: "Ligar", notes: "perguntar sobre o orçamento do dentista", date: "2026-09-01" }),
      P.normalizeItem({ id: "c", title: "Comprar café" }),
    ],
    habits: P.normalizeHabits([{ id: "h", name: "Café sem açúcar" }]),
    dump: [{ id: "d", text: "ideia: app de receitas com café", createdAt: new Date(2026, 9, 21).getTime() }],
    dayNotes: { "2026-10-18": "Dia longo. Café com a Ana." },
    closures: { "2026-10-19": { good: "Terminei o orçamento" } },
    moodNotes: { "2026-10-17": "reunião difícil" },
    weekNotes: { "2026-W43": "Semana do orçamento" },
  };
  assert.deepEqual(P.search(sources, "DENTISTA").map((r) => [r.kind, r.id]), [["task", "a"], ["task", "b"]]);
  assert.match(P.search(sources, "dentista")[1].snippet, /orçamento do dentista/);
  assert.deepEqual(P.search(sources, "cafe").map((r) => r.kind), ["task", "habit", "dump", "dayNote"]);
  assert.deepEqual(P.search(sources, "orcamento").map((r) => r.kind), ["task", "closure", "weekNote"]);
  assert.equal(P.search(sources, "orcamento").find((r) => r.kind === "weekNote").date, "2026-10-19");
  assert.deepEqual(P.search(sources, "cafe ana").map((r) => r.kind), ["dayNote"]);
  assert.deepEqual(P.search(sources, "   "), []);
  assert.equal(P.weekKeyToDate("2027-W01").getDate(), 4);
});

test("repeat rules find the next date, keeping the day of month", () => {
  assert.equal(P.nextOccurrence("daily", "2026-10-21"), "2026-10-22");
  assert.equal(P.nextOccurrence("weekly", "2026-10-21"), "2026-10-28");
  assert.equal(P.nextOccurrence("biweekly", "2026-10-21"), "2026-11-04");
  assert.equal(P.nextOccurrence("weekdays", "2026-10-23"), "2026-10-26"); // Fri → Mon
  assert.equal(P.nextOccurrence("monthly", "2026-01-31", "2026-01-31"), "2026-02-28");
  assert.equal(P.nextOccurrence("monthly", "2026-02-28", "2026-01-31"), "2026-03-31");
  assert.equal(P.nextOccurrence("monthly", "2026-12-05"), "2027-01-05");
  assert.equal(P.nextOccurrence("yearly", "2028-02-29", "2028-02-29"), "2029-02-28");
  assert.equal(P.nextOccurrence("nope", "2026-10-21"), null);
  assert.equal(P.normalizeItem({ title: "x", repeat: "monthly" }).repeat, null); // needs a date
  const rent = P.normalizeItem({ title: "Aluguel", date: "2026-10-05", repeat: "monthly" });
  assert.deepEqual([rent.repeat, rent.repeatAnchor], ["monthly", "2026-10-05"]);
});

test("completing a repeating task creates the next one; unticking takes it back", () => {
  const rent = P.normalizeItem({ id: "rent", title: "Pagar aluguel", date: "2026-10-05", repeat: "monthly", focus: "must" });
  // Paid late, on the 21st: the next is November 5th (not an overdue copy).
  let items = P.completeItem([rent], "rent", "2026-10-21", 1);
  assert.equal(items.length, 2);
  const next = items.find((item) => item.id !== "rent");
  assert.deepEqual([next.date, next.done, next.repeat, next.focus, next.title], ["2026-11-05", false, "monthly", "must", "Pagar aluguel"]);
  assert.equal(items.find((item) => item.id === "rent").spawned, next.id);
  items = P.completeItem(items, "rent", "2026-10-21");
  assert.deepEqual(items.map((item) => [item.id, item.done]), [["rent", false]]);
  // A daily task overdue for days jumps to today.
  const water = P.normalizeItem({ id: "w", title: "Regar plantas", date: "2026-10-15", repeat: "daily" });
  assert.equal(P.completeItem([water], "w", "2026-10-21").find((item) => item.id !== "w").date, "2026-10-21");
  // Plain tasks just toggle.
  assert.equal(P.completeItem([P.normalizeItem({ id: "p", title: "p", date: "2026-10-21" })], "p", "2026-10-21").length, 1);
  // Skipping moves the open task to its next date.
  assert.equal(P.skipOccurrence([rent], "rent", "2026-10-01")[0].date, "2026-11-05");
});

test("upcoming occurrences fill the calendar ahead, read-only", () => {
  const gym = P.normalizeItem({ id: "g", title: "Pilates", date: "2026-10-20", repeat: "weekly" });
  const ghosts = P.upcomingOccurrences([gym], "2026-10-01", "2026-11-30");
  assert.deepEqual(ghosts.map((ghost) => ghost.date), ["2026-10-27", "2026-11-03", "2026-11-10", "2026-11-17", "2026-11-24"]);
  assert.ok(ghosts.every((ghost) => ghost.ghost && ghost.sourceId === "g" && ghost.id.startsWith("g@")));
  assert.deepEqual(P.upcomingOccurrences([{ ...gym, done: true }], "2026-10-01", "2026-11-30"), []);
});

test("closing a day moves, returns or leaves its unfinished tasks", () => {
  const day = "2026-10-21";
  const items = [
    P.normalizeItem({ id: "a", title: "a", date: day, focus: "must" }),
    P.normalizeItem({ id: "b", title: "b", date: day, focus: "later" }),
    P.normalizeItem({ id: "c", title: "c", date: day, done: true }),
    P.normalizeItem({ id: "d", title: "d", date: day, start: "15:00", duration: 30 }),
    P.normalizeItem({ id: "e", title: "e", date: "2026-10-22" }),
  ];
  const moved = P.closeDay(items, day, "tomorrow", "2026-10-22");
  const byId = Object.fromEntries(moved.map((item) => [item.id, item]));
  assert.deepEqual([byId.a.date, byId.a.focus, byId.b.date, byId.b.focus, byId.c.date, byId.d.date], ["2026-10-22", "must", "2026-10-22", "could", day, "2026-10-22"]);
  const inbox = Object.fromEntries(P.closeDay(items, day, "inbox").map((item) => [item.id, item]));
  assert.deepEqual([inbox.a.date, inbox.d.date, inbox.d.start, inbox.c.date], [null, null, null, day]);
  assert.equal(P.closeDay(items, day, "stay"), items);
});

test("reminders cover timed tasks, habits and meetings today and tomorrow", () => {
  const now = new Date(2026, 9, 21, 9, 0); // Wednesday 21 October 2026, 09:00
  const local = (d, h, m = 0) => new Date(2026, 9, d, h, m);
  const items = [
    P.normalizeItem({ id: "a", title: "Dentista", date: "2026-10-21", start: "14:30" }),
    P.normalizeItem({ id: "b", title: "Feita", date: "2026-10-21", start: "15:00", done: true }),
    P.normalizeItem({ id: "d", title: "Amanhã", date: "2026-10-22", start: "08:00" }),
    P.normalizeItem({ id: "e", title: "Sem hora", date: "2026-10-21" }),
    P.normalizeItem({ id: "f", title: "Longe", date: "2026-10-25", start: "08:00" }),
  ];
  const habits = P.normalizeHabits([{ id: "gym", name: "Academia", days: [3, 5], start: "18:00", duration: 60 }]);
  const events = [
    { id: "m1", title: "Daily", allDay: false, start: local(21, 9, 30).toISOString(), end: local(21, 9, 45).toISOString() },
    { id: "m2", title: "Feriado", allDay: true, start: "2026-10-22", end: "2026-10-23" },
    { id: "m3", title: "Retro", allDay: false, start: local(24, 16).toISOString(), end: local(24, 17).toISOString() },
  ];
  const list = P.reminders({ items, habits, events, now, lead: 10, morningAt: "08:00" });
  assert.deepEqual(list.map((r) => [r.kind, r.title, r.start, r.iso]), [
    ["morning", "", "08:00", "2026-10-21"],
    ["meeting", "Daily", "09:30", "2026-10-21"],
    ["task", "Dentista", "14:30", "2026-10-21"],
    ["habit", "Academia", "18:00", "2026-10-21"],
    ["task", "Amanhã", "08:00", "2026-10-22"],
  ]);
  assert.equal(list[1].at, local(21, 9, 20).getTime());
  assert.equal(new Set(list.map((r) => r.key)).size, list.length);
  assert.deepEqual(P.reminders({ now, kinds: { tasks: false, habits: false, meetings: false }, closureAt: "21:30" }).map((r) => [r.kind, r.key]),
    [["closure", "closure:2026-10-21"]]);
  const quiet = P.reminders({ items, habits, events, now, lead: 5, kinds: { tasks: false, meetings: false } });
  assert.deepEqual(quiet.map((r) => r.kind), ["habit"]);
  const doneGym = P.reminders({ habits, habitLog: { "2026-10-21": ["gym"] }, now, kinds: { tasks: false, meetings: false } });
  assert.deepEqual(doneGym, []);
});

test("calendar events split into all-day and timed slices of a local day", () => {
  const local = (y, m, d, h, min = 0) => new Date(y, m - 1, d, h, min).toISOString();
  const events = [
    { id: "a", title: "Feriado", allDay: true, start: "2026-11-02", end: "2026-11-03" },
    { id: "b", title: "Viagem", allDay: true, start: "2026-11-01", end: "2026-11-04" },
    { id: "c", title: "Reunião", allDay: false, start: local(2026, 11, 2, 9), end: local(2026, 11, 2, 10, 30), busy: true },
    { id: "d", title: "Plantão", allDay: false, start: local(2026, 11, 1, 22), end: local(2026, 11, 2, 2), busy: true },
    { id: "e", title: "Ontem", allDay: false, start: local(2026, 11, 1, 9), end: local(2026, 11, 1, 10), busy: true },
    { id: "f", title: "Lembrete", allDay: false, start: local(2026, 11, 2, 15), end: local(2026, 11, 2, 15), busy: false },
  ];
  const day = P.eventsForDay(events, "2026-11-02");
  assert.deepEqual(day.allDay.map((event) => event.title), ["Feriado", "Viagem"]);
  assert.deepEqual(day.timed.map((event) => [event.title, event.startMin, event.endMin]), [
    ["Plantão", 0, 120], ["Reunião", 540, 630], ["Lembrete", 900, 915],
  ]);
  assert.deepEqual(P.eventsForDay(events, "2026-11-04").allDay, []);
  assert.equal(P.busyMinutes(events, "2026-11-02"), 210);
  const overlapping = [
    { id: "x", allDay: false, start: local(2026, 11, 3, 9), end: local(2026, 11, 3, 11), busy: true },
    { id: "y", allDay: false, start: local(2026, 11, 3, 10), end: local(2026, 11, 3, 12), busy: true },
  ];
  assert.equal(P.busyMinutes(overlapping, "2026-11-03"), 180);
  const load = P.mentalLoad([], "2026-11-03", { events: overlapping });
  assert.equal(load.factors.meetings, 3);
  assert.equal(load.score, 2);
});

test("finishing tasks doesn't lower the day's mental load", () => {
  const day = "2026-10-21";
  const now = new Date(2026, 9, 21, 15).getTime();
  const items = [
    P.normalizeItem({ id: "a", title: "a", date: day, focus: "must" }),
    P.normalizeItem({ id: "b", title: "b", date: day, focus: "must", priority: "urgent" }),
    P.normalizeItem({ id: "c", title: "c", date: day, start: "10:00", duration: 90 }),
    P.normalizeItem({ id: "old", title: "old", date: "2026-10-19" }),
  ];
  const before = P.mentalLoad(items, day, { todayISO: day });
  const done = ["a", "b", "c", "old"].reduce((list, id) => P.completeItem(list, id, day, now), items);
  assert.ok(done.every((item) => item.done));
  assert.deepEqual(P.mentalLoad(done, day, { todayISO: day }), before);
  // An overdue task finished on an earlier day no longer weighs on today.
  const earlier = items.map((item) => (item.id === "old" ? { ...item, done: true, doneAt: new Date(2026, 9, 20).getTime() } : item));
  assert.equal(P.mentalLoad(earlier, day, { todayISO: day }).factors.overdue, 0);
});

test("a day chopped into many calls weighs more than one long meeting", () => {
  const at = (hour, minute = 0) => new Date(2026, 10, 4, hour, minute).toISOString();
  const call = (id, [h1, m1], [h2, m2], busy = true) => ({ id, allDay: false, start: at(h1, m1), end: at(h2, m2), busy });
  const chopped = [
    call("a", [9, 0], [9, 30]), call("b", [9, 40], [10, 10]), call("c", [10, 15], [10, 45]),
    call("d", [13, 0], [13, 30]), call("e", [15, 0], [15, 30]), call("f", [16, 0], [16, 30]),
    call("free", [17, 0], [18, 0], false),
  ];
  const workshop = [call("w", [9, 0], [12, 0])];
  assert.deepEqual(P.callStats(chopped, "2026-11-04"), { count: 6, streak: 3 });
  assert.deepEqual(P.callStats([call("x", [9, 0], [10, 0]), call("y", [10, 20], [11, 0])], "2026-11-04"), { count: 2, streak: 1 });
  const choppedLoad = P.mentalLoad([], "2026-11-04", { events: chopped });
  const workshopLoad = P.mentalLoad([], "2026-11-04", { events: workshop });
  assert.equal(choppedLoad.factors.meetings, workshopLoad.factors.meetings);
  assert.deepEqual([choppedLoad.factors.calls, choppedLoad.factors.backToBack], [6, 3]);
  assert.deepEqual([workshopLoad.factors.calls, workshopLoad.factors.backToBack], [1, 0]);
  assert.ok(choppedLoad.score > workshopLoad.score);
  // 1.5 (hours) + 0.9 (three calls past the third) + 0.5 (back to back) → 3 (rounded)
  assert.equal(choppedLoad.score, 3);
  assert.equal(workshopLoad.score, 2);
});

test("perceived load can be set and cleared; postpone picks the last plain could-do", () => {
  let loads = P.setLoad({}, "2026-10-21", 6);
  assert.deepEqual(loads, { "2026-10-21": 6 });
  assert.deepEqual(P.setLoad(loads, "2026-10-21", 6), {});
  assert.deepEqual(P.setLoad({}, "2026-10-21", 11), {});
  const day = "2026-10-21";
  const items = [
    P.normalizeItem({ id: "a", title: "a", date: day, order: 1 }),
    P.normalizeItem({ id: "b", title: "b", date: day, order: 2 }),
    P.normalizeItem({ id: "c", title: "c", date: day, order: 3, start: "10:00" }),
    P.normalizeItem({ id: "d", title: "d", date: day, order: 4, focus: "must" }),
  ];
  assert.equal(P.postponeCandidate(items, day).id, "b");
  assert.equal(P.postponeCandidate([], day), null);
});

test("focus groups: urgent items start as must, moves can change group", () => {
  assert.equal(P.normalizeItem({ title: "a" }).focus, "could");
  assert.equal(P.normalizeItem({ title: "b", priority: "urgent" }).focus, "must");
  // "Not today" was retired: those tasks become "Could do".
  assert.equal(P.normalizeItem({ title: "c", focus: "later" }).focus, "could");
  assert.equal(P.normalizeItem({ title: "d", focus: "nope" }).focus, "could");
  const items = [P.normalizeItem({ id: "x", title: "x", date: "2026-10-21" })];
  assert.equal(P.moveItem(items, "x", { date: "2026-10-21", focus: "must" })[0].focus, "must");
  assert.equal(P.moveItem(items, "x", { date: "2026-10-22" })[0].focus, "could");
});

test("water goal snaps to 250 ml steps between 0.5 and 5 L", () => {
  assert.equal(P.clampWaterGoal(2000), 2000);
  assert.equal(P.clampWaterGoal(1830), 1750);
  assert.equal(P.clampWaterGoal(100), 500);
  assert.equal(P.clampWaterGoal(9000), 5000);
  assert.equal(P.clampWaterGoal("x"), 2000);
});

test("water: target glasses, per-day counts and liters", () => {
  assert.equal(P.waterTarget(2000, 250), 8);
  assert.equal(P.waterTarget(2000, 300), 7);
  assert.equal(P.waterTarget(1500, 500), 3);
  assert.equal(P.waterTarget(2000, 1200), 2);
  assert.ok(P.isBottle(750) && !P.isBottle(300));
  let water = P.setWater({}, "2026-10-20", 3);
  assert.deepEqual(water, { "2026-10-20": 3 });
  water = P.setWater(water, "2026-10-20", 0);
  assert.deepEqual(water, {});
  assert.deepEqual(P.setWater({}, "2026-10-20", 99), { "2026-10-20": 30 });
  assert.deepEqual(P.setWater({}, "2026-10-20", -2), {});
  assert.equal(P.formatLiters(1250, "pt"), "1,25 L");
  assert.equal(P.formatLiters(2000, "en"), "2 L");
  assert.equal(P.formatLiters(1500, "en"), "1.5 L");
  assert.equal(P.formatVolume(63, "pt"), "60 ml");
  assert.equal(P.formatVolume(750, "pt"), "750 ml");
  assert.equal(P.formatVolume(1250, "pt"), "1,25 L");
});

test("picking a mood sets it, picking it again clears it", () => {
  let moods = P.setMood({}, "2026-10-20", "good");
  assert.deepEqual(moods, { "2026-10-20": "good" });
  moods = P.setMood(moods, "2026-10-21", "rough");
  moods = P.setMood(moods, "2026-10-20", "great");
  assert.deepEqual(moods, { "2026-10-20": "great", "2026-10-21": "rough" });
  moods = P.setMood(moods, "2026-10-20", "great");
  assert.deepEqual(moods, { "2026-10-21": "rough" });
  assert.deepEqual(P.setMood(moods, "2026-10-21", "nope"), {});
  assert.deepEqual(P.setMood({}, "2026-10-22", "stressed"), { "2026-10-22": "stressed" });
});

test("page quotes cycle through the chosen style", () => {
  for (const style of ["proverbs", "motivational", "ironic"]) {
    const list = P.QUOTES[style];
    assert.equal(P.quoteFor(style, 1), list[0]);
    assert.equal(P.quoteFor(style, list.length + 1), list[0]);
    assert.ok(list.every((quote) => quote.en && quote.pt));
  }
  assert.equal(P.quoteFor("off", 3), null);
});

test("day of year and leap years", () => {
  assert.equal(P.dayOfYear(new Date(2026, 0, 1)), 1);
  assert.equal(P.dayOfYear(NOW), 293);
  assert.equal(P.dayOfYear(new Date(2026, 11, 31)), 365);
  assert.equal(P.daysInYear(2026), 365);
  assert.equal(P.daysInYear(2028), 366);
});

test("monthGrid covers the whole month in full weeks", () => {
  const october = P.monthGrid(2026, 9, 1);
  assert.equal(october.length, 5);
  assert.equal(toISODate(october[0][0]), "2026-09-28");
  assert.equal(toISODate(october[4][6]), "2026-11-01");
  const sundayStart = P.monthGrid(2026, 9, 0);
  assert.equal(toISODate(sundayStart[0][0]), "2026-09-27");
  assert.ok(P.monthGrid(2026, 7, 1).length === 6); // August 2026 spans six Monday-start weeks
});

test("scheduleAt sets date and time, keeping or defaulting the duration", () => {
  const items = [
    P.normalizeItem({ id: "a", title: "a", date: null }),
    P.normalizeItem({ id: "b", title: "b", date: "2026-10-20", start: "08:00", duration: 30 }),
  ];
  const [a] = P.scheduleAt(items, "a", { date: "2026-10-21", start: "14:15" });
  assert.deepEqual([a.date, a.start, a.duration], ["2026-10-21", "14:15", 60]);
  const b = P.scheduleAt(items, "b", { date: "2026-10-20", start: "09:00" })[1];
  assert.deepEqual([b.start, b.duration], ["09:00", 30]);
  assert.equal(P.scheduleAt(items, "a", { date: "2026-10-21", start: "25:00" }), items);
});

test("layoutTimeline puts overlapping items side by side", () => {
  const at = (id, start, duration) => P.normalizeItem({ id, title: id, date: "2026-10-20", start, duration });
  const layout = P.layoutTimeline([
    at("standup", "09:00", 30),
    at("review", "09:15", 60),
    at("lunch", "12:00", 60),
    at("call", "09:45", 30),
    P.normalizeItem({ id: "untimed", title: "x", date: "2026-10-20" }),
  ]);
  const byId = Object.fromEntries(layout.map((event) => [event.item.id, event]));
  assert.equal(layout.length, 4);
  assert.deepEqual([byId.standup.lane, byId.review.lane, byId.call.lane], [0, 1, 0]);
  assert.equal(byId.standup.lanes, 2);
  assert.equal(byId.lunch.lanes, 1);
  assert.deepEqual([byId.review.start, byId.review.end], [555, 615]);
});

test("default categories are localized but keep stable ids", () => {
  assert.deepEqual(P.defaultCategories("pt").map((category) => category.id), ["work", "personal", "health", "study"]);
  assert.equal(P.defaultCategories("pt")[2].name, "SAÚDE");
  assert.equal(P.displayName("  abi_web_tool "), "ABI_WEB_TOOL");
  assert.equal(P.displayName("Play_store_analysis"), "PLAY_STORE_ANALYSIS");
});

test("the capture examples shown in the app are what the parser understands", () => {
  require("../i18n.js");
  const { messages } = globalThis.LowstateI18n;
  const now = new Date(2026, 9, 23, 9);
  for (const language of ["en", "pt"]) {
    const example = messages[language].captureExample.replace(/^(e\.g\.|ex\.:)\s*/, "");
    const parsed = P.parseCapture(example, now);
    assert.deepEqual(
      [parsed.date, parsed.start, parsed.priority, Boolean(parsed.category), parsed.title],
      ["2026-10-24", "14:00", "urgent", true, language === "en" ? "Dentist" : "Dentista"],
      language);
  }
});

test("shopping: the aisle is guessed from the name, the main noun first", () => {
  const cases = {
    Leite: "dairy", "Água sanitária": "cleaning", Água: "drinks", "Papel higiênico": "personal", "Pão francês": "bakery",
    "Ração do Thor": "pets", Bananas: "produce", Limões: "produce", "Pasta de dente": "personal", "Peito de frango": "meat",
    "Creme de leite": "dairy", "Sorvete de morango": "frozen", "Leite de coco": "pantry", Pizza: "frozen", "Algo raro": "other",
  };
  for (const [name, section] of Object.entries(cases)) assert.equal(P.guessShoppingSection(name), section, name);
});

test("shopping: quantities before or after the name, several things at once", () => {
  assert.deepEqual(P.parseShoppingLine("2 leite"), { name: "Leite", qty: "2" });
  assert.deepEqual(P.parseShoppingLine("leite x2"), { name: "Leite", qty: "2" });
  assert.deepEqual(P.parseShoppingLine("batata 1 kg"), { name: "Batata", qty: "1 kg" });
  assert.deepEqual(P.parseShoppingLine("3 latas de atum"), { name: "Atum", qty: "3 latas" });
  assert.deepEqual(P.parseShoppingLine("500g de carne moída"), { name: "Carne moída", qty: "500g" });
  assert.deepEqual(P.parseShoppingLine("- pão"), { name: "Pão", qty: "" });
  assert.deepEqual(P.parseShoppingLine("comprar 2 pilhas"), { name: "Pilhas", qty: "2" });
  assert.deepEqual(P.parseShoppingLine("Compra"), { name: "Compra", qty: "" });
  assert.equal(P.parseShoppingLine("   "), null);
  assert.deepEqual(P.parseShoppingText("leite, pão\n2 ovos;  ").map((line) => line.name), ["Leite", "Pão", "Ovos"]);
});

test("shopping: adding, ticking, clearing and what comes back", () => {
  let list = P.addShopping({}, "2 leite, pão, detergente", 1);
  assert.deepEqual(P.shoppingGroups(list).map((group) => [group.section, group.items.map((item) => item.name)]),
    [["bakery", ["Pão"]], ["dairy", ["Leite"]], ["cleaning", ["Detergente"]]]);
  // The same thing isn't added twice; a new quantity wins.
  list = P.addShopping(list, "leite x3", 2);
  assert.equal(list.items.filter((item) => item.name === "Leite").length, 1);
  assert.equal(list.items.find((item) => item.name === "Leite").qty, "3");
  const bread = list.items.find((item) => item.name === "Pão");
  list = P.toggleShopping(list, bread.id);
  assert.equal(P.shoppingGroups(list)[0].items[0].done, true);
  // A chosen aisle is remembered next time.
  const soap = list.items.find((item) => item.name === "Detergente");
  list = P.updateShoppingItem(list, soap.id, { section: "other" });
  list = P.clearBought(list);
  assert.deepEqual(list.items.map((item) => item.name), ["Leite", "Detergente"]);
  list = P.removeShopping(list, soap.id);
  assert.deepEqual(P.frequentShopping(list).map((entry) => [entry.name, entry.count]), [["Pão", 1], ["Detergente", 1]]);
  list = P.addShopping(list, "detergente", 3);
  assert.equal(list.items.find((item) => item.name === "Detergente").section, "other");
  assert.deepEqual(P.frequentShopping(list).map((entry) => entry.name), ["Pão"]);
  assert.deepEqual(P.frequentShopping(P.forgetShopping(list, "pao")), []);
  assert.equal(P.shoppingText(list, (section) => section.toUpperCase()), "DAIRY:\n- 3 Leite\n\nOTHER:\n- Detergente");
  assert.deepEqual(P.normalizeShopping("junk"), { items: [], history: {} });
  assert.deepEqual(P.search({ shopping: list }, "leite").map((result) => [result.kind, result.title]), [["shopping", "3 Leite"]]);
});

test("snippets: saved exactly as written, changed in place, removed", () => {
  const code = "SELECT *\n\tFROM t\n\n  WHERE x = 1  ";
  let { snippets, id } = P.saveSnippet([], { title: "  Partições  ", code }, 100);
  assert.equal(snippets.length, 1);
  assert.deepEqual({ ...snippets[0], id: null }, { id: null, title: "Partições", code, createdAt: 100, updatedAt: 100 });
  // Unchanged: the same list, no new change time.
  const same = P.saveSnippet(snippets, { id, title: "Partições", code }, 200);
  assert.equal(same.snippets[0].updatedAt, 100);
  ({ snippets } = P.saveSnippet(snippets, { id, title: "Partições", code: "SELECT 1" }, 300));
  assert.equal(snippets.length, 1);
  assert.equal(snippets[0].code, "SELECT 1");
  assert.equal(snippets[0].updatedAt, 300);
  // Empty: nothing saved.
  assert.equal(P.saveSnippet(snippets, { title: " ", code: "\n  " }).id, null);
  assert.equal(P.saveSnippet(snippets, { title: " ", code: "\n  " }).snippets.length, 1);
  assert.deepEqual(P.removeSnippet(snippets, id), []);
});

test("snippets: listed by name, the first line standing in for a missing one, searched by words", () => {
  const list = [
    { id: "a", title: "git desfazer", code: "git reset --soft HEAD~1", createdAt: 1 },
    { id: "b", title: "", code: "\n  docker logs -f app\nmore", createdAt: 2 },
    { id: "c", title: "Ávila query", code: "select * from vendas", createdAt: 3 },
    { id: "d", code: 42 },
  ];
  assert.equal(P.snippetName(P.normalizeSnippets(list)[1]), "docker logs -f app");
  assert.deepEqual(P.listSnippets(list).map((entry) => entry.id), ["c", "b", "a"]);
  assert.deepEqual(P.listSnippets(list, "avila").map((entry) => entry.id), ["c"]);
  assert.deepEqual(P.listSnippets(list, "SOFT git").map((entry) => entry.id), ["a"]);
  assert.deepEqual(P.listSnippets(list, "vendas zzz"), []);
});

test("search finds snippets by name and by their text", () => {
  const snippets = [{ id: "s1", title: "Logs do app", code: "docker logs -f lowstate" }];
  const byName = P.search({ snippets }, "logs app");
  assert.equal(byName[0].kind, "snippet");
  assert.equal(byName[0].title, "Logs do app");
  assert.equal(byName[0].snippet, "");
  const byText = P.search({ snippets }, "lowstate");
  assert.equal(byText[0].id, "s1");
  assert.match(byText[0].snippet, /lowstate/);
});

test("the day page fits its working hours, or 8–20, widened to what is scheduled", () => {
  assert.deepEqual(P.timelineWindow({}), { from: 480, to: 1200 });
  assert.deepEqual(P.timelineWindow({ work: { hours: { start: 540, end: 1080 } } }), { from: 540, to: 1080 });
  // A 07:30 gym and a 21:15 call widen it to whole hours around them.
  const events = [{ start: 450, end: 510 }, { start: 1275, end: 1305 }];
  assert.deepEqual(P.timelineWindow({ work: { hours: { start: 540, end: 1080 } }, events }), { from: 420, to: 1320 });
  // Never outside the timeline itself.
  assert.deepEqual(P.timelineWindow({ events: [{ start: 120, end: 1500 }], first: 6, last: 24 }), { from: 360, to: 1440 });
});

test("hour height fills the timeline, within limits", () => {
  assert.equal(P.fitHourHeight(600, 600), 60);          // 10 hours in 600px
  assert.equal(P.fitHourHeight(300, 18 * 60), 34);      // never too small to click
  assert.equal(P.fitHourHeight(2000, 120), 120);        // nor huge on a short day
  assert.equal(P.fitHourHeight(0, 600), null);          // hidden: keep the stylesheet's
});
