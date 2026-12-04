import { describe, expect, it } from 'vitest';
import { adapterInternals, createDataAdapter } from './adapter';
import { nameKey, operatorIdOf } from './identity';
import { MIGRATIONS, SCHEMA_VERSION, migrate, userVersion } from './migrations';
import { createSqlJsTransport } from './sqljs-transport';
import { count, freshAdapter, testNative, values } from './test-helpers';
import type { ChipTypeId, DataAdapter } from './types';

async function lpdn2(a: DataAdapter) {
  const id = await a.createChipTypeFromTemplate('lpdn2');
  return { id, setup: await a.getSetup(id) };
}

async function checkInOne(a: DataAdapter, chipTypeId: ChipTypeId, code: string) {
  const setup = await a.getSetup(chipTypeId);
  return a.checkIn({ chipTypeId, chipCode: code, result: 'accept', values: values(setup, { above_square: 150 }) });
}

describe('operator identity', () => {
  it('keys a name by NFC, trim, one space between words, lower case', () => {
    expect(nameKey('  Ana \t  Lu ')).toBe('ana lu');
    expect(nameKey('José')).toBe('josé');
  });

  // Pinned with Python: uuid.uuid5(UUID('3f0c7d5e9a1b4c2d8e6f1a2b3c4d5e6f'), 'operator\x1f' + name_key).
  it('is UUIDv5 of operator␟nameKey(name) in the sync namespace', () => {
    expect(operatorIdOf('Mei')).toBe('2708bbba-e36b-5ac4-ae8e-9e7dc07e940a');
    expect(operatorIdOf('  MEI  ')).toBe('2708bbba-e36b-5ac4-ae8e-9e7dc07e940a');
    expect(operatorIdOf('Mina')).toBe('6b79479b-ffe0-541b-925c-7e8e2be1a8be');
    expect(operatorIdOf('Ana  Lu')).toBe('f34905b6-21ff-5164-b5d9-84984b99c30b');
  });
});

describe('operators', () => {
  it('a new device writes nothing at start, then logs as Jin from its first write', async () => {
    const { adapter, transport } = await freshAdapter(undefined, { operator: null });
    expect(await count(transport, 'SELECT COUNT(*) AS n FROM operators')).toBe(0);
    await lpdn2(adapter);
    const jin = operatorIdOf('Jin');
    expect(await transport.query('SELECT id, name FROM operators')).toEqual([{ id: jin, name: 'Jin' }]);
    expect(await count(transport, 'SELECT COUNT(*) AS n FROM chip_types WHERE operator_id IS NOT ?', [jin])).toBe(0);
  });

  it('a device that picked an operator before keeps it across restarts, and makes no second one', async () => {
    const t = await createSqlJsTransport();
    const native = testNative();
    const first = await createDataAdapter({ transport: t, native, deviceId: 'd1' });
    const i = adapterInternals(first);
    await i.setOperator(await i.addOperator('Sofia'));
    const sofia = operatorIdOf('Sofia');
    const again = await createDataAdapter({ transport: t, native, deviceId: 'd1' });
    await lpdn2(again);
    expect(await t.query('SELECT name FROM operators')).toEqual([{ name: 'Sofia' }]);
    expect(await count(t, 'SELECT COUNT(*) AS n FROM chip_types WHERE operator_id IS NOT ?', [sofia])).toBe(0);
  });

  it('adds a name once: the same name typed again is the same operator', async () => {
    const { adapter, transport } = await freshAdapter(undefined, { operator: null });
    const i = adapterInternals(adapter);
    const a = await i.addOperator('Arjun');
    expect(await i.addOperator('  arjun ')).toBe(a);
    await expect(i.addOperator('   ')).rejects.toMatchObject({ code: 'invalid_input' });
    expect(await transport.query('SELECT name FROM operators')).toEqual([{ name: 'Arjun' }]);
  });

  it('stamps every row a command writes with the picked operator, next to device_id', async () => {
    const { adapter, transport } = await freshAdapter(undefined, { operator: 'Mina' });
    const mina = operatorIdOf('Mina');
    const { id } = await lpdn2(adapter);
    await checkInOne(adapter, id, 'A-1');
    for (const table of ['chip_types', 'setup_versions', 'field_defs', 'records', 'chips', 'chip_events', 'field_values']) {
      expect(await count(transport, `SELECT COUNT(*) AS n FROM ${table} WHERE operator_id IS NOT ? OR operator_id IS NULL`, [mina])).toBe(0);
    }
  });

  it('shows who logged each event, pass and fix in chip detail and the export', async () => {
    const { adapter } = await freshAdapter(undefined, { operator: 'Mina' });
    const { id } = await lpdn2(adapter);
    const r = await checkInOne(adapter, id, 'A-1');
    const i = adapterInternals(adapter);
    await i.setOperator(await i.addOperator('Arjun'));
    const step = (await adapter.chipDetail(r.chipId)).steps[0]!;
    const start = step.values.find((v) => v.value === 150)!;
    await adapter.correctValues([{ recordId: r.stepRecordId, fieldDefId: start.field.id, value: 151 }]);
    const detail = await adapter.chipDetail(r.chipId);
    expect(detail.timeline.find((x) => x.kind === 'checked_in')?.by).toBe('Mina');
    expect(detail.timeline.find((x) => x.kind === 'corrected')?.by).toBe('Arjun');
    const sheets = await adapter.buildExportSheets();
    const events = sheets.find((s) => s.name === 'Events')!;
    const by = events.rows[0]!.indexOf('Logged by');
    expect(by).toBeGreaterThan(-1);
    expect(events.rows.find((row) => row[3] === 'accept')?.[by]).toBe('Mina');
    const edits = sheets.find((s) => s.name === 'Edits')!;
    expect(edits.rows[1]?.[edits.rows[0]!.indexOf('Logged by')]).toBe('Arjun');
  });

  it('never guesses a name for rows logged before operators existed', async () => {
    const { adapter, transport } = await freshAdapter(undefined, { operator: 'Mina' });
    const { id } = await lpdn2(adapter);
    const r = await checkInOne(adapter, id, 'A-1');
    await transport.tx([{ sql: 'UPDATE chip_events SET operator_id = NULL' }]);
    const detail = await adapter.chipDetail(r.chipId);
    expect(detail.timeline.find((x) => x.kind === 'checked_in')?.by).toBeNull();
    const events = (await adapter.buildExportSheets()).find((s) => s.name === 'Events')!;
    expect(events.rows.find((row) => row[3] === 'accept')?.[events.rows[0]!.indexOf('Logged by')]).toBeNull();
  });
});

describe('migration 002 operators', () => {
  it('gives every table that has device_id an operator_id that references operators', async () => {
    const t = await createSqlJsTransport();
    await migrate(t, testNative());
    const tables = (await t.query("SELECT name FROM sqlite_master WHERE type = 'table'")).map((r) => String(r['name']));
    const withDevice: string[] = [];
    for (const name of tables) {
      const cols = (await t.query(`PRAGMA table_info(${name})`)).map((c) => String(c['name']));
      if (!cols.includes('device_id')) continue;
      withDevice.push(name);
      expect(cols, name).toContain('operator_id');
      const fks = await t.query(`PRAGMA foreign_key_list(${name})`);
      expect(fks.some((f) => f['from'] === 'operator_id' && f['table'] === 'operators' && f['to'] === 'id'), name).toBe(true);
    }
    expect(withDevice.length).toBeGreaterThanOrEqual(25); // the 24 v1 tables and operators itself
  });

  it('upgrades a v1 database with data: snapshot first, logged rows intact, no operator guessed, rerun does nothing', async () => {
    const t = await createSqlJsTransport();
    const native = testNative();
    await migrate(t, native, MIGRATIONS.filter((m) => m.version === 1));
    const stamp = "'2026-11-20T08:00:00Z', '2026-11-20T08:00:00Z', 'phone'";
    await t.tx([
      { sql: "INSERT INTO app_meta (key, value) VALUES ('device_id', 'phone')" },
      { sql: `INSERT INTO chip_types (id, name, template_key, created_at, updated_at, device_id) VALUES ('ct', 'LPDN2', 'lpdn2', ${stamp})` },
      { sql: `INSERT INTO setup_versions (id, chip_type_id, version, created_at, updated_at, device_id) VALUES ('sv', 'ct', 1, ${stamp})` },
    ]);
    const before = await t.query('SELECT * FROM chip_types');

    const r = await migrate(t, native, MIGRATIONS.filter((m) => m.version <= 2));
    expect(r).toMatchObject({ from: 1, to: 2 });
    expect(native.snapshots).toEqual(['pre-migration']);
    const after = await t.query('SELECT * FROM chip_types');
    expect(after).toEqual(before.map((row) => ({ ...row, operator_id: null })));
    expect(await t.query("SELECT value FROM app_meta WHERE key = 'operator_id'")).toEqual([]);

    expect(await migrate(t, native)).toMatchObject({ from: 2, to: SCHEMA_VERSION });
    expect(await userVersion(t)).toBe(SCHEMA_VERSION);
    expect(await migrate(t, native)).toEqual({ from: SCHEMA_VERSION, to: SCHEMA_VERSION, snapshot: null });
    expect(native.snapshots).toEqual(['pre-migration', 'pre-migration']);

    await createDataAdapter({ transport: t, native, deviceId: 'phone' });
    expect(await count(t, 'SELECT COUNT(*) AS n FROM operators')).toBe(0);
  });
});
