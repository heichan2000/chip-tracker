import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useApp } from '../app/AppContext';
import { fromUiValue, toFieldDefLike, toInputs, toUiValue } from '../app/fieldDef';
import { usePhotoCapture } from '../app/photo';
import type { ScreenProps } from '../app/screens';
import { useView } from '../app/useView';
import type { ChipId, FieldDef, FieldValue, FinalInspectionView } from '../data';
import { Body, Caption, Chip, ChipGroup, Field, IconButton, Panel, renderField, RouteProgress, Row, SaveButton, Screen, Segmented, ToggleRow, useMotion, useToast, tokenMs, type Option } from '../ui';
import './finish.css';

type Result = 'pass' | 'rework' | 'fail';
const RESULTS: readonly Option<Result>[] = [
  { value: 'pass', label: 'PASS' },
  { value: 'rework', label: 'REWORK' },
  { value: 'fail', label: 'FAIL', tone: 'fail' },
];
const SAVE_LABEL: Record<Result, string> = { pass: 'SAVE · PASS', rework: 'SAVE · REWORK', fail: 'SAVE · FAIL' };
/** Route step index of Final inspection on the route bar. */
const FINAL_STEP = 3;

/** Final inspection of the chip in hand (handoff §7.10), then the Check-Out list of passed chips. */
export function FinalInspection({ params }: ScreenProps<'FinalInspection'>) {
  const { adapter, native } = useApp();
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
    // Ready for the next scan: the scanner's text replaces the selected code.
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.select();
    });
  }, [currentCode]);

  if (view.status === 'error') return <Failed message={view.error.message} />;
  if (!v) return <Screen title="Final inspection" back />;

  const pick = async (raw: string) => {
    const want = raw.trim();
    if (!want) return;
    const hit = v.queue.find((q) => q.chipCode.toLowerCase() === want.toLowerCase());
    if (hit) {
      setPicked(hit.chipId);
      if (hit.chipId === v.current?.chipId) setCode(hit.chipCode);
      return;
    }
    try {
      const found = await adapter.scanLookup(want);
      toast(found.found ? `${found.chipCode} is not waiting for Final inspection · ${found.badge.label}` : `No chip ${want}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
    input.current?.select();
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') void pick(code);
  };
  const camera = async () => {
    const scanned = await native.scanBarcode();
    if (scanned) {
      setCode(scanned);
      void pick(scanned);
    }
  };

  return (
    <Screen
      title="Final inspection"
      sub={`${v.waiting} waiting · ${v.checkOut.length} to check out`}
      back
      actions={native.cameraScanAvailable ? <IconButton icon="scan" label="Scan with camera" onClick={camera} /> : undefined}
    >
      <Body>
        {v.current ? (
          <>
            <Panel>
              <Field label="Chip barcode">
                {(id) => (
                  <input
                    id={id}
                    ref={input}
                    className="in"
                    value={code}
                    placeholder="Scan or type chip ID"
                    autoComplete="off"
                    autoCapitalize="characters"
                    enterKeyHint="go"
                    onChange={(e) => setCode(e.target.value)}
                    onKeyDown={onKey}
                    onFocus={(e) => e.target.select()}
                  />
                )}
              </Field>
              <div className="fi-route">
                <RouteProgress current={FINAL_STEP} labels />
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
          <Panel title="Nothing to inspect">
            <Caption>Chips come here when they are unmounted after polish or put on Stand By.</Caption>
          </Panel>
        )}
        <CheckOutList view={v} onChanged={view.reload} />
      </Body>
    </Screen>
  );
}

function Failed({ message }: { message: string }) {
  return (
    <Screen title="Final inspection" back>
      <Body>
        <Panel title="Could not load">
          <Caption>{message}</Caption>
        </Panel>
      </Body>
    </Screen>
  );
}

/** Checks, result and save for the current chip. Keyed by chip, so a new chip starts blank. */
function Inspect({ view, onSaved }: { view: FinalInspectionView; onSaved: (message: string) => void }) {
  const { adapter, settings } = useApp();
  const capture = usePhotoCapture();
  const chip = view.current!;
  const [vals, setVals] = useState<Record<string, FieldValue>>({});
  const [result, setResult] = useState<Result | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [checkOutNow, setCheckOutNow] = useState(settings.checkOutNowDefault);

  const set = (def: FieldDef) => (ui: FieldValue) => setVals((s) => ({ ...s, [def.id]: fromUiValue(def, ui) }));
  const field = (def: FieldDef, layout?: 'row') =>
    renderField(toFieldDefLike(def), toUiValue(def, vals[def.id] ?? null), set(def), {
      layout,
      onCapture: async () => {
        const saved = await capture({ chipId: chip.chipId });
        if (saved) set(def)(saved.photoId);
      },
    });
  const checks = view.fields.filter((f) => f.type === 'passfail');
  const half = view.fields.filter((f) => f.type === 'number' || f.type === 'photo' || f.type === 'calc' || f.type === 'tool');
  const full = view.fields.filter((f) => f.type === 'text' || f.type === 'choice');

  const label = result == null ? 'SAVE' : result === 'pass' && checkOutNow ? 'SAVE · PASS · CHECK OUT' : SAVE_LABEL[result];
  const save = async () => {
    if (!result) throw new Error('Pick Pass, Rework or Fail first.');
    if (result !== 'pass' && !reason) throw new Error(`Pick a reason for ${result === 'rework' ? 'Rework' : 'Fail'}.`);
    const out = await adapter.finalInspection({
      chipId: chip.chipId,
      result,
      reasonKey: result === 'pass' ? null : reason,
      checkOutNow: result === 'pass' && checkOutNow,
      values: toInputs(view.fields, vals),
    });
    const where = out.status === 'check_out' ? 'on the Check-Out list' : out.status === 'checked_out' ? 'checked out' : out.status === 'waiting_mount' ? `back to Mount · REWORK ×${out.reworkCount}` : 'FAIL';
    return `${chip.chipCode} · ${where}`;
  };
  const message = useRef('');

  return (
    <>
      {view.fields.length > 0 && (
        <Panel
          title="Checks"
          delay={1}
          right={checks.length > 0 ? <Chip label="Set every check to OK" onClick={() => setVals((s) => ({ ...s, ...Object.fromEntries(checks.map((f) => [f.id, 'pass'])) }))}>ALL OK</Chip> : undefined}
        >
          {checks.map((f) => field(f, 'row'))}
          {half.length > 0 && <div className="grid2 fi-half">{half.map((f) => field(f))}</div>}
          {full.map((f) => field(f))}
        </Panel>
      )}
      <Panel title="Result" delay={2}>
        <div className="fi-results">
          <Segmented label="Result" options={RESULTS} value={result} onChange={setResult} />
        </div>
        {result != null && result !== 'pass' && (
          <div className="pop fi-reason">
            <Field label={result === 'rework' ? 'Rework reason' : 'Fail reason'}>
              {() => <ChipGroup label="Reason" options={view.failReasons.map((r) => ({ value: r.key, label: r.label }))} value={reason} onChange={setReason} />}
            </Field>
          </div>
        )}
        <ToggleRow on={checkOutNow} onChange={setCheckOutNow}>
          Check out now · already in the company MES
        </ToggleRow>
        <div className="fi-save">
          <SaveButton
            onSave={async () => {
              message.current = await save();
            }}
            onDone={() => onSaved(message.current)}
          >
            {label}
          </SaveButton>
        </div>
      </Panel>
    </>
  );
}

/** Chips that passed and wait for a tick once they are logged in the company MES. */
function CheckOutList({ view, onChanged }: { view: FinalInspectionView; onChanged: () => void }) {
  const { adapter } = useApp();
  const toast = useToast();
  const motion = useMotion();
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const tick = async (chipId: ChipId) => {
    try {
      await adapter.checkOut(chipId);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
      return;
    }
    setLeaving((s) => new Set(s).add(chipId));
    setTimeout(onChanged, motion ? tokenMs('--dur-row', 260) : 0);
  };
  const rows = view.checkOut;
  return (
    <Panel title={`Check-Out · ${rows.length}`} delay={3}>
      {rows.length === 0 ? (
        <Caption>Nothing to check out. Chips that pass Final inspection wait here until they are logged in the company MES.</Caption>
      ) : (
        rows.map((r) => (
          <div key={r.chipId} className={leaving.has(r.chipId) ? 'fi-out leaving' : 'fi-out'}>
            <Row
              title={r.chipCode}
              sub="Passed · log in the company MES, then check out"
              right={
                <button type="button" className="chip fi-tick" aria-label={`Check out ${r.chipCode}`} onClick={() => void tick(r.chipId)} disabled={leaving.has(r.chipId)}>
                  ✓ CHECK OUT
                </button>
              }
            />
          </div>
        ))
      )}
    </Panel>
  );
}
