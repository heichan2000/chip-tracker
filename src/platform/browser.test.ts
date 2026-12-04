import { describe, expect, it } from 'vitest';
import { adapterInternals, createDataAdapter } from '../data/adapter';
import { createSqlJsTransport } from '../data/sqljs-transport';
import { createBrowserNative } from './browser';

describe('browser native', () => {
  it('reports what it cannot do and keeps photos in memory by content hash', async () => {
    const n = createBrowserNative();
    expect(n.kind).toBe('browser');
    expect(await n.snapshot('x')).toBeNull();
    expect(n.xlsxAvailable).toBe(false);
    expect(n.cameraScanAvailable).toBe(false);
    const p = await n.savePhoto(new Uint8Array([1, 2, 3]));
    expect(p.relPath).toBe(`photos/${p.sha256}.jpg`);
    expect(p.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await n.photoSrc(p.relPath)).toMatch(/^blob:/);
  });

  it('a photo attaches to a chip and fills its photo field', async () => {
    const adapter = await createDataAdapter({ transport: await createSqlJsTransport(), native: createBrowserNative() });
    await adapterInternals(adapter).setOperator(await adapterInternals(adapter).addOperator('Mina'));
    const lp = await adapter.createChipTypeFromTemplate('lpdn2');
    const r = await adapter.checkIn({ chipTypeId: lp, chipCode: 'P-1', result: 'accept', values: [] });
    const setup = await adapter.getSetup(lp);
    const photoField = setup.fields.find((f) => f.stableKey === 'ci_photo')!;
    const before = await adapter.chipDetail(r.chipId);
    const stepRec = before.steps.find((s) => s.role === 'check_in')!.values[0]!.recordId;
    const ph = await adapter.addPhoto({ chipId: r.chipId, jpeg: new Uint8Array([9, 9]), recordId: stepRec, fieldDefId: photoField.id, kind: 'defect', labels: ['chipping'] });
    const d = await adapter.chipDetail(r.chipId);
    expect(d.photos).toEqual([expect.objectContaining({ photoId: ph.photoId, kind: 'defect', labels: ['chipping'], relPath: ph.saved.relPath })]);
    expect(d.steps.find((s) => s.role === 'check_in')!.values.find((v) => v.field.stableKey === 'ci_photo')?.value).toBe(ph.photoId);
  });
});
