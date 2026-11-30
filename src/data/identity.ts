/**
 * Deterministic ids (docs/2026-11-24-sync-and-operators-design.md, section 3 "Identity"):
 * UUIDv5 in one fixed namespace of the kind and the key parts joined by U+001F, every key
 * text through nameKey. Python's uuid.uuid5 computes the same ids, so the PC toolkit can join on them.
 */
const NAMESPACE = '3f0c7d5e-9a1b-4c2d-8e6f-1a2b3c4d5e6f';
const SEP = '\u001f';
const utf8 = new TextEncoder();

/** NFC, trimmed, inner whitespace collapsed to one space, lower case. */
export function nameKey(text: string): string {
  return text.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function operatorIdOf(name: string): string {
  return v5('operator', nameKey(name));
}

/** UUIDv5 of the parts joined by U+001F. */
export function v5(...parts: string[]): string {
  const ns = NAMESPACE.replace(/-/g, '').match(/../g)!.map((h) => parseInt(h, 16));
  const h = sha1(new Uint8Array([...ns, ...utf8.encode(parts.join(SEP))])).slice(0, 16);
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const hex = toHex(h);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Every deterministic id, by kind. A natural key is fixed when the row is made. */
export const ids = {
  chip: (code: string) => v5('chip', nameKey(code)),
  chipType: (name: string) => v5('chip_type', nameKey(name)),
  material: (name: string) => v5('material', nameKey(name)),
  toolType: (stableKey: string) => v5('tool_type', stableKey),
  fixture: (chipType: string, label: string) => v5('fixture', chipType, nameKey(label)),
  choiceList: (chipType: string, stableKey: string) => v5('choice_list', chipType, stableKey),
  /** A typed item: its label is its identity, so two different labels never share an id. */
  choiceItem: (list: string, label: string) => v5('choice_item', list, 'label', nameKey(label)),
  templateItem: (list: string, key: string) => v5('choice_item', list, 'tpl', key),
  /** An item key logged before migration 003 on one device, so its old values still resolve everywhere. */
  choiceAlias: (list: string, deviceId: string, key: string) => v5('choice_alias', list, deviceId, key),
  /** The whole file's codes in file order: independent of what the importing device already holds. */
  expectedList: (chipType: string, codes: string[]) => v5('expected_list', chipType, sha256Hex(codes.map(nameKey).join('\n'))),
  expectedChip: (list: string, chip: string) => v5('expected_chip', list, chip),
  templateVersion: (chipType: string, templateKey: string, definitionsHash: string) => v5('setup_version', chipType, 'template', templateKey, definitionsHash),
  stepDef: (version: string, stableKey: string) => v5('step_def', version, stableKey),
  phaseDef: (version: string, step: string, stableKey: string) => v5('phase_def', version, step, stableKey),
  fieldDef: (version: string, stableKey: string) => v5('field_def', version, stableKey),
  layerDef: (version: string, stableKey: string) => v5('layer_def', version, stableKey),
  templateRecipe: (chipType: string, templateKey: string, stepKey: string, valuesJson: string, changeNote: string | null) =>
    v5('recipe', chipType, 'template', templateKey, stepKey, sha256Hex(`${valuesJson}${SEP}${changeNote}`)),
};

export function toHex(b: Uint8Array): string {
  let s = '';
  for (const x of b) s += x.toString(16).padStart(2, '0');
  return s;
}

/** SHA-256 hex of text (UTF-8) or bytes. */
export function sha256Hex(data: string | Uint8Array): string {
  return toHex(sha256(typeof data === 'string' ? utf8.encode(data) : data));
}

const K256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** SHA-256 (FIPS 180-4). Synchronous, like sha1 below: crypto.subtle is async and missing in a non-secure webview. */
export function sha256(msg: Uint8Array): Uint8Array {
  const len = msg.length;
  const blocks = Math.ceil((len + 9) / 64);
  const buf = new Uint8Array(blocks * 64);
  buf.set(msg);
  buf[len] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(buf.length - 8, Math.floor((len * 8) / 0x100000000));
  view.setUint32(buf.length - 4, (len * 8) >>> 0);
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < buf.length; off += 64) {
    for (let t = 0; t < 16; t++) w[t] = view.getUint32(off + t * 4);
    for (let t = 16; t < 64; t++) {
      const a = w[t - 15]!;
      const b = w[t - 2]!;
      const s0 = rotr(a, 7) ^ rotr(a, 18) ^ (a >>> 3);
      const s1 = rotr(b, 17) ^ rotr(b, 19) ^ (b >>> 10);
      w[t] = (w[t - 16]! + s0 + w[t - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(e!, 6) ^ rotr(e!, 11) ^ rotr(e!, 25);
      const ch = (e! & f!) ^ (~e! & g!);
      const t1 = (h! + S1 + ch + K256[t]! + w[t]!) >>> 0;
      const S0 = rotr(a!, 2) ^ rotr(a!, 13) ^ rotr(a!, 22);
      const maj = (a! & b!) ^ (a! & c!) ^ (b! & c!);
      const t2 = (S0 + maj) >>> 0;
      [h, g, f, e, d, c, b, a] = [g, f, e, (d! + t1) >>> 0, c, b, a, (t1 + t2) >>> 0];
    }
    H[0] = (H[0]! + a!) >>> 0;
    H[1] = (H[1]! + b!) >>> 0;
    H[2] = (H[2]! + c!) >>> 0;
    H[3] = (H[3]! + d!) >>> 0;
    H[4] = (H[4]! + e!) >>> 0;
    H[5] = (H[5]! + f!) >>> 0;
    H[6] = (H[6]! + g!) >>> 0;
    H[7] = (H[7]! + h!) >>> 0;
  }
  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  H.forEach((v, i) => ov.setUint32(i * 4, v));
  return out;
}

/** SHA-1 (FIPS 180-4). Synchronous, so ids work where crypto.subtle is missing (a non-secure webview). */
function sha1(msg: Uint8Array): Uint8Array {
  const len = msg.length;
  const words = new Uint32Array((((len + 8) >> 6) + 1) * 16);
  for (let i = 0; i < len; i++) words[i >> 2]! |= msg[i]! << (24 - (i % 4) * 8);
  words[len >> 2]! |= 0x80 << (24 - (len % 4) * 8);
  words[words.length - 1] = len * 8;
  let [a, b, c, d, e] = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const w = new Uint32Array(80);
  const rotl = (x: number, n: number) => (x << n) | (x >>> (32 - n));
  for (let blk = 0; blk < words.length; blk += 16) {
    for (let t = 0; t < 80; t++) w[t] = t < 16 ? words[blk + t]! : rotl(w[t - 3]! ^ w[t - 8]! ^ w[t - 14]! ^ w[t - 16]!, 1);
    let [A, B, C, D, E] = [a, b, c, d, e];
    for (let t = 0; t < 80; t++) {
      const f = t < 20 ? (B & C) | (~B & D) : t < 40 ? B ^ C ^ D : t < 60 ? (B & C) | (B & D) | (C & D) : B ^ C ^ D;
      const k = t < 20 ? 0x5a827999 : t < 40 ? 0x6ed9eba1 : t < 60 ? 0x8f1bbcdc : 0xca62c1d6;
      const tmp = (rotl(A, 5) + f + E + k + w[t]!) >>> 0;
      [E, D, C, B, A] = [D, C, rotl(B, 30) >>> 0, A, tmp];
    }
    [a, b, c, d, e] = [(a + A) >>> 0, (b + B) >>> 0, (c + C) >>> 0, (d + D) >>> 0, (e + E) >>> 0];
  }
  const out = new Uint8Array(20);
  [a, b, c, d, e].forEach((v, i) => {
    out[i * 4] = v >>> 24;
    out[i * 4 + 1] = (v >>> 16) & 0xff;
    out[i * 4 + 2] = (v >>> 8) & 0xff;
    out[i * 4 + 3] = v & 0xff;
  });
  return out;
}
