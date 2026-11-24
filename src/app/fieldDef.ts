import type { FieldDef, FieldValue } from '../data';
import type { FieldDefLike, ToolLike } from '../ui';

/**
 * Maps the data layer's field definitions onto the UI field registry (renderField).
 * Values differ in one place only: pass/fail is stored as 'pass' | 'fail' and shown as OK / NG.
 */
export function toFieldDefLike(def: FieldDef, tools: readonly ToolLike[] = []): FieldDefLike {
  const base = { id: def.id as string, label: def.label };
  // "RPM (rpm)" reads twice: drop a unit that only repeats the label.
  const unit = def.unit && def.unit.toLowerCase() !== def.label.toLowerCase() ? def.unit : undefined;
  switch (def.type) {
    case 'number':
      return { ...base, type: 'number', unit, min: def.min ?? undefined, max: def.max ?? undefined };
    case 'calc':
      return { ...base, type: 'calc', unit };
    case 'choice':
      return { ...base, type: 'choice', choices: def.options.filter((o) => !o.hidden).map((o) => ({ value: o.key, label: o.label })) };
    case 'tool':
      return { ...base, type: 'tool', tools };
    case 'text':
    case 'passfail':
    case 'photo':
      return { ...base, type: def.type };
  }
}

const UI_PF: Record<string, string> = { pass: 'ok', fail: 'ng' };
const DATA_PF: Record<string, string> = { ok: 'pass', ng: 'fail' };

export const toUiValue = (def: FieldDef, v: FieldValue): FieldValue => (def.type === 'passfail' && typeof v === 'string' ? (UI_PF[v] ?? v) : v);
export const fromUiValue = (def: FieldDef, v: FieldValue): FieldValue => (def.type === 'passfail' && typeof v === 'string' ? (DATA_PF[v] ?? v) : v);
