import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useApp } from '../app/AppContext';
import { fromUiValue, toFieldDefLike, toUiValue } from '../app/fieldDef';
import { useLeaveGuard, useNav } from '../app/nav';
import type { ScreenProps } from '../app/screens';
import { useView } from '../app/useView';
import { formatDuration, type FieldDef, type FieldDefId, type FieldInput, type FieldValue, type FixtureRunView, type LogPassResult, type PassEntryView, type PhaseKey, type RunId, type ToolView, type ToolsView } from '../data';
import { Button, Caption, Chip, Field, Hint, MuText, Panel, SaveButton, SlotMap, formatRemoval, formatUm, parseNum, renderField, slotChars, slotCode, slotColumns, useToast, type SlotView } from '../ui';
import { FilmField } from '../screens/FilmField';
import { useReloadAfterSheet } from '../screens/RemoveChip';
import { batchSummary, isNear, offWord, parseDuration, switchHint } from '../screens/runText';
import { burstTracker } from '../screens/scanBurst';
import { openScanned } from './openScanned';
import { LaptopBar, useCtrlEnterSaves } from './parts';
import './run.css';

interface Loaded {
  run: FixtureRunView;
  entry: PassEntryView;
  tools: ToolView[];
  toolTypes: ToolsView['toolTypes'];
}

/**
 * Fixture run and the new pass on one screen (Jin, 2026-11-28). Enter or Tab moves to the next slot's
 * reading, Shift+Tab back, Ctrl+Enter saves the pass in one transaction. design: laptop-v1 board 06.
 */
export function LaptopRun({ params }: ScreenProps<'FixtureRun'> | ScreenProps<'PassEntry'>) {
  const runId = params.runId as RunId;
  const v = useView(async (a): Promise<Loaded> => {
    const run = await a.fixtureRunView(runId);
    const [entry, tools] = await Promise.all([a.passEntryView(runId), a.toolsView()]);
    return { run, entry, tools: tools.tools, toolTypes: tools.toolTypes };
  }, [runId]);
  useReloadAfterSheet(v.reload);
  const d = v.data;
  if (!d) {
    return (
      <>
        <LaptopBar title="Fixture run" back />
        <div className="lt-body">{v.status === 'error' && <Hint>{v.error.message}</Hint>}</div>
      </>
    );
  }
  // A new pass starts blank: keyed by its number, so a saved pass clears every reading.
  return <Run key={`${d.entry.passNo}`} {...d} reload={v.reload} initialSlot={'slot' in params ? params.slot : undefined} />;
}

type Values = Record<string, FieldValue>;

function seedFor(view: PassEntryView, key: PhaseKey | null): Values {
  if (!key) return {};
  const out: Values = {};
  for (const i of view.presets[key] ?? []) out[i.fieldDefId] = i.value;
  if (view.filmField) out[view.filmField.id] = view.filmByPhase[key]?.toolId ?? null;
  return out;
}

const durationText = (v: FieldValue) => (typeof v === 'number' ? formatDuration(v) : '');

function Run({ run, entry, tools, toolTypes, reload, initialSlot }: Loaded & { reload: () => void; initialSlot?: number }) {
  const nav = useNav();
  const toast = useToast();
  const { adapter } = useApp();
  const scope = useRef<HTMLDivElement>(null);
  const inputs = useRef(new Map<number, HTMLInputElement>());
  const bursts = useRef(burstTracker());
  const result = useRef<LogPassResult | null>(null);
  useCtrlEnterSaves(scope);

  const open = !run.endedAt;
  const phaseKey = run.currentPhase?.key ?? entry.phaseKey ?? null;
  const phase = entry.phases.find((p) => p.key === phaseKey) ?? null;
  const seed = seedFor(entry, phaseKey);
  const [batch, setBatch] = useState<Values>(seed);
  const [durText, setDurText] = useState(() => durationText(entry.durationField ? seed[entry.durationField.id] ?? null : null));
  const [vals, setVals] = useState<Record<number, string>>({});
  const [sel, setSel] = useState<number | null>(initialSlot ?? entry.slots[0]?.slot ?? null);
  const [copied, setCopied] = useState(false);

  // Switching the film phase seeds that phase's recipe values, as on the phone.
  const seededFor = useRef(phaseKey);
  useEffect(() => {
    if (seededFor.current === phaseKey) return;
    seededFor.current = phaseKey;
    const next = seedFor(entry, phaseKey);
    setBatch((b) => ({ ...b, ...next }));
    if (entry.durationField && entry.durationField.id in next) setDurText(durationText(next[entry.durationField.id] ?? null));
  }, [phaseKey, entry]);

  useEffect(() => {
    if (initialSlot != null) inputs.current.get(initialSlot)?.focus();
  }, [initialSlot]);

  const typedAny = Object.values(vals).some((x) => x.trim() !== '');
  const batchChanged = JSON.stringify(batch) !== JSON.stringify(seed) || durText !== durationText(entry.durationField ? seed[entry.durationField.id] ?? null : null);
  useLeaveGuard(typedAny || batchChanged, 'Discard this pass?');

  const slots = entry.slots;
  const readingField = entry.readingField;
  const unit = readingField?.unit ?? '';
  const durSecs = parseDuration(durText);
  const durBad = durText.trim() !== '' && durSecs == null;
  const entered = slots.filter((s) => parseNum(vals[s.slot] ?? '') != null).length;
  const removedOf = (slot: number, last: number | null) => {
    const n = parseNum(vals[slot] ?? '');
    return n != null && last != null ? Math.round((n - last) * 10) / 10 : null;
  };
  const removals = slots.map((s) => removedOf(s.slot, s.last)).filter((x): x is number => x != null);
  const avgRemoved = removals.length ? Math.round((removals.reduce((a, b) => a + b, 0) / removals.length) * 10) / 10 : null;
  const nearNow = slots.filter((s) => isNear(phase, parseNum(vals[s.slot] ?? '') ?? s.last)).map((s) => s.slot);
  const blank = slots.filter((s) => parseNum(vals[s.slot] ?? '') == null).map((s) => `S${s.slot}`);

  const focusSlot = (slot: number | undefined) => {
    if (slot == null) return;
    const el = inputs.current.get(slot);
    el?.focus();
    el?.select();
  };
  const nextSlot = (slot: number, step: 1 | -1) => {
    const i = slots.findIndex((s) => s.slot === slot);
    return slots[i + step]?.slot;
  };

  /** A scan inside a reading: the chip on this fixture gets the cursor; any other chip opens where it waits. */
  const routeScan = async (code: string) => {
    const here = slots.find((s) => s.chipCode.toLowerCase() === code.toLowerCase());
    if (here) return focusSlot(here.slot);
    try {
      openScanned(nav, await adapter.scanLookup(code));
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };

  const pickPhase = async (key: PhaseKey) => {
    if (!open || key === phaseKey) return;
    try {
      await adapter.setRunPhase(run.runId, key);
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };

  const sameAsLast = () => {
    const last = entry.lastPass;
    if (!last) return toast('No previous pass to copy.');
    const next: Values = Object.fromEntries(entry.batchFields.map((f) => [f.id, null]));
    for (const i of last.values) next[i.fieldDefId] = i.value;
    setBatch(next);
    if (entry.durationField) setDurText(durationText(next[entry.durationField.id] ?? null));
    setCopied(true);
    if (last.phaseKey !== phaseKey) void pickPhase(last.phaseKey);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'd' && e.ctrlKey && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        sameAsLast();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const save = async () => {
    if (!phaseKey || !readingField) throw new Error('This setup has no reading field. Add one in Setup.');
    if (durBad) throw new Error('Time: type m:ss, e.g. 3:00.');
    const fields = new Set(entry.batchFields.map((f) => f.id as string));
    const b: FieldInput[] = [];
    for (const [id, value] of Object.entries(batch)) if (fields.has(id) && id !== entry.durationField?.id && value != null && value !== '') b.push({ fieldDefId: id as FieldDefId, value });
    if (entry.durationField && durSecs != null) b.push({ fieldDefId: entry.durationField.id, value: durSecs });
    result.current = await adapter.logPass({
      runId: run.runId,
      phaseKey,
      batch: b,
      readings: slots.map((s) => ({ slot: s.slot, values: [{ fieldDefId: readingField.id, value: parseNum(vals[s.slot] ?? '') }] })),
    });
  };
  const done = () => {
    const r = result.current!;
    toast(`Pass ${r.passNo} logged for ${r.readings} ${r.readings === 1 ? 'chip' : 'chips'}.${r.nearSlots.length ? ` Slot ${r.nearSlots.join(', ')} near a film switch.` : ''}`);
    reload(); // the next pass mounts blank, and its leave guard with it
  };

  const polish = run.polish;
  const polishing = !!polish && phaseKey === polish.key;
  const polishLogged = !!polish && run.passes.some((p) => p.phaseKey === polish.key);
  const oneAtATime = polishing && !!polish?.oneAtATime;
  const lastNo = run.passes[0]?.passNo ?? 0;
  const chars = slotChars(slotColumns(run.slots.length)) + 4;
  const slotViews: SlotView[] = run.slots.map((s) => {
    const typed = parseNum(vals[s.slot] ?? '');
    const live = typed ?? s.last;
    const running = s.state === 'running';
    const removed = running && typed != null && s.last != null ? typed - s.last : null;
    return {
      n: s.slot,
      chip: s.chipCode ? slotCode(s.chipCode, chars, run.chipType.name) : '',
      value: running ? (
        <>
          <MuText>{formatUm(live)}</MuText>
          {removed != null && <small className="rm">{formatUm(removed)}</small>}
        </>
      ) : (
        offWord(s.state)
      ),
      state: s.state === 'empty' ? 'empty' : !running ? 'out' : isNear(phase, live) ? 'near' : 'done',
      label: `Slot ${s.slot}${s.chipCode ? `, ${s.chipCode}` : ''}`,
    };
  });
  const selSlot = run.slots.find((s) => s.slot === sel);
  const phaseCols = { gridTemplateColumns: `repeat(${Math.max(1, run.phases.length)}, minmax(0, 1fr))` } as CSSProperties;
  const fieldControl = (f: FieldDef) => renderField(toFieldDefLike(f), toUiValue(f, batch[f.id] ?? null), (x) => setBatch((b) => ({ ...b, [f.id]: fromUiValue(f, x) })), { selects: true });
  const otherBatch = entry.batchFields.filter((f) => f.id !== entry.filmField?.id && f.id !== entry.durationField?.id);

  return (
    <div className="lt-run-wrap" ref={scope}>
      <LaptopBar
        crumb={['Home', 'Grind & Polish', run.fixtureLabel]}
        title={open ? `${run.fixtureLabel} · New pass ${entry.passNo}` : run.fixtureLabel}
        sub={`${run.chipType.name} · Grind & Polish · ${run.recipe ? `recipe ${run.recipe.label}` : `setup v${run.setupVersion}`} · ${run.running} ${run.running === 1 ? 'chip' : 'chips'} running`}
        back
        actions={
          <span className="esc">
            <kbd>Esc</kbd> back to Grind &amp; Polish
          </span>
        }
      />
      <div className="lt-body lt-run">
        <div className="lt-col">
          <Panel title="Film phase" right={lastNo ? `PASS ${lastNo} DONE` : 'NO PASSES YET'}>
            <div className="phases" style={phaseCols} role="group" aria-label="Film phase">
              {run.phases.map((p) => (
                <Chip key={p.key} on={p.key === phaseKey} off={!p.used && p.key !== phaseKey} onClick={() => void pickPhase(p.key)} label={`Film phase ${p.label}`}>
                  <MuText>{p.label}</MuText>
                </Chip>
              ))}
            </div>
          </Panel>
          <Panel title={readingField?.label ?? 'µm left to square'} tag={open ? `LIVE · PASS ${entry.passNo}` : 'LAST READING'}>
            <SlotMap slots={slotViews} selected={sel != null ? sel - 1 : null} onSelect={(i) => {
              setSel(i + 1);
              focusSlot(i + 1);
            }} />
            {open && selSlot?.state === 'running' && (
              <div className="lt-run-remove">
                <Button variant="ghost" onClick={() => nav.openSheet('RemoveChip', { runId: run.runId, slot: selSlot.slot })}>
                  REMOVE SLOT {selSlot.slot}
                </Button>
              </div>
            )}
          </Panel>
          {open && polish && polishLogged && !polish.oneAtATime && <Unmount run={run} />}
          <Panel title="Pass history" right="CLICK TO OPEN OR FIX" className="grow">
            {run.passes.length ? (
              <div className="scroll">
                <table className="lt-tbl">
                  <thead>
                    <tr>
                      <th>Pass</th>
                      <th>Film</th>
                      <th>Batch</th>
                      <th className="r">Read</th>
                      <th className="r">Avg removed</th>
                      <th>By</th>
                    </tr>
                  </thead>
                  <tbody>
                    {run.passes.map((p) => (
                      <tr key={p.passId} className="click" onClick={() => nav.push('PassView', { runId: run.runId, passId: p.passId })}>
                        <td>
                          Pass {p.passNo}
                          {p.edited && <span className="edited">EDITED</span>}
                        </td>
                        <td>
                          <MuText>{p.phaseLabel}</MuText>
                        </td>
                        <td className="m">
                          <MuText>{batchSummary(p.batch) || '—'}</MuText>
                        </td>
                        <td className="r">{p.readings}</td>
                        <td className="r cy">{p.avgRemoval != null ? formatRemoval(p.avgRemoval) : '—'}</td>
                        <td className="m">{p.by ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <Caption>No passes yet. Log the first pass after the first grind.</Caption>
            )}
          </Panel>
        </div>

        <div className="lt-col">
          {!open ? (
            <Panel title="Run ended">
              <Caption>This run ended. {run.fixtureLabel} is free.</Caption>
            </Panel>
          ) : oneAtATime ? (
            <Panel title={`${polish!.label} polish · one at a time`}>
              <Caption>Polish to the square one chip at a time. Each chip is logged on its own.</Caption>
              <div className="mt">
                <Button full onClick={() => nav.push('PolishOne', { runId: run.runId })}>
                  POLISH ONE AT A TIME →
                </Button>
              </div>
            </Panel>
          ) : (
            <Panel title={`New pass ${entry.passNo}`} right="ESC ASKS BEFORE IT DISCARDS" className="grow lt-pass">
              <div className="lt-step">
                <span className="lb">1 · Batch inputs · shared by all slots</span>
                <button type="button" className={copied ? 'tag cy' : 'tag'} onClick={sameAsLast} disabled={!entry.lastPass}>
                  {entry.lastPass ? `SAME AS PASS ${entry.lastPass.passNo} · CTRL+D` : 'FIRST PASS'}
                </button>
              </div>
              <div className="lt-batch">
                {entry.filmField && (
                  <div className="film">
                    <FilmField
                      field={entry.filmField}
                      phase={phase}
                      tools={tools}
                      typeName={toolTypes.find((t) => t.key === entry.filmField!.toolTypeKey)?.name ?? entry.filmField.label}
                      value={(batch[entry.filmField.id] as string | null) ?? null}
                      onChange={(x) => setBatch((b) => ({ ...b, [entry.filmField!.id]: x }))}
                      onAdded={reload}
                      showUses
                      compact
                    />
                  </div>
                )}
                {entry.durationField && (
                  <Field label={`${entry.durationField.label} (m:ss)`}>
                    {(id) => <input id={id} className="in" inputMode="numeric" placeholder="m:ss" value={durText} aria-invalid={durBad || undefined} onChange={(e) => setDurText(e.target.value)} />}
                  </Field>
                )}
                {otherBatch.map((f) => (
                  <div key={f.id} className={f.type === 'text' ? 'wide' : undefined}>
                    {fieldControl(f)}
                  </div>
                ))}
              </div>

              <div className="lt-step">
                <span className="lb">
                  2 · Readings · <MuText>{readingField?.label ?? 'µm left to square'}</MuText>
                </span>
                <span className="lb">
                  {entered} of {slots.length} entered
                </span>
              </div>
              {!readingField && <Hint>This setup has no reading field (µm left to square). Add one in Setup before logging passes.</Hint>}
              <div className="scroll">
                <table className="lt-tbl lt-readings">
                  <thead>
                    <tr>
                      <th>Slot</th>
                      <th>Chip</th>
                      <th className="r">{lastNo ? `Pass ${lastNo}` : 'Start'}</th>
                      <th>Now</th>
                      <th className="r">Removed</th>
                      <th>State</th>
                    </tr>
                  </thead>
                  <tbody>
                    {slots.map((s) => {
                      const typed = parseNum(vals[s.slot] ?? '');
                      const removed = removedOf(s.slot, s.last);
                      const near = isNear(phase, typed);
                      return (
                        <tr key={s.slot} className={['entry', sel === s.slot ? 'cur' : '', near ? 'near' : ''].join(' ').trim()}>
                          <td className="am">S{s.slot}</td>
                          <td className="m">{s.chipCode}</td>
                          <td className="r">
                            <MuText>{formatUm(s.last)}</MuText>
                          </td>
                          <td className="now">
                            <input
                              ref={(el) => {
                                if (el) inputs.current.set(s.slot, el);
                                else inputs.current.delete(s.slot);
                              }}
                              className="in"
                              inputMode="decimal"
                              autoComplete="off"
                              aria-label={`Slot ${s.slot} reading`}
                              placeholder="—"
                              value={vals[s.slot] ?? ''}
                              onFocus={() => setSel(s.slot)}
                              onChange={(e) => setVals((v) => ({ ...v, [s.slot]: e.target.value }))}
                              onKeyDown={(e) => {
                                if (e.ctrlKey || e.metaKey || e.altKey) return;
                                if (e.key.length === 1) return bursts.current.key(e.key, e.timeStamp, e.currentTarget.value);
                                const isEnd = e.key === 'Enter' || e.key === 'Tab';
                                if (!isEnd) return;
                                const scan = bursts.current.end(e.timeStamp);
                                if (scan) {
                                  e.preventDefault();
                                  setVals((v) => ({ ...v, [s.slot]: scan.restore }));
                                  void routeScan(scan.code);
                                  return;
                                }
                                if (e.key === 'Enter' || !e.shiftKey) {
                                  const next = nextSlot(s.slot, 1);
                                  if (next == null) return; // Tab on the last slot leaves the table; Enter stays
                                  e.preventDefault();
                                  focusSlot(next);
                                }
                              }}
                            />
                          </td>
                          <td className={removed == null ? 'r m' : 'r cy'}>
                            <MuText>{removed == null ? '—' : formatUm(removed)}</MuText>
                          </td>
                          <td className={near ? 'am' : 'm'}>{typed == null ? 'Not read' : near ? 'Near switch' : 'Running'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="lt-avg">
                <span>
                  Average removed so far{' '}
                  <b className="cy">
                    <MuText>{avgRemoved == null ? '—' : `${formatUm(avgRemoved)} ${unit}`}</MuText>
                  </b>
                </span>
                <span className="keys">
                  <kbd>Enter</kbd> next slot <kbd>Shift+Tab</kbd> back
                </span>
              </div>
              <Hint>
                <MuText>{switchHint(phase, nearNow, run.switchTo, run.recipe, true)}</MuText>
              </Hint>
              <div className="lt-savebar">
                <span className="cap">{blank.length ? `${blank.join(', ')} not read yet · a blank stays blank` : 'Every slot read'}</span>
                <div data-save>
                  <SaveButton full={false} onSave={save} onDone={done}>
                    SAVE PASS {entry.passNo} <kbd>CTRL+ENTER</kbd>
                  </SaveButton>
                </div>
              </div>
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}

function Unmount({ run }: { run: FixtureRunView }) {
  const nav = useNav();
  const toast = useToast();
  const { adapter } = useApp();
  const [sure, setSure] = useState(false);
  const go = async () => {
    if (!sure) return setSure(true);
    try {
      const r = await adapter.unmountRun(run.runId);
      toast(`${r.moved} ${r.moved === 1 ? 'chip' : 'chips'} moved to Final inspection. ${run.fixtureLabel} is free.`);
      nav.goto('home', [{ screen: 'Home' }, { screen: 'FinalInspection' }]);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <Button variant="secondary" onClick={() => void go()}>
      {sure ? `CLICK AGAIN · UNMOUNT ${run.running} ${run.running === 1 ? 'CHIP' : 'CHIPS'}` : 'UNMOUNT → FINAL INSPECTION'}
    </Button>
  );
}
