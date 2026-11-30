import { fail } from './errors';
import type { Ctx } from './ctx';
import { insert } from './sql';
import type { Row, Statement } from './transport';
import type { FieldDef, FieldInput, FieldValue, FieldValueView, RecordId } from './types';

export interface StoredValue {
  value_num: number | null;
  value_text: string | null;
  value_ref: string | null;
}

/** Parses a UI value into the typed column for its field. Throws on a value of the wrong kind. */
export function encodeValue(def: FieldDef, v: FieldValue): StoredValue {
  const empty: StoredValue = { value_num: null, value_text: null, value_ref: null };
  if (v === null || v === '') return empty;
  switch (def.type) {
    case 'number':
    case 'calc':
      if (typeof v !== 'number' || !Number.isFinite(v)) fail('invalid_input', `${def.label} needs a number`);
      return { ...empty, value_num: v };
    case 'passfail':
      if (v !== 'pass' && v !== 'fail') fail('invalid_input', `${def.label} is pass or fail`);
      return { ...empty, value_text: v };
    case 'choice': {
      if (typeof v !== 'string') fail('invalid_input', `${def.label} needs a choice`);
      const keys = def.multi ? parseMulti(v) : [v];
      for (const k of keys) if (!def.options.some((o) => o.key === k)) fail('invalid_input', `${def.label}: unknown choice "${k}"`);
      return { ...empty, value_text: v };
    }
    case 'text':
      if (typeof v !== 'string') fail('invalid_input', `${def.label} needs text`);
      return { ...empty, value_text: v };
    case 'tool':
    case 'photo':
      if (typeof v !== 'string') fail('invalid_input', `${def.label} needs a reference`);
      return { ...empty, value_ref: v };
  }
}

function parseMulti(v: string): string[] {
  try {
    const a: unknown = JSON.parse(v);
    if (Array.isArray(a) && a.every((x) => typeof x === 'string')) return a;
  } catch {
    // fall through
  }
  return fail('invalid_input', 'multi choice values are a JSON array of keys');
}

export function decodeValue(def: Pick<FieldDef, 'type'>, row: Row): FieldValue {
  switch (def.type) {
    case 'number':
    case 'calc':
      return typeof row['value_num'] === 'number' ? row['value_num'] : null;
    case 'tool':
    case 'photo':
      return row['value_ref'] == null ? null : String(row['value_ref']);
    default:
      return row['value_text'] == null ? null : String(row['value_text']);
  }
}

export function decodePlanned(def: Pick<FieldDef, 'type'>, row: Row): FieldValue {
  if (def.type === 'number' || def.type === 'calc') return typeof row['planned_num'] === 'number' ? row['planned_num'] : null;
  return row['planned_text'] == null ? null : String(row['planned_text']);
}

/** One decimal for numbers, unit appended; "—" when not entered. */
export function formatNumber(n: number | null, unit?: string | null): string {
  if (n == null) return '—';
  const s = n.toFixed(1);
  return unit ? `${s} ${unit}` : s;
}

export function displayValue(def: FieldDef, v: FieldValue, toolLabel?: (id: string) => string | undefined): string {
  if (v === null) return '—';
  switch (def.type) {
    case 'number':
    case 'calc':
      return typeof v === 'number' ? (def.binding === 'duration' ? formatDuration(v) : formatNumber(v, def.unit)) : String(v);
    case 'passfail':
      return v === 'pass' ? 'OK' : 'NG';
    case 'choice': {
      const keys = def.multi ? parseMulti(String(v)) : [String(v)];
      return keys.map((k) => def.options.find((o) => o.key === k)?.label ?? k).join(', ');
    }
    case 'tool':
      return toolLabel?.(String(v)) ?? String(v);
    default:
      return String(v);
  }
}

/** Seconds → m:ss. */
export function formatDuration(secs: number): string {
  const s = Math.round(secs);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Statements that store values on a new record. Null inputs write nothing (absent = not entered).
 * `presets` (recipe values by field id) are kept as planned values when the logged value differs.
 */
export function planNewValues(
  ctx: Ctx,
  recordId: RecordId,
  defs: Map<string, FieldDef>,
  inputs: FieldInput[],
  presets: Map<string, FieldValue> = new Map(),
): Statement[] {
  const seen = new Set<string>();
  const out: Statement[] = [];
  for (const input of inputs) {
    const def = defs.get(input.fieldDefId);
    if (!def) fail('invalid_input', `field ${input.fieldDefId} is not part of this step`);
    if (def.type === 'calc') continue;
    if (seen.has(def.id)) fail('invalid_input', `${def.label} given twice`);
    seen.add(def.id);
    const stored = encodeValue(def, input.value);
    if (stored.value_num === null && stored.value_text === null && stored.value_ref === null) continue;
    const preset = presets.get(def.id) ?? null;
    const differs = preset !== null && preset !== input.value;
    out.push(
      insert('field_values', {
        record_id: recordId,
        field_def_id: def.id,
        ...stored,
        first_num: stored.value_num,
        first_text: stored.value_text,
        first_ref: stored.value_ref,
        planned_num: differs && typeof preset === 'number' ? preset : null,
        planned_text: differs && typeof preset === 'string' ? preset : null,
        deviation_reason: differs ? (input.deviationReason ?? null) : null,
        updated_at: ctx.now,
        device_id: ctx.deviceId,
        operator_id: ctx.operatorId,
      }),
    );
  }
  return out;
}

export function valueView(recordId: RecordId, def: FieldDef, row: Row | undefined, toolLabel?: (id: string) => string | undefined): FieldValueView {
  const value = row ? decodeValue(def, row) : null;
  return {
    recordId,
    field: def,
    value,
    display: displayValue(def, value, toolLabel),
    planned: row ? decodePlanned(def, row) : null,
    deviationReason: row?.['deviation_reason'] == null ? null : String(row['deviation_reason']),
  };
}
