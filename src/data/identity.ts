/**
 * Deterministic ids (docs/2026-11-24-sync-and-operators-design.md, section 3 "Identity"):
 * UUIDv5 in one fixed namespace of the kind and the key parts joined by U+001F, every key
 * text through nameKey. Python's uuid.uuid5 computes the same ids, so the PC toolkit can join on them.
 */
const NAMESPACE = '3f0c7d5e-9a1b-4c2d-8e6f-1a2b3c4d5e6f';
const SEP = '\u001f';

/** NFC, trimmed, inner whitespace collapsed to one space, lower case. */
export function nameKey(text: string): string {
  return text.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function operatorIdOf(name: string): string {
  return uuidv5(['operator', nameKey(name)].join(SEP));
}

function uuidv5(name: string): string {
  const ns = NAMESPACE.replace(/-/g, '').match(/../g)!.map((h) => parseInt(h, 16));
  const h = sha1(new Uint8Array([...ns, ...new TextEncoder().encode(name)])).slice(0, 16);
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const hex = Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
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
