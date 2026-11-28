import { useEffect, useRef, useState } from 'react';
import { useApp } from '../app/AppContext';
import { fromUiValue, toFieldDefLike, toInputs, toUiValue } from '../app/fieldDef';
import type { ScreenProps } from '../app/screens';
import { useView } from '../app/useView';
import type { ChipId, FieldDef, FieldValue, FinalInspectionView } from '../data';
import { Button, Caption, Chip, Panel, RouteProgress, SaveButton, ToggleRow, renderField, useToast } from '../ui';
import { BarcodeInput } from '../screens/lookupParts';
import { useScannerKeys } from '../screens/useScannerKeys';
import { LaptopBar, ReasonBox, reasonKeyFor, useCtrlEnterSaves } from './parts';
import './final.css';

type Result = 'pass' | 'rework' | 'fail';
const RESULTS: { value: Result; label: string; key: string }[] = [
  { value: 'pass', label: 'Pass', key: 'P' },
  { value: 'rework', label: 'Rework', key: 'W' },
  { value: 'fail', label: 'Fail', key: 'F' },
];
const FINAL_STEP = 3;

/** Final inspection of the chip in hand and the Check-Out list beside it. P, W, F pick the result; Ctrl+Enter saves. design: laptop-v1 board 09. */
export function LaptopFinal({ params }: ScreenProps<'FinalInspection'>) {
  const { adapter } = useApp();
  const toast = useToast();
  const [picked, setPicked] = useState<string | undefined>(params?.chipId);
  const view = useView((a) => a.finalInspectionView(picked as ChipId | undefined), [picked]);
  const last = useRef<FinalInspectionView | undefined>(undefined);
  if (view.data) last.current = view.data;
  const v = view.data ?? last.current;
  const [code, setCode] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const currentCode = v?.current?.chipCode;
  useEffect(() => {
    setCode(currentCode ?? '');
    requestAnimationFrame(() => input.current?.select());
  }, [currentCode]);

  const pick = async (raw: string) => {
    const want = raw.trim();
    if (!want || !v) return;
    const hit = v.queue.find((q) => q.chipCode.toLowerCase() === want.toLowerCase());
    if (hit) return setPicked(hit.chipId);
    try {
      const found = await adapter.scanLookup(want);
      toast(found.found ? `${found.chipCode} is not waiting for Final inspection · ${found.badge.label}` : `No chip ${want}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };
  useScannerKeys((c) => {
    setCode(c);
    void pick(c);
  }, setCode);

  return (
    <>
      <LaptopBar crumb={['Home', 'Final inspection']} title="Final inspection" sub={v ? `${v.waiting} waiting · ${v.checkOut.length} to check out` : ' '} back />
      <div className="lt-body lt-final">
        {view.status === 'error' && <Caption>{view.error.message}</Caption>}
        <div className="lt-col">
          {v?.current ? (
            <>
              <Panel>
                <div className="lt-fi-top">
                  <div>
                    <label className="lb" htmlFor="lt-fi-code">
                      Chip barcode
                    </label>
                    <BarcodeInput ref={input} id="lt-fi-code" value={code} onChange={setCode} onEnter={(c) => void pick(c)} placeholder="Scan or type chip ID" selectOnFocus />
                  </div>
                  <div className="lt-fi-route">
                    <RouteProgress current={FINAL_STEP} labels />
                    <Caption>{v.current.chipType.name}</Caption>
                  </div>
                </div>
              </Panel>
              <Inspect
                key={v.current.chipId}
                view={v}
                onSaved={(msg) => {
                  toast(msg);
                  setPicked(undefined);
                  view.reload();
                }}
              />
            </>
          ) : (
            v && (
              <Panel title="Nothing to inspect">
                <Caption>Chips come here when they are unmounted after polish or put on Stand By.</Caption>
              </Panel>
            )
          )}
        </div>
        <div className="lt-col">
          {v && (
            <Panel title={`Waiting · ${v.queue.length}`} right="A SCAN PICKS ONE">
              <div className="lt-list">
                {v.queue.map((q) => (
                  <button key={q.chipId} type="button" className={q.chipId === v.current?.chipId ? 'cur' : undefined} onClick={() => setPicked(q.chipId)}>
                    <span className="grow am">{q.chipCode}</span>
                    {q.chipId === v.current?.chipId && <span className="tag cy">NOW</span>}
                  </button>
                ))}
              </div>
            </Panel>
          )}
          {v && <CheckOutList view={v} onChanged={view.reload} />}
        </div>
      </div>
    </>
  );
}

function Inspect({ view, onSaved }: { view: FinalInspectionView; onSaved: (message: string) => void }) {
  const { adapter, settings } = useApp();
  const chip = view.current!;
  const scope = useRef<HTMLDivElement>(null);
  const reasonBox = useRef<HTMLInputElement>(null);
  const [vals, setVals] = useState<Record<string, FieldValue>>({});
  const [result, setResult] = useState<Result | null>(null);
  const [reason, setReason] = useState('');
  const [checkOutNow, setCheckOutNow] = useState(settings.checkOutNowDefault);
  const message = useRef('');
  useCtrlEnterSaves(scope);

  const choose = (r: Result) => {
    setResult(r);
    if (r !== 'pass') reasonBox.current?.focus(); // already shown; a new box takes focus as it mounts
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.ctrlKey || e.altKey || e.metaKey || document.querySelector('.sheet, [data-picker]')) return;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
      const r = RESULTS.find((x) => x.key === e.key.toUpperCase());
      if (!r) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      choose(r.value);
    };
    // Capture: P, W and F pick a result before the scanner listener takes them as a code.
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);

  const set = (def: FieldDef) => (ui: FieldValue) => setVals((s) => ({ ...s, [def.id]: fromUiValue(def, ui) }));
  const fields = view.fields.filter((f) => f.type !== 'photo');
  const checks = fields.filter((f) => f.type === 'passfail');
  const rest = fields.filter((f) => f.type !== 'passfail');
  const label = result == null ? 'SAVE' : result === 'pass' && checkOutNow ? 'SAVE · PASS · CHECK OUT' : `SAVE · ${result.toUpperCase()}`;

  const save = async () => {
    if (!result) throw new Error('Pick Pass, Rework or Fail first.');
    const reasonKey = result === 'pass' ? null : await reasonKeyFor(adapter, view.failReasonListId, reason, result);
    const out = await adapter.finalInspection({ chipId: chip.chipId, result, reasonKey, checkOutNow: result === 'pass' && checkOutNow, values: toInputs(fields, vals) });
    const where = out.status === 'check_out' ? 'on the Check-Out list' : out.status === 'checked_out' ? 'checked out' : out.status === 'waiting_mount' ? `back to Mount · REWORK ×${out.reworkCount}` : 'FAIL';
    message.current = `${chip.chipCode} · ${where}`;
  };

  return (
    <div className="lt-col" ref={scope}>
      {fields.length > 0 && (
        <Panel title="Checks" right={checks.length > 0 ? <Chip label="Set every check to OK" onClick={() => setVals((s) => ({ ...s, ...Object.fromEntries(checks.map((f) => [f.id, 'pass'])) }))}>ALL OK</Chip> : undefined}>
          <div className="lt-fi-checks">
            <div>{checks.map((f) => renderField(toFieldDefLike(f), toUiValue(f, vals[f.id] ?? null), set(f), { layout: 'row' }))}</div>
            {rest.length > 0 && <div className="lt-fi-rest">{rest.map((f) => renderField(toFieldDefLike(f), toUiValue(f, vals[f.id] ?? null), set(f), { selects: true }))}</div>}
          </div>
        </Panel>
      )}
      <Panel title="Result">
        <div className="lt-fi-result">
          <div className="seg" role="radiogroup" aria-label="Result">
            {RESULTS.map((r) => (
              <button key={r.value} type="button" role="radio" aria-checked={result === r.value} className={['chip', result === r.value ? 'on' : '', result === r.value && r.value === 'fail' ? 'ng' : ''].join(' ').trim()} onClick={() => choose(r.value)}>
                {r.label} <kbd>{r.key}</kbd>
              </button>
            ))}
          </div>
          <ToggleRow on={checkOutNow} onChange={setCheckOutNow}>
            Check out now · already in the company MES
          </ToggleRow>
        </div>
        {result != null && result !== 'pass' && (
          <ReasonBox label={result === 'rework' ? 'Rework reason' : 'Fail reason'} value={reason} onChange={setReason} options={view.failReasons} inputRef={reasonBox} autoFocus />
        )}
      </Panel>
      <div data-save>
        <SaveButton onSave={save} onDone={() => onSaved(message.current)}>
          {label} <kbd>CTRL+ENTER</kbd>
        </SaveButton>
      </div>
    </div>
  );
}

function CheckOutList({ view, onChanged }: { view: FinalInspectionView; onChanged: () => void }) {
  const { adapter } = useApp();
  const toast = useToast();
  const tick = async (ids: ChipId[]) => {
    try {
      for (const id of ids) await adapter.checkOut(id);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
    onChanged();
  };
  const rows = view.checkOut;
  return (
    <Panel title={`Check-Out · ${rows.length}`} right="PASSED, NOT TICKED" className="grow">
      <div className="scroll lt-list">
        {rows.length === 0 ? (
          <Caption>Nothing to check out. Chips that pass Final inspection wait here until they are logged in the company MES.</Caption>
        ) : (
          rows.map((r) => (
            <div key={r.chipId} className="lt-out">
              <span className="grow am">{r.chipCode}</span>
              <Button variant="secondary" onClick={() => void tick([r.chipId])}>
                ✓ CHECK OUT
              </Button>
            </div>
          ))
        )}
      </div>
      <Caption>Tick after the chip is logged in the company MES and moved out to shipping.</Caption>
      {rows.length > 1 && (
        <div className="mt">
          <Button variant="ghost" onClick={() => void tick(rows.map((r) => r.chipId))}>
            ✓ CHECK OUT ALL {rows.length}
          </Button>
        </div>
      )}
    </Panel>
  );
}
