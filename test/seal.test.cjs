// seal.js (the iOS app's page) must match desktop-calendars.cjs exactly, so
// a calendar list sealed on a computer opens on the iPhone/iPad and back.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const Seal = require("../seal.js");
const { sealSecrets, openSecrets } = require("../desktop-calendars.cjs");

const hex = (bytes) => Buffer.from(bytes).toString("hex");

test("scrypt matches RFC 7914's test vector", async () => {
  const key = await Seal.scrypt("password", new TextEncoder().encode("NaCl"), { n: 1024, r: 8, p: 16, length: 64 });
  assert.equal(hex(key), "fdbabe1c9d3472007856e7190d01e9fe7c6ad7cbc8237830e77376634b3731622eaf30d92e22a3886ff109279d9830dac727afb94a83ee6d8360cbdfa2cc0640");
});

test("scrypt matches Node's scryptSync with the app's settings", async () => {
  const salt = crypto.randomBytes(16);
  const password = "senha çom acentos ✓";
  const mine = await Seal.scrypt(password, new Uint8Array(salt));
  assert.equal(hex(mine), crypto.scryptSync(password, salt, 32).toString("hex"));
});

const LIST = [{ name: "Trabalho", color: "#34508a", enabled: true, url: "https://calendar.example.com/secret/abc.ics" }];

test("sealed on a computer, opened here", async () => {
  const sealed = sealSecrets(LIST, "minha senha");
  assert.deepEqual(await Seal.open(sealed, "minha senha"), LIST);
});

test("sealed here, opened on a computer", async () => {
  const sealed = await Seal.seal(LIST, "minha senha");
  assert.deepEqual(Object.keys(sealed).sort(), ["data", "iv", "kdf", "salt", "tag", "v"]);
  assert.deepEqual(openSecrets(sealed, "minha senha"), LIST);
});

test("a wrong password or a short one is refused", async () => {
  const sealed = await Seal.seal(LIST, "minha senha");
  await assert.rejects(Seal.open(sealed, "outra senha"), { code: "password" });
  await assert.rejects(Seal.seal(LIST, "abc"), { code: "password-short" });
  await assert.rejects(Seal.open({ v: 9 }, "minha senha"), { code: "sealed-format" });
});
