import { Fragment, type ReactNode } from 'react';
import { ChipGroup, Field, NumberInput, PassFail, Segmented, Select, TextInput, type PassFailValue } from './controls';
import { formatNum } from './format';
import { Photo } from './misc';
import { MuText } from './Mu';

/**
 * The UI's view of a user-defined field (CLAUDE.md rule 1: no chip field is hardcoded).
 * The data layer's field definitions get mapped to this shape at the integration step.
 */
interface FieldBase {
  id: string;
  label: string;
}
export interface ChoiceLike {
  value: string;
  label: string;
}
export interface ToolLike {
  id: string;
  label: string;
  retired?: boolean;
}
export type FieldDefLike =
  | (FieldBase & { type: 'number'; unit?: string; min?: number; max?: number })
  | (FieldBase & { type: 'choice'; choices: readonly ChoiceLike[] })
  | (FieldBase & { type: 'text' })
  | (FieldBase & { type: 'passfail' })
  | (FieldBase & { type: 'photo' })
  | (FieldBase & { type: 'tool'; tools: readonly ToolLike[] })
  | (FieldBase & { type: 'calc'; unit?: string; decimals?: number });
export type FieldType = FieldDefLike['type'];

/** number/calc → number; choice/text/tool → string (choice value, tool id); passfail → 'ok'|'ng'; photo → a photo ref. null = not entered. */
export type FieldValue = number | string | null;

export interface FieldOptions {
  /** Photo fields call this to open the camera. */
  onCapture?: (def: FieldDefLike) => void;
  /** 'row': pass/fail as a check row, label left and OK / NG right (inspection checklists). */
  layout?: 'row';
  /** Laptop: a choice is always a select, so a row of batch inputs keeps one height. */
  selects?: boolean;
}

type Renderer<T extends FieldType> = (def: Extract<FieldDefLike, { type: T }>, value: FieldValue, onChange: (v: FieldValue) => void, opts: FieldOptions) => ReactNode;

const num = (v: FieldValue) => (typeof v === 'number' ? v : null);
const str = (v: FieldValue) => (typeof v === 'string' ? v : null);
/** Up to 5 options fit one segmented row (gloves); more go in a select. */
const SEGMENT_MAX = 5;

const RENDERERS: { [T in FieldType]: Renderer<T> } = {
  number: (def, value, onChange) => (
    <Field label={def.label} unit={def.unit}>
      {(id) => <NumberInput id={id} value={num(value)} onChange={onChange} min={def.min} max={def.max} />}
    </Field>
  ),
  text: (def, value, onChange) => (
    <Field label={def.label}>
      {(id) => <TextInput id={id} value={str(value) ?? ''} onChange={(v) => onChange(v === '' ? null : v)} />}
    </Field>
  ),
  choice: (def, value, onChange, opts) => (
    <Field label={def.label}>
      {(id) =>
        def.choices.length <= SEGMENT_MAX && !opts.selects ? (
          <Segmented label={def.label} options={def.choices} value={str(value)} onChange={onChange} />
        ) : (
          <Select id={id} options={def.choices} value={str(value)} onChange={onChange} />
        )
      }
    </Field>
  ),
  tool: (def, value, onChange) => {
    const options = def.tools.filter((t) => !t.retired || t.id === value).map((t) => ({ value: t.id, label: t.label }));
    return (
      <Field label={def.label}>
        {(id) =>
          options.length <= SEGMENT_MAX ? (
            <ChipGroup label={def.label} options={options} value={str(value)} onChange={onChange} />
          ) : (
            <Select id={id} options={options} value={str(value)} onChange={onChange} />
          )
        }
      </Field>
    );
  },
  passfail: (def, value, onChange, opts) => {
    const pf = <PassFail label={def.label} value={value === 'ok' || value === 'ng' ? (value as PassFailValue) : null} onChange={onChange} />;
    return opts.layout === 'row' ? (
      <div className="checkrow">
        <span className="t">
          <MuText>{def.label}</MuText>
        </span>
        {pf}
      </div>
    ) : (
      <Field label={def.label}>{() => pf}</Field>
    );
  },
  photo: (def, value, _onChange, opts) => (
    <Field label={def.label}>
      {() => <Photo label={value ? '1 PHOTO · + ANOTHER' : '+ PHOTO'} onClick={() => opts.onCapture?.(def)} />}
    </Field>
  ),
  calc: (def, value) => (
    <Field label={def.label} unit={def.unit}>
      {(id) => <TextInput id={id} value={formatNum(num(value), def.decimals ?? 1)} readOnly />}
    </Field>
  ),
};

/** Renders one user-defined field with the control its type calls for. */
export function renderField(def: FieldDefLike, value: FieldValue, onChange: (v: FieldValue) => void, opts: FieldOptions = {}): ReactNode {
  const render = RENDERERS[def.type] as Renderer<FieldType>;
  return <Fragment key={def.id}>{render(def as never, value, onChange, opts)}</Fragment>;
}
