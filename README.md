# Lowstate

**Lower your mental entropy.**

[![Build desktop apps](https://github.com/giupessota/lowstate/actions/workflows/build-desktop.yml/badge.svg)](https://github.com/giupessota/lowstate/actions/workflows/build-desktop.yml)

A calm planner for Windows, macOS, iPhone and iPad, inspired by Japanese paper planners
(Hobonichi): grid paper, washi tape, ink stamps and plenty of white space. It
opens on today's page so you can write down everything the day needs, and
switches to the week or the month when you want the bigger picture.

> **New in 2.0:** Lowstate grew from a to-do notebook into a planner. The
> original notebook is release 1.1.7.

## Features

**Day page** (what the app opens on)

- The timeline fits the window: the working hours (or 08:00–20:00), widened
  to whatever is scheduled that day, fill the page's height
- Hourly timeline in half hours: click an empty half hour to add something
  for 30 minutes, or press and drag across several for a longer period; drag
  tasks onto it to schedule them, drag a block's bottom edge to change how
  long it takes, overlapping items sit side by side, and a line marks the
  current time
- "For this day" split into **Must do / Could do / Not today**, with "All to
  tomorrow" for what can wait
- **Mental load** meter: the app estimates how full the day feels (0–10) from
  must-dos, urgent items, busy hours, overdue tasks and heavy days before;
  you can override it with your own rating, and on heavy days it offers to
  move one nonessential task to tomorrow. It is a planning aid, not a
  measure of stress
- **Water** tracker in glasses or bottles (200 ml – 1.2 L) with a daily goal
  from 0.5 to 5 L
- **Mood of the day** (six faces) with an optional note on what shaped it
- Day notes, moon phase, day of the year and a quote at the foot of the page
- Working hours (Settings → Planner): workdays, office hours shaded outside
  on the timeline, and a lunch break shown as a quiet band — not a habit to
  tick, not busy time — with an optional reminder; a "Lunch"/"Almoço"
  routine can be turned into it in one click

**Week and month**

- Week spread: days as rows on the left page, weekly goals and free notes on
  the right
- Month calendar with Brazilian and/or US federal holidays (US ones include
  the weekday off when one falls on a weekend), mood faces and a preview of each
  day; click a day to open it
- Month index tabs on the page edge

**Calendars** (desktop app and iPhone/iPad app)

- Connect Google, Outlook and iCloud calendars by pasting each one's secret
  iCal link (Settings → Calendars). Meetings show up read-only on the
  timeline, all-day events above it, and both in the week and month views;
  busy meeting time counts toward the mental load
- Click a meeting to see its details (place, notes, video-call link) and to
  create a "Prepare: …" task for that day
- Recurring events, moved or cancelled occurrences and time zones are handled
  by [ical.js](https://github.com/kewisch/ical.js); calendars refresh every
  15 minutes and when you come back to the window
- The links work like passwords, so they stay in the desktop app's main
  process, encrypted with the OS keychain (macOS Keychain / Windows DPAPI),
  in `calendars.json` next to the data snapshot. They never reach the page,
  aren't part of backups, and only the host is shown. Browsers can't read
  these links (no CORS), so the web app doesn't offer calendars. On the
  iPhone/iPad the app's native side fetches them and keeps the list with its
  links in the device keychain
- Work accounts (Google Workspace, Microsoft 365) may have the secret link
  turned off by an administrator

**Habits**

- Habits with an icon, the days they happen and an optional time (different
  times for different days), shown on the day page and timeline
- A monthly page of dots with gentle states — done, a little, rest — plus a
  detail panel with streaks and patterns

**Shopping list**

- A notebook page of its own (`6`): type several things at once ("2 milk,
  bread, 1kg potatoes"), and each lands in its supermarket aisle (guessed
  from the name; click the aisle to change it, and it's remembered)
- "Always buying" brings frequent things back with one click; bought items
  are ticked off and cleared together
- Copy the list as text, or on macOS send what's left to buy to Apple
  Reminders (macOS asks for permission the first time); brain dump thoughts
  can be sorted into the list

**Snippets**

- A page of its own (`7`) for code and commands you copy again and again:
  a name and the text, kept exactly as written (Tab indents)
- Search by name or text; Enter copies the first match, and every row has
  its own Copy button. Snippets are also found by the global search

**Same data on your computers** (desktop app and iPhone/iPad app)

- Settings → General → *Same data on your computers*, either way:
  - **Sign in with Google** (nothing to install — for a work computer):
    Lowstate keeps its files in your Drive's hidden app folder
    (`drive.appdata`, it can't see your other files). It needs a Google
    Cloud project of yours, once: enable the Drive API, publish the OAuth
    app (so the sign-in doesn't expire after 7 days), create a "Desktop
    app" client and load its JSON in Lowstate. The client and the sign-in
    are kept encrypted with the OS keychain, and requests use the system's
    network settings (proxies included).
  - **A folder** a cloud app keeps in step — Google Drive for desktop ("My
    Drive"), iCloud Drive or OneDrive.
- Each computer writes only its own file in `<folder>/Lowstate/devices/`
  and reads the others', so two computers never write the same file. Each
  key keeps when it last changed; the newest change wins. The first time a
  computer joins, tasks, habits, notes and lists from both sides are added
  together, and a `before-restore-…json` copy of its data is kept first.
- Calendars can sync too, behind a password typed once per computer: the
  list with its secret links travels sealed (scrypt + AES-256-GCM); the
  first time both computers' calendars are kept, then adding, removing,
  renaming or recoloring on one reaches the other. Keyboard shortcuts and
  "always on top" stay on each computer. Changes from the other computer show up when you come
  back to the window (or with *Update*, if you're using it).
- The iPhone/iPad app joins the same Google Drive files as one more
  device (Google only — there are no synced folders on iOS), and its
  calendars sync behind the same password.

**Adding from outside the app** (desktop app)

- `node scripts/lowstate-add.cjs task|note|shopping|dump "text" [--date YYYY-MM-DD] [--focus must|could|later]`
  drops a small file in the app's `inbox` folder (next to its data); the
  open app applies it within seconds, as if typed (tasks use the capture
  syntax), and sync carries it to the other computers. Handy for asking an
  assistant such as Claude to "put this in Lowstate".

**Little desk screen** (`gadget/`)

- An ESP32-2432S028 ("Cheap Yellow Display", 320×240 touch) shows today's
  page on the desk: the next meeting or timed task, and the day's Must do /
  Could do tasks with their category stamps, in the app's paper look.
  Tapping a task ticks it (repeating tasks make their next occurrence, as in
  the app)
- It is one more computer in *Same data on your computers* through Google
  Drive: it reads the computers' files from the hidden app folder and writes
  its own, so it works with every computer off. Calendars travel sealed, so
  a computer syncing through Google also leaves `lowstate-agenda.json` there
  with the next eight days' meeting titles and times (no links or notes)
- Setup, once: `node scripts/lowstate-gadget.cjs` (macOS) signs the screen in
  with Google in the browser and writes `gadget/include/secrets.h` (not
  committed); type the Wi-Fi name and password there, then
  `cd gadget && pio run -t upload` (`--place "City"` picks the weather's
  city). The day logic is tested on the computer with `gadget/test/run.sh`;
  `gadget/tools/screenshot.py` takes a screenshot over USB
- The screen opens on a home page (clock, weather from Open-Meteo, a tile per
  tool); Lowstate is the first tool, and `gadget/src/apps.cpp` lists them
- **Byteco companion:** open BYTECO (the second home tile, after LOWSTATE).
  A large version of the reference character sits next to three touch options:
  **Me motiva** (acidic, sarcastic encouragement), **Tá difícil** (support with dry wit), and
  **Me distrai** (an absurd, sarcastic question). A speech bubble replaces the menu;
  **Mais uma** repeats the selected mode and **Opções** returns to the menu.
  Loading shows an animated progress strip and a warm-colored status chip;
  **Opções** stays active while a response is loading. The ten-second cooldown
  is visible on the repeat button. **Menu** goes home.
- **Standalone OpenAI:** the ESP32 calls `https://api.openai.com/v1/responses`
  directly over certificate-verified HTTPS. After setup it needs only Wi-Fi
  and power; the Mac and `npm run byteco` are no longer required. Requests
  run in the existing network worker, avoiding simultaneous TLS connections
  with Drive. The response is streamed with a JSON filter instead of buffered.
  The three modes share the bridge's prompt source; after editing it, run
  `node scripts/byteco-prompts.cjs` and re-upload the firmware.
- **Direct API setup:** after explicitly confirming that the existing API key
  may be embedded in this personal device, run
  `node scripts/byteco-direct-setup.cjs`. It reads `OPENAI_API_KEY` from the
  ignored `.env.local` and writes only to ignored
  `gadget/include/byteco_secrets.h` (mode 600), without printing the key.
  `OPENAI_MODEL` can override the default `gpt-4.1-mini`. Then run
  `pio run -d gadget -t upload`. The firmware binary contains the credential;
  do not share that binary or the private header. This is a personal-device
  configuration, not a distribution mechanism for a shared service key.
  Only the selected fixed prompt is sent; no agenda/task content or history.
  `store: false`, 100 output tokens, one request per ten seconds, no background
  requests or automatic retries. API usage belongs to the selected project.
  On errors the screen identifies the mode-specific local fallback.
  USB command `m` requests motivation; serial logs `Byteco direct: HTTP ...`
  and `phrase ready` verify the direct route without printing credentials.
  `bash gadget/test/byteco-run.sh` validates parsing and request behavior
  offline. The optional old LAN bridge (`npm run byteco`) is retained for
  development; the firmware no longer connects to it.
- **Wi-Fi firmware updates (OTA):** run
  `node scripts/byteco-ota-setup.cjs` once, then bootstrap over USB with
  `pio run -d gadget -t upload`. This first upload also migrates the flash
  partition table to two equal 0x1F0000-byte app slots, preserving NVS.
  After that, **hold the home screen's clock for 2 s** to turn on update mode
  (or send `u` over USB), then run `npm run gadget:update` on the same
  trusted Wi-Fi, or `npm run gadget:update -- 192.168.x.x` if `byteco.local`
  is unavailable. Update mode shows the address and turns itself off after
  five minutes or when tapped; Drive and Byteco pause meanwhile. The OTA
  listener and mDNS take ~12 KB of heap, which the TLS connections to Google
  need, so they never run all the time.
  The script builds, checks the binary size, and authenticates without printing
  the password. It updates the inactive slot and reboots only after completion.
  Do not unplug power during an update. The screen displays progress.
  OTA uses ArduinoOTA authentication on the local network; firmware transport
  is not encrypted, so use only a trusted LAN and never expose the port online.
  The password stays in ignored `.env.local`; only its SHA-256 hash goes in
  ignored `gadget/include/ota_secrets.h`. Retain the same password for future
  builds. Changing flash partitions still requires USB. The binary contains
  device credentials and must not be shared.
- To fit both OTA slots, firmware uses an indexed
  RGBA portrait and disables the unused LVGL default theme. Widgets have
  explicit styles. The standard ESP32 C library and original fonts are retained.
  Each HTTPS provider loads only its required CA roots to keep TLS within the
  heap budget alongside OTA/mDNS; regenerate these public selections with
  `python3 gadget/tools/select_tls_roots.py` after refreshing the source roots.
  Certificate and hostname verification always remain enabled.
- Byteco's appearance comes from the supplied character reference, adapted
  with the built-in image tool into `gadget/assets/byteco.png`. The 48×64
  version is stored in flash as RGB565 + alpha; regenerate it with
  `uv run --with pillow python gadget/tools/convert_byteco.py`.
- Its text is DM Sans (SIL Open Font License), converted with lv_font_conv

**Everything else**

- Search everything you wrote (⌘K or `/`): tasks, day notes, brain dump,
  what went well, habits and week notes; `#category` finds everything with
  that hashtag, and clicking a task's category stamp does the same
- Tasks can have several categories (`#work #jun`): the first one is the
  main one (its color), all of them are searchable
- Repeating tasks (daily, weekdays, weekly, every two weeks, monthly,
  yearly); the next one appears when you finish the current one
- Reminders for tasks, habits and meetings, with a 10-minute snooze,
  a morning summary and an evening nudge to close the day: desktop
  notifications, or on the iPhone/iPad the next seven days handed to iOS so
  they arrive with the app closed

- "To schedule" list for things without a date, plus an Overdue list
- Brain dump page: write everything on your mind on the left page, one line
  each, then sort each thought on the right page into today, tomorrow,
  "To schedule" or the day's notes
- Close the day: a short evening ritual — what went well, and what happens
  to unfinished tasks
- Quick capture syntax: `#work`, `!urgent`, `@tomorrow`, and times like
  `14:30`, `14h` or `9h30`
- Categories as ink stamps, urgent seal, 30-day Trash with undo
- Settings in tabs: light/dark theme, eight cover colors, English or
  Portuguese, week start, holidays, quote style (Japanese proverbs,
  motivational, ironic or none), water unit, glass size and goal
- Automatic durable desktop snapshots plus manual backup and restore; in the
  desktop app a backup can include the calendars, their secret links
  encrypted with a password of yours (scrypt + AES-256-GCM)
- Installable offline PWA, Electron desktop app and an iPhone/iPad app
  (Capacitor); Windows tray support so global shortcuts keep working after
  the window is closed

## Download

Privacy policy: [giupessota.github.io/lowstate/privacy.html](https://giupessota.github.io/lowstate/privacy.html)


- **Web app:** [giupessota.github.io/lowstate](https://giupessota.github.io/lowstate/) — open it and click **Install** in the browser's address bar.
- **Windows / macOS installer:** [latest release](https://github.com/giupessota/lowstate/releases/latest)
- **iPhone / iPad:** not on the App Store; built and installed from Xcode
  (see [iPhone and iPad](#iphone-and-ipad)).

Every push to `main` also creates downloadable GitHub Actions artifacts for
Windows x64 and a universal macOS build that supports both Intel and Apple
Silicon. Version tags such as `v2.0.0`
publish those installers to the corresponding GitHub Release; tags with a
suffix such as `v2.1.0-beta.1` are published as pre-releases, which the
in-app update check ignores.

The installers aren't code-signed, so Windows SmartScreen or macOS Gatekeeper
will warn on first launch.

- **Windows:** choose "More info → Run anyway".
- **macOS:** right-click (or Control-click) the app → "Open" → confirm. On
  newer macOS versions this dialog may only offer "Move to Trash"/"Done"
  with no way to open it — if so:
  - Go to **System Settings → Privacy & Security**, scroll down, and look
    for an **"Open Anyway"** button next to the Lowstate warning (appears
    shortly after the blocked attempt); or
  - Open **Terminal** and run:
    ```bash
    xattr -dr com.apple.quarantine /Applications/Lowstate.app
    ```
  Either way, this only needs to be done once per install.

## Run in a browser

From the `todo-gadget` directory:

```bash
python3 -m http.server 4173
```

Open `http://localhost:4173`.

## Install as a browser app

Open the app in Chrome or Edge and click the **Install** icon in the address bar.
Lowstate will open in its own window and continue working offline. Browser/PWA
data is stored only on the device using `localStorage`.

The desktop app additionally mirrors tasks, notes, categories, and
settings into `lowstate-data.json` inside a separate per-user data directory. A
previous valid copy is kept as `lowstate-data.backup.json`; if Chromium's local
profile is reset or the current snapshot is damaged, Lowstate restores the
missing data automatically on launch. This remains local-only and is not cloud
sync. On the first launch, the desktop app also checks the legacy
`type-todo-desktop` profile and migrates notes left there by versions from before
the Lowstate rename.

Upgrading from 1.x: on first launch, 2.0 copies your existing tasks and
categories into the planner (dated tasks land on their day, the rest in "To
schedule"). The 1.x data is left untouched, so going back to 1.x still works.

Deleted tasks stay in the in-app Trash for 30 days. Use **Settings → General
→ Trash** to restore the latest item or empty it permanently.

## Quick capture syntax

Task details can be added without leaving the input field:

- `#work`: category (new categories are created automatically)
- `!urgent` or `!!`: urgent priority
- `@today`, `@tomorrow`, `@weekend`, `@nextweek`: due date
- `14:30`, `14h`, `9h30`: start time on the timeline

Portuguese aliases such as `!urgente`, `@hoje`, and `@amanhã` also work.

## Desktop edition

From the `todo-gadget` directory:

```bash
npm install
npm start
```

To create installers:

```bash
npm run dist:mac
npm run dist:win
```

Installer filenames include the target architecture, for example
`Lowstate-2.0.0-universal.dmg` and `Lowstate-Setup-2.0.0-x64.exe`.
The Windows installer can also be built on macOS with `npm run dist:win -- --x64`;
the universal macOS build is `npm run dist:mac -- --universal`.

To preview changes without touching your installed app's data, point the
desktop edition at a copy of the data folder:

```bash
LOWSTATE_DATA_DIR=/path/to/copy npm start
```

To run syntax checks and the automated tests:

```bash
npm run check
```

## iPhone and iPad

The same web app wrapped with [Capacitor](https://capacitorjs.com) (the
Xcode project is in `ios/`). On a phone it gets a tab bar (Day, Week, Month,
Habits, More) and the day splits into List and Hours; on an iPad it keeps
the computer layout. A small native side (`ios/App/App/Lowstate*.swift`)
gives the page what the desktop's main process gives it:

- **Data:** mirrored into `Application Support/Lowstate Data/lowstate-data.json`
  (the desktop's format), which refills the page if iOS clears its storage
- **Sync:** Google Drive with an iOS OAuth client (PKCE; the sign-in stays
  in the keychain), running the desktop's engine (`sync-core.js`)
- **Reminders:** local notifications for the next seven days, redone after
  every change and whenever the app is opened or left
- **Calendars:** feeds fetched natively; the list, its links and the sync
  password in the keychain; sealing compatible with the desktop (`seal.js`)
- **Backups:** saved through the share sheet ("Save to Files", AirDrop…)

To build it you need Xcode with the iOS platform installed, and your Apple
ID in Xcode → Settings → Accounts:

```bash
npm install
npm run ios:run      # builds the page into www/ and runs on a simulator or device
npm run ios:open     # or open the project in Xcode
```

For Google sign-in, create an **iOS** OAuth client in the same Google Cloud
project as the desktop client (bundle ID `com.giupessota.lowstate`) and put
its ID in `google-ios-client.json` at the project root (git-ignored):

```json
{ "clientId": "1234567890-abc….apps.googleusercontent.com" }
```

Drive's app folder belongs to the Cloud project, so the iPhone/iPad sees the
same files as the computers. Without this file the app works but can't sync.

To install on a device: choose your team under Signing & Capabilities,
enable Developer Mode on the device (Settings → Privacy & Security), run it
from Xcode, then trust your developer certificate on the device (Settings →
General → VPN & Device Management). With a free Apple account the install
stops opening after 7 days and has to be run again from Xcode; the data
stays on the device and in Drive.

## Keyboard shortcuts

**Global (desktop app — work from anywhere, even when the app is hidden):**

- `Ctrl/Cmd + Shift + Space`: show / hide Lowstate
- `Ctrl/Cmd + Shift + N`: open today's page ready to capture
- `Ctrl/Cmd + Shift + B`: brain dump — empty your head, sort it later

On Windows, clicking the window's **X** hides Lowstate in the system tray so
these shortcuts remain active. Use the tray menu's **Quit** command to exit it
completely.

**In-app (while the window is focused):**

- `1` `2` `3` `4` `5` `6` `7`: Day, Week, Month, Habits, Brain dump, Shopping, Snippets
- `←` `→`: previous / next day, week or month
- `T`: back to today
- `B`: brain dump
- `⌘K` / `Ctrl+K` or `/`: search tasks, notes, brain dump, what went well and habits
- `N`: jump to the capture field
- `Enter`: add the task
- `Alt+↑` / `Alt+↓` on a timeline task: move it 15 minutes; with `Shift`, change how long it takes
- `Esc`: leave the field / close a dialog
