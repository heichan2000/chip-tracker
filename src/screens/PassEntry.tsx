import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useApp } from '../app/AppContext';
import { fromUiValue, toFieldDefLike, toUiValue } from '../app/fieldDef';
import { useNav } from '../app/nav';
import type { ScreenProps } from '../app/screens';
import { useView } from '../app/useView';
import { formatDuration, type FieldDef, type FieldDefId, type FieldInput, type FieldValue, type FixtureRunView, type LogPassResult, type PassEntryView, type PhaseKey, type RunId, type ToolView } from '../data';
import { Body, Button, Chip, Field, Hint, IconButton, KV, Keypad, MuText, Panel, Readout, SaveButton, Screen, Select, formatUm, keypadInput, parseNum, renderField, useToast, type KeypadKey } from '../ui';
import { useReloadAfterSheet } from './RemoveChip';
import { isNear, parseDuration, shortCode, switchHint } from './runText';
import './run.css';

interface Loaded {
  view: PassEntryView;
  run: FixtureRunView;
  tools: ToolView[];
}

/** Log one pass: batch inputs shared by all slots, then one reading per running slot. design: PassEntry.dc.html · screenshots/07, 05d */
export function PassEntry({ params }: ScreenProps<'PassEntry'>) {
  const runId = params.runId as RunId;
  const v = useView(async (a): Promise<Loaded> => {
    const [view, run, tools] = await Promise.all([a.passEntryView(runId), a.fixtureRunView(runId), a.toolsView()]);
    return { view, run, tools: tools.tools };
  }, [runId]);
  useReloadAfterSheet(v.reload);
  return v.data ? (
    <Entry {...v.data} />
  ) : (
    <Screen title="New pass" back>
      <Body>{v.status === 'error' && <Hint>{v.error.message}</Hint>}</Body>
    </Screen>
  );
}

type Values = Record<string, FieldValue>;

function seedFor(view: PassEntryView, key: PhaseKey | null): Values {
  if (!key) return {};
  const out: Values = {};
  for (const i of view.presets[key] ?? []) out[i.fieldDefId] = i.value;
  if (view.filmField) out[view.filmField.id] = view.filmByPhase[key]?.toolId ?? null;
  return out;
}

function Entry({ view, run, tools }: Loaded) {
  const nav = useNav();
  const toast = useToast();
  const { adapter, native } = useApp();
  const firstPhase = view.phaseKey ?? view.phases.find((p) => p.used)?.key ?? null;

  // Step 1: batch inputs
  const [step, setStep] = useState<1 | 2>(1);
  const [phaseKey, setPhaseKey] = useState<PhaseKey | null>(firstPhase);
  const [batch, setBatch] = useState<Values>(() => seedFor(view, firstPhase));
  const [durText, setDurText] = useState(() => {
    const d = view.durationField && seedFor(view, firstPhase)[view.durationField.id];
    return typeof d === 'number' ? formatDuration(d) : '';
  });
  const [copied, setCopied] = useState(false);
  const [timerFrom, setTimerFrom] = useState<number | null>(null);

  // Step 2: one reading per running slot. `vals` holds confirmed keypad text by slot.
  const [vals, setVals] = useState<Record<number, string>>({});
  const [slotExtra, setSlotExtra] = useState<Record<number, Values>>({});
  const [picked, setCur] = useState<number | null>(view.slots[0]?.slot ?? null);
  const [entry, setEntry] = useState('');
  const result = useRef<LogPassResult | null>(null);

  const phase = view.phases.find((p) => p.key === phaseKey) ?? null;
  const switchTo = phase ? (view.phases.find((p) => p.position > phase.position && p.used) ?? null) : null;
  const slots = view.slots;
  const readingField = view.readingField;
  const unit = readingField?.unit ?? '';
  const extraFields = view.slotFields.filter((f) => f.id !== readingField?.id && f.type !== 'calc');

  // A chip removed from the sheet drops out of the list; forget its reading.
  useEffect(() => {
    const live = new Set(slots.map((s) => s.slot));
    setVals((v) => Object.fromEntries(Object.entries(v).filter(([k]) => live.has(Number(k)))));
  }, [slots]);

  // Timer fills the duration field.
  useEffect(() => {
    if (timerFrom == null) return;
    const tick = () => setDurText(formatDuration(Math.floor((Date.now() - timerFrom) / 1000)));
    tick();
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [timerFrom]);

  /** Sets batch values; the time field shows its seconds as m:ss. */
  const apply = (next: Values) => {
    setBatch(next);
    const id = view.durationField?.id;
    if (id && id in next) {
      setTimerFrom(null);
      const d = next[id];
      setDurText(typeof d === 'number' ? formatDuration(d) : '');
    }
  };

  const pickPhase = (key: PhaseKey) => {
    setPhaseKey(key);
    apply({ ...batch, ...seedFor(view, key) });
    setCopied(false);
  };

  // Copies the previous pass as it was, blanks included.
  const sameAsLast = () => {
    const last = view.lastPass;
    if (!last) return toast('No previous pass to copy.');
    setPhaseKey(last.phaseKey);
    const next: Values = Object.fromEntries(view.batchFields.map((f) => [f.id, null]));
    for (const i of last.values) next[i.fieldDefId] = i.value;
    apply(next);
    setCopied(true);
    toast(`Copied the batch inputs of pass ${last.passNo}.`);
  };

  const scanFilm = async () => {
    const film = view.filmField;
    if (!film) return;
    if (!native.cameraScanAvailable) return toast('Not available yet: camera scan on this device. Pick the film from the list.');
    const code = (await native.scanBarcode())?.trim();
    if (!code) return;
    const t = tools.find((x) => x.toolTypeKey === film.toolTypeKey && x.label.toLowerCase() === code.toLowerCase());
    if (!t) return toast(`No film "${code}" in Tools & films.`);
    setBatch((b) => ({ ...b, [film.id]: t.toolId }));
  };

  const durSecs = parseDuration(durText);
  const durBad = durText.trim() !== '' && durSecs == null;
  const toStep2 = () => {
    if (!phase) return toast('Pick the film phase first.');
    if (durBad) return toast('Time: type m:ss, e.g. 3:00.');
    setTimerFrom(null);
    setStep(2);
  };

  // ----- readings: the picked slot, else the first one still without a reading
  const curSlot = slots.find((s) => s.slot === picked) ?? (picked == null ? null : (slots.find((s) => vals[s.slot] === undefined) ?? null));
  const cur = curSlot?.slot ?? null;
  const confirm = useCallback(() => {
    if (cur == null) return;
    if (parseNum(entry) == null) return toast('Type the microscope reading first.');
    const next = { ...vals, [cur]: entry };
    setVals(next);
    const i = slots.findIndex((s) => s.slot === cur);
    const after = [...slots.slice(i + 1), ...slots.slice(0, i)].find((s) => next[s.slot] === undefined);
    setCur(after?.slot ?? null);
    setEntry('');
  }, [cur, entry, vals, slots, toast]);

  const press = useCallback((k: KeypadKey) => setEntry((e) => keypadInput(e, k, { decimals: 1 })), []);

  // Hardware keys (a USB keypad, or a laptop in dev): digits, point, backspace, Enter.
  useEffect(() => {
    if (step !== 2 || cur == null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
      if (/^[0-9]$/.test(e.key)) press(e.key as KeypadKey);
      else if (e.key === '.' || e.key === ',') press('.');
      else if (e.key === 'Backspace') press('del');
      else if (e.key === 'Enter') confirm();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step, cur, press, confirm]);

  const pickDot = (slot: number) => {
    setCur(slot);
    setEntry(vals[slot] ?? '');
  };

  const allDone = cur == null && slots.length > 0 && slots.every((s) => vals[s.slot] !== undefined);
  const remaining = slots.filter((s) => s.slot !== cur && vals[s.slot] === undefined).length;
  const num = parseNum(entry);
  const removed = curSlot?.last != null && num != null ? curSlot.last - num : null;
  const note =
    num == null
      ? 'Type the microscope reading'
      : curSlot?.last == null
        ? 'No earlier reading on this slot'
        : `Removed this pass: ${formatUm(removed)} ${unit}${removed! < 0 ? ' · higher than the last reading' : ''}${isNear(phase, num) ? ' · near switch' : ''}`;
  const nearNow = slots.filter((s) => isNear(phase, parseNum(vals[s.slot] ?? ''))).map((s) => s.slot);

  const save = async () => {
    if (!phaseKey || !readingField) throw new Error('This setup has no reading field. Add one in Setup.');
    const fields = new Map<string, FieldDef>(view.batchFields.map((f) => [f.id, f]));
    const b: FieldInput[] = [];
    for (const [id, value] of Object.entries(batch)) if (fields.has(id) && id !== view.durationField?.id && value != null && value !== '') b.push({ fieldDefId: id as FieldDefId, value });
    if (view.durationField && durSecs != null) b.push({ fieldDefId: view.durationField.id, value: durSecs });
    result.current = await adapter.logPass({
      runId: view.runId,
      phaseKey,
      batch: b,
      readings: slots.map((s) => ({
        slot: s.slot,
        values: [
          { fieldDefId: readingField.id, value: parseNum(vals[s.slot] ?? '') },
          ...Object.entries(slotExtra[s.slot] ?? {})
            .filter(([, x]) => x != null && x !== '')
            .map(([id, value]) => ({ fieldDefId: id as FieldDefId, value })),
        ],
      })),
    });
  };

  const done = () => {
    const r = result.current!;
    toast(`Pass ${r.passNo} logged for ${r.readings} ${r.readings === 1 ? 'chip' : 'chips'}.${r.nearSlots.length ? ` Slot ${r.nearSlots.join(', ')} near a film switch.` : ''}`);
    nav.back();
  };

  const phaseCols = { gridTemplateColumns: `repeat(${Math.max(1, view.phases.length)}, minmax(0, 1fr))` } as CSSProperties;
  const filmOptions = (() => {
    const f = view.filmField;
    if (!f) return [];
    const sel = batch[f.id];
    return tools
      .filter((t) => t.toolTypeKey === f.toolTypeKey && ((!t.retiredAt && (t.phaseKey == null || t.phaseKey === phaseKey)) || t.toolId === sel))
      .map((t) => ({ value: t.toolId as string, label: `${t.label} · ${t.uses} uses` }));
  })();
  const compact = view.batchFields.filter((f) => f.id !== view.filmField?.id && (f.id === view.durationField?.id || f.type === 'number'));
  const rest = view.batchFields.filter((f) => f.id !== view.filmField?.id && !compact.includes(f));
  const fieldControl = (f: FieldDef, value: FieldValue, onChange: (v: FieldValue) => void) =>
    renderField(toFieldDefLike(f), toUiValue(f, value), (x) => onChange(fromUiValue(f, x)));

  return (
    <Screen title={`Pass ${view.passNo}`} sub={`${view.fixtureLabel} · ${view.chipType.name} · ${slots.length} ${slots.length === 1 ? 'chip' : 'chips'} running`} back>
      <div className="steps">
        <Chip on={step === 1} onClick={() => setStep(1)}>
          1 · BATCH INPUTS
        </Chip>
        <Chip on={step === 2} onClick={toStep2}>
          2 · READINGS
        </Chip>
      </div>

      {step === 1 ? (
        <Body>
          <Panel title="Shared by all slots">
            <div className="stack">
              <div>
                <span className="lb">Film phase</span>
                <div className="grid4 phases" style={phaseCols} role="group" aria-label="Film phase">
                  {view.phases.map((p) => (
                    <Chip key={p.key} on={p.key === phaseKey} off={!p.used && p.key !== phaseKey} onClick={() => pickPhase(p.key)} label={`Film phase ${p.label}`}>
                      <MuText>{p.label}</MuText>
                    </Chip>
                  ))}
                </div>
              </div>
              {view.filmField && (
                <Field label={view.filmField.label}>
                  {(id) => (
                    <div className="withbtn">
                      {filmOptions.length ? (
                        <Select id={id} options={filmOptions} value={(batch[view.filmField!.id] as string | null) ?? null} onChange={(x) => setBatch((b) => ({ ...b, [view.filmField!.id]: x }))} placeholder="—" />
                      ) : (
                        <input id={id} className="in" readOnly value={phase ? `No ${phase.label} film in service` : '—'} />
                      )}
                      <IconButton icon="scan" label="Scan film label" large onClick={() => void scanFilm()} />
                    </div>
                  )}
                </Field>
              )}
              {compact.length > 0 && (
                <div className="grid2">
                  {compact.map((f) =>
                    f.id === view.durationField?.id ? (
                      <Field key={f.id} label={`${f.label} (m:ss)`}>
                        {(id) => (
                          <input
                            id={id}
                            className="in"
                            inputMode="numeric"
                            placeholder="m:ss"
                            value={durText}
                            aria-invalid={durBad || undefined}
                            onChange={(e) => {
                              setTimerFrom(null);
                              setDurText(e.target.value);
                            }}
                          />
                        )}
                      </Field>
                    ) : (
                      fieldControl(f, batch[f.id] ?? null, (x) => setBatch((b) => ({ ...b, [f.id]: x })))
                    ),
                  )}
                </div>
              )}
              {rest.map((f) => fieldControl(f, batch[f.id] ?? null, (x) => setBatch((b) => ({ ...b, [f.id]: x }))))}
            </div>
          </Panel>
          <div className="grid2">
            <Button variant="ghost" onClick={sameAsLast} disabled={!view.lastPass}>
              {copied ? 'COPIED ✓' : view.lastPass ? `SAME AS PASS ${view.lastPass.passNo}` : 'SAME AS LAST'}
            </Button>
            {view.durationField && (
              <Button variant="secondary" onClick={() => setTimerFrom((t) => (t == null ? Date.now() : null))}>
                {timerFrom != null ? `■ STOP ${durText}` : '▶ TIMER'}
              </Button>
            )}
          </div>
          <Button full onClick={toStep2}>
            NEXT · READINGS →
          </Button>
        </Body>
      ) : (
        <Body>
          {!readingField && <Hint>This setup has no reading field (µm left to square). Add one in Setup before logging passes.</Hint>}
          <div className="dots">
            {slots.map((s) => (
              <button key={s.slot} type="button" className={['slot', s.slot === cur ? 'cur' : '', vals[s.slot] !== undefined ? 'done' : ''].join(' ').trim()} onClick={() => pickDot(s.slot)} aria-label={`Slot ${s.slot}${vals[s.slot] !== undefined ? `, ${vals[s.slot]}` : ''}`}>
                <span className="n">S{s.slot}</span>
                <span className="v">{vals[s.slot] ?? '—'}</span>
              </button>
            ))}
          </div>
          {curSlot && (
            <>
              <Panel className="entry">
                <div className="enh">
                  <b>
                    SLOT {curSlot.slot} · {curSlot.chipCode}
                  </b>
                  <span>
                    last <MuText>{curSlot.last != null ? `${formatUm(curSlot.last)} ${unit}` : '—'}</MuText>
                  </span>
                </div>
                <Readout value={entry}>
                  <MuText>{readingField?.label ?? 'µm left to square'}</MuText>
                </Readout>
                <div className="enote">
                  <MuText>{note}</MuText>
                </div>
                {extraFields.length > 0 && (
                  <div className="stack extra">
                    {extraFields.map((f) => fieldControl(f, slotExtra[curSlot.slot]?.[f.id] ?? null, (x) => setSlotExtra((m) => ({ ...m, [curSlot.slot]: { ...m[curSlot.slot], [f.id]: x } }))))}
                  </div>
                )}
              </Panel>
              <Keypad value={entry} onChange={setEntry} />
              <div className="grid2">
                <Button variant="secondary" onClick={() => nav.openSheet('RemoveChip', { runId: view.runId, slot: curSlot.slot })}>
                  DEFECT / REMOVE
                </Button>
                <Button className="btn-h48" onClick={confirm}>
                  {remaining === 0 ? 'LAST · DONE' : 'NEXT SLOT →'}
                </Button>
              </div>
            </>
          )}
          {allDone && (
            <>
              <Panel className="pop" title={`Pass ${view.passNo} · readings`} right="TAP A SLOT TO FIX">
                {slots.map((s) => {
                  const n = parseNum(vals[s.slot] ?? '');
                  return (
                    <KV
                      key={s.slot}
                      k={`Slot ${s.slot} · ${shortCode(s.chipCode)}`}
                      v={
                        <span className={isNear(phase, n) ? 'am' : 'cy'}>
                          {formatUm(n)} <MuText>{unit}</MuText>
                        </span>
                      }
                    />
                  );
                })}
                <div className="hint-gap">
                  <Hint>
                    <MuText>{switchHint(phase, nearNow, switchTo, run.recipe, true)}</MuText>
                  </Hint>
                </div>
              </Panel>
              <SaveButton onSave={save} onDone={done}>
                SAVE PASS {view.passNo}
              </SaveButton>
            </>
          )}
        </Body>
      )}
    </Screen>
  );
}
