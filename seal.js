// Sealing secrets with a password where there is no Node: the iOS app's page.
// The exact format of desktop-calendars.cjs sealSecrets/openSecrets — scrypt
// (N=16384, r=8, p=1, as Node's scryptSync) derives an AES-256-GCM key — so
// a calendar list sealed on a computer opens here and the other way round.
// Web Crypto has AES-GCM and PBKDF2 but no scrypt; scrypt's mixing step
// (Salsa20/8, BlockMix, ROMix; RFC 7914) is written out below.
(function exposeLowstateSeal(root, factory) {
  const api = factory(root.crypto);
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.LowstateSeal = api;
})(typeof globalThis !== "undefined" ? globalThis : this, (webCrypto) => {
  const SEAL_VERSION = 1;
  const N = 16384;
  const R = 8;
  const P = 1;
  const subtle = webCrypto.subtle;

  class SealError extends Error {
    constructor(code) {
      super(code);
      this.code = code;
    }
  }

  // ---------- scrypt (RFC 7914) ----------

  function salsa20_8(B, x) {
    for (let i = 0; i < 16; i++) x[i] = B[i];
    const rotl = (a, b) => (a << b) | (a >>> (32 - b));
    for (let i = 0; i < 8; i += 2) {
      x[4] ^= rotl(x[0] + x[12], 7); x[8] ^= rotl(x[4] + x[0], 9);
      x[12] ^= rotl(x[8] + x[4], 13); x[0] ^= rotl(x[12] + x[8], 18);
      x[9] ^= rotl(x[5] + x[1], 7); x[13] ^= rotl(x[9] + x[5], 9);
      x[1] ^= rotl(x[13] + x[9], 13); x[5] ^= rotl(x[1] + x[13], 18);
      x[14] ^= rotl(x[10] + x[6], 7); x[2] ^= rotl(x[14] + x[10], 9);
      x[6] ^= rotl(x[2] + x[14], 13); x[10] ^= rotl(x[6] + x[2], 18);
      x[3] ^= rotl(x[15] + x[11], 7); x[7] ^= rotl(x[3] + x[15], 9);
      x[11] ^= rotl(x[7] + x[3], 13); x[15] ^= rotl(x[11] + x[7], 18);
      x[1] ^= rotl(x[0] + x[3], 7); x[2] ^= rotl(x[1] + x[0], 9);
      x[3] ^= rotl(x[2] + x[1], 13); x[0] ^= rotl(x[3] + x[2], 18);
      x[6] ^= rotl(x[5] + x[4], 7); x[7] ^= rotl(x[6] + x[5], 9);
      x[4] ^= rotl(x[7] + x[6], 13); x[5] ^= rotl(x[4] + x[7], 18);
      x[11] ^= rotl(x[10] + x[9], 7); x[8] ^= rotl(x[11] + x[10], 9);
      x[9] ^= rotl(x[8] + x[11], 13); x[10] ^= rotl(x[9] + x[8], 18);
      x[12] ^= rotl(x[15] + x[14], 7); x[13] ^= rotl(x[12] + x[15], 9);
      x[14] ^= rotl(x[13] + x[12], 13); x[15] ^= rotl(x[14] + x[13], 18);
    }
    for (let i = 0; i < 16; i++) B[i] = (B[i] + x[i]) | 0;
  }

  // B (32·r words) → B; Y is scratch of the same size.
  function blockMix(B, Y, r, X, scratch) {
    const words = 32 * r;
    for (let i = 0; i < 16; i++) X[i] = B[words - 16 + i];
    for (let block = 0; block < 2 * r; block++) {
      for (let i = 0; i < 16; i++) X[i] ^= B[block * 16 + i];
      salsa20_8(X, scratch);
      // Even blocks to the first half, odd ones to the second.
      const out = (block % 2 === 0 ? block / 2 : r + (block - 1) / 2) * 16;
      for (let i = 0; i < 16; i++) Y[out + i] = X[i];
    }
    B.set(Y);
  }

  function roMix(B, r, n) {
    const words = 32 * r;
    const V = new Uint32Array(words * n);
    const Y = new Uint32Array(words);
    const X = new Uint32Array(16);
    const scratch = new Uint32Array(16);
    for (let i = 0; i < n; i++) {
      V.set(B, i * words);
      blockMix(B, Y, r, X, scratch);
    }
    for (let i = 0; i < n; i++) {
      const j = B[words - 16] & (n - 1);
      for (let k = 0; k < words; k++) B[k] ^= V[j * words + k];
      blockMix(B, Y, r, X, scratch);
    }
  }

  async function pbkdf2(password, salt, length) {
    const key = await subtle.importKey("raw", password, "PBKDF2", false, ["deriveBits"]);
    return new Uint8Array(await subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 1 }, key, length * 8));
  }

  async function scrypt(password, salt, { n = N, r = R, p = P, length = 32 } = {}) {
    const pass = new TextEncoder().encode(password);
    const bytes = await pbkdf2(pass, salt, p * 128 * r);
    const view = new DataView(bytes.buffer);
    for (let block = 0; block < p; block++) {
      const offset = block * 128 * r;
      const B = new Uint32Array(32 * r);
      for (let i = 0; i < B.length; i++) B[i] = view.getUint32(offset + i * 4, true);
      roMix(B, r, n);
      for (let i = 0; i < B.length; i++) view.setUint32(offset + i * 4, B[i], true);
    }
    return pbkdf2(pass, bytes, length);
  }

  // ---------- sealing ----------

  const toBase64 = (bytes) => {
    let text = "";
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(text);
  };
  const fromBase64 = (text) => Uint8Array.from(atob(String(text || "")), (char) => char.charCodeAt(0));

  async function aesKey(password, salt) {
    return subtle.importKey("raw", await scrypt(password, salt), "AES-GCM", false, ["encrypt", "decrypt"]);
  }

  async function seal(value, password) {
    if (typeof password !== "string" || password.length < 4) throw new SealError("password-short");
    const salt = webCrypto.getRandomValues(new Uint8Array(16));
    const iv = webCrypto.getRandomValues(new Uint8Array(12));
    const key = await aesKey(password, salt);
    const plain = new TextEncoder().encode(JSON.stringify(value));
    // Web Crypto appends the 16-byte tag; the sealed format keeps it apart.
    const out = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv }, key, plain));
    return {
      v: SEAL_VERSION,
      kdf: "scrypt",
      salt: toBase64(salt),
      iv: toBase64(iv),
      tag: toBase64(out.subarray(out.length - 16)),
      data: toBase64(out.subarray(0, out.length - 16)),
    };
  }

  async function open(sealed, password) {
    if (!sealed || sealed.v !== SEAL_VERSION || sealed.kdf !== "scrypt") throw new SealError("sealed-format");
    try {
      const key = await aesKey(String(password || ""), fromBase64(sealed.salt));
      const data = fromBase64(sealed.data);
      const tag = fromBase64(sealed.tag);
      const joined = new Uint8Array(data.length + tag.length);
      joined.set(data);
      joined.set(tag, data.length);
      const plain = await subtle.decrypt({ name: "AES-GCM", iv: fromBase64(sealed.iv) }, key, joined);
      return JSON.parse(new TextDecoder().decode(plain));
    } catch {
      throw new SealError("password");
    }
  }

  return { scrypt, seal, open, SealError };
});
