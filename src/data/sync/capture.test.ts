import { describe, expect, it } from 'vitest';
import { seedSampleData } from '../sample';
import { field, freshAdapter, values } from '../test-helpers';
import type { Row } from '../transport';
import { baseIds, pick } from './capture';
import { SYNCED, specOf } from './registry';

async function outboxLines(h: Awaited<ReturnType<typeof freshAdapter>>) {
  return (await h.transport.query('SELECT seq, tbl, line, hlc FROM sync_outbox ORDER BY seq')).map((r) => ({ seq: Number(r['seq']), hlc: Number(r['hlc']), ...(JSON.parse(String(r['line'])) as { t: string; r: Row; s: Row }) }));
}

describe('outbox capture', () => {
  it('the 83-chip sample: every synced row has one outbox line equal to the row, and nothing else does', async () => {
    const h = await freshAdapter('2026-11-23T10:30:00Z');
    await seedSampleData(h.adapter);
    const lines = await outboxLines(h);
    const byKey = new Map<string, (typeof lines)[number]>();
    for (const l of lines) {
      const spec = specOf(l.t, l.r);
      const k = `${l.t}\u001f${spec.pk.map((c) => String(l.r[c])).join('\u001f')}`;
      expect(byKey.has(k), `one line per row: ${k}`).toBe(false);
      byKey.set(k, l);
    }
    let rows = 0;
    for (const tbl of Object.keys(SYNCED)) {
      for (const r of await h.transport.query(`SELECT * FROM ${tbl}`)) {
        const spec = specOf(tbl, r);
        const k = `${tbl}\u001f${spec.pk.map((c) => String(r[c])).join('\u001f')}`;
        const isCacheOnly = tbl === 'field_values' && r['first_num'] == null && r['first_text'] == null && r['first_ref'] == null;
        if (isCacheOnly) {
          expect(byKey.has(k), `a blank field's first correction is not a fact: ${k}`).toBe(false);
          continue;
        }
        const l = byKey.get(k);
        expect(l, `outbox line for ${k}`).toBeDefined();
        expect(l!.r, k).toEqual(pick(r, spec.file));
        expect(l!.s, k).toEqual(pick(r, spec.stamps));
        rows++;
      }
    }
    expect(rows).toBe(lines.length);
    // hlc rises with the outbox, so a file's hlc_max is its last stamp
    const stamps = lines.map((l) => l.hlc).filter((x) => x > 0);
    expect(stamps.every((x, i) => i === 0 || x > stamps[i - 1]! || x === stamps[i - 1])).toBe(true);
  }, 120_000);

  it('every register column equals its latest write, and each write names the one it replaced', async () => {
    const h = await freshAdapter('2026-11-23T10:30:00Z');
    await seedSampleData(h.adapter);
    const ops = await h.adapter.operators();
    await h.adapter.setOperatorHidden(ops.list[0]!.id, true);
    await h.adapter.setOperatorHidden(ops.list[0]!.id, false);
    const sets = await h.transport.query('SELECT * FROM sync_sets ORDER BY hlc');
    const latest = new Map<string, Row>();
    for (const s of sets) {
      const k = `${String(s['tbl'])}\u001f${String(s['row_id'])}\u001f${String(s['col'])}`;
      const prev = latest.get(k);
      expect(baseIds(s), k).toEqual(prev ? [String(prev['id'])] : []);
      latest.set(k, s);
    }
    for (const [k, s] of latest) {
      const [tbl, row, col] = k.split('\u001f') as [string, string, string];
      const spec = SYNCED[tbl]!;
      if (spec.registers.find((r) => r.col === col)!.virtual) continue;
      const cur = (await h.transport.query(`SELECT ${col} AS v FROM ${tbl} WHERE ${spec.pk[0]} = ?`, [row]))[0]!;
      expect(cur['v'], k).toEqual(JSON.parse(String(s['value'])));
    }
    const hidden = [...latest.entries()].find(([k]) => k.endsWith('\u001fhidden'))!;
    expect(JSON.parse(String(hidden[1]['value']))).toBe(0);
  }, 120_000);

  it("each chip event names the chip's head when it was logged (expect events never are one), and the chip caches its head", async () => {
    const h = await freshAdapter('2026-11-23T10:30:00Z');
    await seedSampleData(h.adapter);
    for (const c of await h.transport.query('SELECT record_id, head_event_id FROM chips')) {
      const evs = await h.transport.query('SELECT id, type, base_event_id FROM chip_events WHERE chip_id = ? ORDER BY rowid', [c['record_id']!]);
      let head: unknown = null;
      for (const e of evs) {
        expect(e['base_event_id']).toBe(head);
        if (e['type'] !== 'expect') head = e['id'];
      }
      expect(c['head_event_id']).toBe(head);
    }
  }, 120_000);

  it('a photo on a blank field and every later value are corrections: edit rows chained by base, no new fact', async () => {
    const h = await freshAdapter();
    const lp = await h.adapter.createChipTypeFromTemplate('lpdn2');
    const s = await h.adapter.getSetup(lp);
    const r = await h.adapter.checkIn({ chipTypeId: lp, chipCode: 'K-1', result: 'accept', values: values(s, { above_square: 150 }) });
    const photoField = s.fields.find((f) => f.type === 'photo' && f.scope === 'step' && f.stepRole === 'check_in');
    if (photoField) {
      await h.adapter.addPhoto({ chipId: r.chipId, recordId: r.stepRecordId, fieldDefId: photoField.id, jpeg: new Uint8Array([1, 2, 3]) });
      const e = await h.transport.query('SELECT old_ref, new_ref FROM value_edits WHERE record_id = ? AND field_def_id = ?', [r.stepRecordId, photoField.id]);
      expect(e).toHaveLength(1);
      expect(e[0]!['old_ref']).toBeNull();
    }
    const above = field(s, 'above_square');
    await h.adapter.correctValues([{ recordId: r.stepRecordId, fieldDefId: above.id, value: 151 }]);
    await h.adapter.correctValues([{ recordId: r.stepRecordId, fieldDefId: above.id, value: 152 }]);
    const edits = await h.transport.query('SELECT id, base_ids, new_num FROM value_edits WHERE field_def_id = ? ORDER BY rowid', [above.id]);
    expect(edits.map((e) => [baseIds(e), e['new_num']])).toEqual([
      [[], 151],
      [[String(edits[0]!['id'])], 152],
    ]);
    const fv = (await h.transport.query('SELECT first_num, value_num FROM field_values WHERE record_id = ? AND field_def_id = ?', [r.stepRecordId, above.id]))[0]!;
    expect(fv).toEqual({ first_num: 150, value_num: 152 });
    const lines = (await outboxLines(h)).filter((l) => l.t === 'field_values' && l.r['field_def_id'] === above.id);
    expect(lines.map((l) => l.r['first_num'])).toEqual([150]);
  });

  it('a raw INSERT into a synced table is refused, so no write can skip the outbox', async () => {
    const h = await freshAdapter();
    const { capture } = await import('./capture');
    await expect(capture(h.transport.query, [{ sql: "INSERT INTO materials (id, name) VALUES ('m', 'Si')" }])).rejects.toThrow(/insert\(\)/);
  });
});
