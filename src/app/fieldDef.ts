import type { ReactNode } from 'react';
import type { FieldDef, FieldValue } from '../data';
import { renderField, type FieldDefLike, type FieldOptions, type ToolLike } from '../ui';

/**
 * Bridges the data layer's field definitions to the UI field registry.
 * The only difference in values: pass/fail is stored as 'pass' | 'fail' and shown as OK / NG.
 */
export function toFieldDefLike(def: FieldDef, tools: readonly ToolLike[] = []): FieldDefLike {
  const base = { id: def.id, label: def.label };
  switch (def.type) {
    case 'number':
      return { ...base, type: 'number', unit: def.unit ?? undefined, min: def.min ?? undefined, max: def.max ?? undefined };
    case 'calc':
      return { ...base, type: 'calc', unit: def.unit ?? undefined };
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

export function toUiValue(def: FieldDef, v: FieldValue): FieldValue {
  if (def.type !== 'passfail') return v;
  return v === 'pass' ? 'ok' : v === 'fail' ? 'ng' : null;
}

export function toDataValue(def: FieldDef, v: FieldValue): FieldValue {
  if (def.type !== 'passfail') return v;
  return v === 'ok' ? 'pass' : v === 'ng' ? 'fail' : null;
}

/** renderField for a data-layer field: takes and reports stored values. */
export function renderDataField(def: FieldDef, value: FieldValue, onChange: (v: FieldValue) => void, opts: FieldOptions & { tools?: readonly ToolLike[] } = {}): ReactNode {
  return renderField(toFieldDefLike(def, opts.tools), toUiValue(def, value), (v) => onChange(toDataValue(def, v)), opts);
}
