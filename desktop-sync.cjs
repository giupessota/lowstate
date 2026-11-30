// Keeping the same data on several computers through a folder that a sync
// app already keeps in step (Google Drive for desktop, iCloud Drive,
// OneDrive, Dropbox). No account, no server: each computer writes only its
// own file in "<folder>/Lowstate/devices/<device>.json", so two computers
// never write the same file, and reads the others' files.
//
// Every app key carries when it last changed and on which computer. When
// files are combined, the newest change of each key wins (one person using
// one computer at a time is the expected case). The first time a computer
// joins a folder that already has data, lists of things (tasks, habits,
// notes by day…) from both sides are added together instead, and a copy of
// the local data is kept before anything changes.

const fs = require("fs");
const path = require("path");
const core = require("./sync-core.js");

const { SYNC_VERSION, MAX_FILE_BYTES, LOCAL_ONLY, isSyncedKey, trackChanges, unionValues, combine, ownFile, isDeviceFile } = core;

function readJSONFile(file) {
  try {
    const stat = fs.statSync(file);
    if (stat.size > MAX_FILE_BYTES) return null;
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function writeJSONFile(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value)}\n`, { mode: 0o600 });
  fs.renameSync(temporary, file);
}

const syncDir = (folder) => path.join(folder, "Lowstate", "devices");

// The other computers' files (cloud apps' conflict copies such as
// "abc (1).json" are read too: they are still that computer's data).
function readOthers(folder, device) {
  let names = [];
  try {
    names = fs.readdirSync(syncDir(folder));
  } catch {
    return null;
  }
  return names
    .filter((name) => name.endsWith(".json") && !name.startsWith(`${device}.`) && !name.startsWith(`${device} `))
    .map((name) => readJSONFile(path.join(syncDir(folder), name)))
    .filter((file) => isDeviceFile(file, device));
}

function writeOwn(folder, details) {
  writeJSONFile(path.join(syncDir(folder), `${details.device}.json`), ownFile(details));
}

// Where the files go: a folder a cloud app keeps in step. Other transports
// (Google Drive through its API) have the same shape.
function folderTransport(folder) {
  return {
    kind: "folder",
    label: folder,
    async readOthers(device) {
      const others = readOthers(folder, device);
      if (others === null && !fs.existsSync(folder)) throw Object.assign(new Error("unavailable"), { code: "unavailable" });
      return others || [];
    },
    async writeOwn(file) {
      writeJSONFile(path.join(syncDir(folder), `${file.device}.json`), file);
    },
  };
}

// Usual places of Google Drive for desktop, to offer as the folder.
function suggestFolders({ home, platform, exists = fs.existsSync, list = (dir) => fs.readdirSync(dir) }) {
  // Paths in the style of the computer asked about, whichever one runs this.
  const { join } = platform === "win32" ? path.win32 : path.posix;
  const found = [];
  const drives = ["My Drive", "Meu Drive", "Mi unidad"];
  if (platform === "darwin") {
    const cloud = join(home, "Library", "CloudStorage");
    try {
      list(cloud).filter((entry) => entry.startsWith("GoogleDrive-")).forEach((entry) => {
        drives.forEach((drive) => {
          const candidate = join(cloud, entry, drive);
          if (exists(candidate)) found.push({ kind: "google", path: candidate });
        });
      });
    } catch {
      // No CloudStorage folder: nothing installed.
    }
    const icloud = join(home, "Library", "Mobile Documents", "com~apple~CloudDocs");
    if (exists(icloud)) found.push({ kind: "icloud", path: icloud });
  } else if (platform === "win32") {
    "DEFGHIJ".split("").forEach((letter) => drives.forEach((drive) => {
      const candidate = `${letter}:\\${drive}`;
      if (exists(candidate)) found.push({ kind: "google", path: candidate });
    }));
    const oneDrive = join(home, "OneDrive");
    if (exists(oneDrive)) found.push({ kind: "onedrive", path: oneDrive });
  }
  return found;
}

// The desktop app's engine: config and change times are files on disk.
function createSync(options) {
  return core.createSync({ files: { read: readJSONFile, write: writeJSONFile }, transportFor: defaultTransport, ...options });
}

function defaultTransport(target) {
  if (target?.kind === "folder") return folderTransport(target.folder);
  throw new Error(`No transport for ${target?.kind}`);
}

module.exports = {
  SYNC_VERSION,
  LOCAL_ONLY,
  isSyncedKey,
  trackChanges,
  unionValues,
  combine,
  readOthers,
  writeOwn,
  ownFile,
  isDeviceFile,
  folderTransport,
  suggestFolders,
  createSync,
};
