import type { ReactNode } from 'react';
import type { FieldDef, FieldInput, FieldValue, ToolView } from '../data';
import { renderField, type FieldDefLike, type FieldOptions, type FieldValue as UiValue, type ToolLike } from '../ui';

/**
 * The data layer's field definitions → the UI field registry (src/ui/fields.tsx).
 * Pass/fail is stored as 'pass' | 'fail' and shown as OK / NG ('ok' | 'ng' in the UI).
 */
export function toFieldDefLike(def: FieldDef, tools: readonly ToolView[] = []): FieldDefLike {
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
      return { ...base, type: 'tool', tools: toolsFor(def, tools) };
    case 'passfail':
    case 'text':
    case 'photo':
      return { ...base, type: def.type };
  }
}

/** Tools of the field's tool type, with retired ones flagged (the registry hides them unless chosen). */
export function toolsFor(def: FieldDef, tools: readonly ToolView[], phaseKey?: string | null): ToolLike[] {
  return tools
    .filter((t) => t.toolTypeKey === def.toolTypeKey && (!phaseKey || !t.phaseKey || t.phaseKey === phaseKey))
    .map((t) => ({ id: t.toolId as string, label: t.label, retired: t.retiredAt != null }));
}

export function toUiValue(def: FieldDef, v: FieldValue): UiValue {
  if (def.type === 'passfail') return v === 'pass' ? 'ok' : v === 'fail' ? 'ng' : null;
  return v;
}

export function fromUiValue(def: FieldDef, v: UiValue): FieldValue {
  if (def.type === 'passfail') return v === 'ok' ? 'pass' : v === 'ng' ? 'fail' : null;
  return v;
}

/** Entered values for the given fields as adapter inputs. Blanks stay out (not entered); calc is computed. */
export function toInputs(defs: readonly FieldDef[], values: Readonly<Record<string, FieldValue>>): FieldInput[] {
  return defs.filter((d) => d.type !== 'calc' && values[d.id] != null).map((d) => ({ fieldDefId: d.id, value: values[d.id]! }));
}

/** renderField for a data-layer field: takes and reports stored values. */
export function renderDataField(
  def: FieldDef,
  value: FieldValue,
  onChange: (v: FieldValue) => void,
  opts: FieldOptions & { tools?: readonly ToolView[] } = {},
): ReactNode {
  return renderField(toFieldDefLike(def, opts.tools), toUiValue(def, value), (v) => onChange(fromUiValue(def, v)), opts);
}
