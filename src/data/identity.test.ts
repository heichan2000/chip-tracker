import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { ids, nameKey, operatorIdOf, sha256Hex, v5 } from './identity';
import { hlcText, mergeHlc, nextHlc } from './sync/hlc';

const NS = Buffer.from('3f0c7d5e9a1b4c2d8e6f1a2b3c4d5e6f', 'hex');
function nodeV5(...parts: string[]) {
  const h = createHash('sha1').update(NS).update(parts.join('\u001f'), 'utf8').digest();
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

describe('deterministic ids', () => {
  it('v5 equals the UUIDv5 of node:crypto for ASCII, Korean and µ text', () => {
    for (const parts of [['chip', 'a123-07'], ['choice_item', 'x', 'label', '스크래치'], ['fixture', 'y', 'chip >5µm']]) expect(v5(...parts)).toBe(nodeV5(...parts));
  });
  it('sha256 equals node:crypto on empty, short and multi-block input', () => {
    for (const s of ['', 'abc', 'x'.repeat(55), 'y'.repeat(56), 'z'.repeat(1000), '스크래치 µm']) expect(sha256Hex(s)).toBe(createHash('sha256').update(s, 'utf8').digest('hex'));
  });
  it('one natural key is one id, whatever the case or spacing', () => {
    expect(ids.chip('A123-07')).toBe(ids.chip(' a123-07 '));
    expect(ids.choiceItem('l', '  Edge chip near pad ')).toBe(ids.choiceItem('l', 'edge chip  near pad'));
    expect(ids.choiceItem('l', 'Chip >5µm')).not.toBe(ids.choiceItem('l', 'Chip <5µm'));
    expect(operatorIdOf('Mei')).toBe(v5('operator', nameKey(' mei ')));
  });
});

describe('adversary A H1: the HLC is one bounded integer', () => {
  it('with one clock 3 years ahead, 1,000,001 causal stamps stay ordered and merge never moves back', () => {
    const realNow = Date.parse('2026-11-24T08:00:00.000Z');
    let team = nextHlc(0, Date.parse('2029-11-24T08:00:00.000Z'));
    const stamps: number[] = [];
    for (let i = 0; i < 1_000_001; i++) {
      team = nextHlc(team, realNow + i * 60_000);
      if (i >= 999_997) stamps.push(team);
    }
    const [a, b, c, d] = stamps;
    console.log('H1 consecutive causal stamps:', stamps.map(hlcText));
    expect([a! < b!, b! < c!, c! < d!]).toEqual([true, true, true]);
    expect(mergeHlc(b!, c!)).toBe(c);
    expect(Number.isSafeInteger(nextHlc(0, Date.parse('2200-01-01T00:00:00Z')))).toBe(true);
  });
});
