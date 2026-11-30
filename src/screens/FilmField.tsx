import { useState } from 'react';
import { useApp } from '../app/AppContext';
import type { FieldDef, PhaseKey, ToolView } from '../data';
import { Button, Field, IconButton, Select, useToast } from '../ui';
import { useCameraScan } from './lookupParts';

export interface FilmFieldProps {
  /** The tool field (e.g. "Film used"). Its tool type comes from the setup. */
  field: FieldDef;
  /** The film phase being logged; a film added here belongs to it. */
  phase: { key: PhaseKey; label: string } | null;
  tools: readonly ToolView[];
  /** Tool type name from the setup, e.g. "Film". */
  typeName: string;
  value: string | null;
  onChange: (toolId: string) => void;
  /** A tool was added: reload the tool list. */
  onAdded: () => void;
  /** Show "· n uses" after each label. */
  showUses?: boolean;
  /** One row (laptop): "+" beside the scan button instead of a full-width add button below. */
  compact?: boolean;
}

/**
 * Pick the film used, or add one where it is used (Tools & films comes later): "+ Add film" asks for
 * the label and adds it to the current phase; scanning a label that is not in the app offers the same.
 */
export function FilmField({ field, phase, tools, typeName, value, onChange, onAdded, showUses, compact }: FilmFieldProps) {
  const { adapter } = useApp();
  const toast = useToast();
  const kind = typeName.toLowerCase();
  const [adding, setAdding] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const ofType = tools.filter((t) => t.toolTypeKey === field.toolTypeKey);
  const options = ofType
    .filter((t) => t.toolId === value || (!t.retiredAt && (t.phaseKey == null || t.phaseKey === phase?.key)))
    .map((t) => ({ value: t.toolId as string, label: showUses ? `${t.label} · ${t.uses} ${t.uses === 1 ? 'use' : 'uses'}` : t.label }));

  const startAdd = (label: string, why: string | null) => {
    setAdding(label);
    setNote(why);
  };

  const scan = useCameraScan((code) => {
    const t = ofType.find((x) => x.label.toLowerCase() === code.toLowerCase());
    if (t) {
      onChange(t.toolId);
      setAdding(null);
    } else startAdd(code, `${code} is not in the app yet. Add it${phase ? ` as a ${phase.label} ${kind}` : ''}?`);
  });

  const add = async () => {
    const label = adding?.trim();
    if (!label) return toast(`Type the label on the ${kind}.`);
    if (!phase) return toast('Pick the film phase first.');
    if (!field.toolTypeKey) return toast(`${field.label} has no tool type in the setup.`);
    const same = ofType.find((x) => x.label.toLowerCase() === label.toLowerCase());
    try {
      const id = same?.toolId ?? (await adapter.addTool({ toolTypeKey: field.toolTypeKey, label, phaseKey: phase.key }));
      onChange(id);
      setAdding(null);
      setNote(null);
      toast(same ? `${same.label} is already in the app; picked it.` : `${label} added as a ${phase.label} ${kind}.`);
      onAdded();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Field label={field.label}>
      {(id) => (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
          <div className="withbtn">
            {options.length ? (
              <Select id={id} options={options} value={value} onChange={onChange} placeholder="—" />
            ) : (
              <input id={id} className="in" readOnly value={phase ? `No ${phase.label} ${kind} yet` : '—'} />
            )}
            <IconButton icon="scan" label={`Scan ${kind} label`} large onClick={() => void scan()} />
            {compact && adding == null && <IconButton icon="plus" label={`Add a ${kind}`} large onClick={() => startAdd('', null)} />}
          </div>
          {adding == null ? (
            compact ? null : (
            <Button variant="ghost" onClick={() => startAdd('', null)}>
              + ADD {typeName.toUpperCase()}
            </Button>
            )
          ) : (
            <>
              {note && <p className="cap">{note}</p>}
              <div className="withbtn pop">
                <input
                  className="in"
                  aria-label={`New ${kind} label`}
                  placeholder={`Label on the ${kind}`}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  autoFocus
                  value={adding}
                  onChange={(e) => setAdding(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void add();
                    }
                  }}
                />
                <Button variant="secondary" onClick={() => void add()}>
                  ADD
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </Field>
  );
}
