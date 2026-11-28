import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useApp } from '../app/AppContext';
import { renderDataField, toInputs } from '../app/fieldDef';
import { useLeaveGuard, useNav } from '../app/nav';
import type { ScreenProps } from '../app/screens';
import { useView } from '../app/useView';
import type { CheckInResult, CheckInSessionRow, ChipId, ChipTypeId, FieldDef, FieldValue } from '../data';
import { Button, Caption, Chip, MuText, Panel, SaveButton, Track, formatUm, useToast } from '../ui';
import { BarcodeInput } from '../screens/lookupParts';
import { useScannerKeys } from '../screens/useScannerKeys';
import { LaptopBar, ReasonBox, reasonKeyFor } from './parts';
import './checkin.css';

type Result = 'accept' | 'reject';
const hhmm = (iso: string) => {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const isNumberEntry = (el: EventTarget) => el instanceof HTMLInputElement && (el.inputMode === 'decimal' || el.inputMode === 'numeric' || el.type === 'number');

/**
 * Check-In on the laptop: scan, type the pre-measure, Enter. Enter on the last field saves as Accept with no
 * confirm (Jin, 2026-11-28); a wrong accept is fixed with the correction flow. Reject needs a typed reason.
 * design: laptop-v1 boards 04, 05.
 */
export function LaptopCheckIn({ params }: ScreenProps<'CheckIn'>) {
  const nav = useNav();
  const toast = useToast();
  const { adapter, native } = useApp();
  const [chipTypeId, setChipTypeId] = useState<ChipTypeId | undefined>();
  const view = useView((a) => a.checkInView(chipTypeId), [chipTypeId]);
  const types = useView((a) => a.listChipTypes(), []);
  const v = view.data;
  // Photos come from the phone camera; the laptop logs every other Check-In field.
  const fields = (v?.fields ?? []).filter((f) => f.type !== 'photo');

  const [code, setCode] = useState('');
  const [values, setValues] = useState<Record<string, FieldValue>>({});
  const [result, setResult] = useState<Result>('accept');
  const [reason, setReason] = useState('');
  const [newest, setNewest] = useState<ChipId | null>(null);
  const [onList, setOnList] = useState<boolean | null>(null);
  const barcode = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLDivElement>(null);
  const reasonBox = useRef<HTMLInputElement>(null);
  const saveWrap = useRef<HTMLDivElement>(null);
  const saved = useRef<CheckInResult | null>(null);
  const arrived = useRef(params?.code?.trim() ?? '');
  const [filled, setFilled] = useState({ n: 0, scanned: '' });
  useLeaveGuard(Object.values(values).some((x) => x != null && x !== '') || reason.trim() !== '', 'Discard this check-in?');

  useEffect(() => {
    if (!v) return;
    const scanned = arrived.current;
    arrived.current = '';
    setCode(scanned || (v.current?.chipCode ?? ''));
    setValues({});
    setResult('accept');
    setReason('');
    setOnList(null);
    setFilled((f) => ({ n: f.n + 1, scanned }));
  }, [v]);
  useEffect(() => {
    if (!filled.n) return;
    barcode.current?.focus();
    barcode.current?.select();
    if (filled.scanned) void confirmCode(filled.scanned);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per fill
  }, [filled]);

  const inputsOf = () => [...(form.current?.querySelectorAll<HTMLInputElement>('input:not([type=file]), select') ?? [])];

  /**
   * Enter in the barcode field or a scan: the cursor moves to the first field at once, so a reading typed
   * straight after the scan never lands in the chip ID. A chip already past Check-In then takes it back.
   */
  const confirmCode = async (raw: string) => {
    const c = raw.trim();
    if (!c || !v) return;
    const first = inputsOf()[0];
    first?.focus();
    try {
      const found = await adapter.scanLookup(c);
      if (found.found && found.badge.label !== 'EXPECTED') {
        toast(`${found.chipCode} is already checked in · ${found.badge.label}`);
        barcode.current?.focus();
        barcode.current?.select();
        return;
      }
      setOnList(v.upcoming.some((x) => x.chipCode.toLowerCase() === c.toLowerCase()));
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
      return;
    }
    if (first) return;
    if (result === 'reject') reasonBox.current?.focus();
    else pressSave();
  };
  useScannerKeys(
    (c) => {
      if (!v) arrived.current = c;
      else {
        setCode(c);
        void confirmCode(c);
      }
    },
    setCode,
  );

  const pressSave = () => saveWrap.current?.querySelector<HTMLButtonElement>('button')?.click();
  const pick = (r: Result) => {
    setResult(r);
    if (r === 'reject') reasonBox.current?.focus(); // already shown; a new box takes focus as it mounts
  };

  /** Enter walks the fields; Enter on the last one saves an accept, or moves to the reason of a reject. A and R pick the result. */
  const onFormKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if ((k === 'a' || k === 'r') && (e.target instanceof HTMLButtonElement || isNumberEntry(e.target))) {
      e.preventDefault();
      e.stopPropagation();
      return pick(k === 'a' ? 'accept' : 'reject');
    }
    if (e.key !== 'Enter' || e.target === reasonBox.current || !(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)) return;
    e.preventDefault();
    const all = inputsOf();
    const next = all[all.indexOf(e.target as HTMLInputElement) + 1];
    if (next) next.focus();
    else if (result === 'reject') reasonBox.current?.focus();
    else pressSave();
  };

  const save = async () => {
    if (!v?.chipType) throw new Error('Set up a chip type first.');
    const chipCode = code.trim();
    if (!chipCode) throw new Error('Scan or type the chip ID first.');
    const rejectReasonKey = result === 'reject' ? await reasonKeyFor(adapter, v.rejectReasonListId, reason, 'reject') : null;
    saved.current = await adapter.checkIn({ chipTypeId: v.chipType.id, chipCode, result, rejectReasonKey, values: toInputs(fields, values) });
  };
  const afterSave = () => {
    setNewest(saved.current?.chipId ?? null);
    view.reload();
  };

  const importList = async () => {
    if (!v?.chipType) return;
    if (!native.xlsxAvailable) return toast('Excel import works in the installed app');
    try {
      const cells = await native.importXlsxFirstSheet();
      if (!cells) return;
      const stamp = new Date().toLocaleString('en-GB', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      const r = await adapter.importExpectedList(v.chipType.id, cells, `Expected list ${stamp}`);
      toast(`Imported ${r.imported} chip${r.imported === 1 ? '' : 's'}`);
      view.reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };

  const p = v?.progress;
  const multi = (types.data?.length ?? 0) > 1;
  const sub = v?.chipType ? `${v.chipType.name} · ${p ? `${p.done} of ${p.total} expected` : 'no expected list'} · scan the next chip` : ' ';
  const setValue = (f: FieldDef) => (x: FieldValue) => setValues((s) => ({ ...s, [f.id]: x }));
  const start = v?.session.find((r) => r.startLabel)?.startLabel ?? fields.find((f) => f.type === 'number')?.label ?? 'Start';

  return (
    <>
      <LaptopBar
        crumb={['Home', 'Check-In']}
        title="Check-In"
        sub={sub}
        back
        actions={
          multi && v?.chipType ? (
            <div className="seg lt-types" role="group" aria-label="Chip type">
              {types.data!.map((t) => (
                <Chip key={t.id} on={t.id === v.chipType!.id} onClick={() => setChipTypeId(t.id)}>
                  {t.name}
                </Chip>
              ))}
            </div>
          ) : undefined
        }
      />
      <div className="lt-body lt-checkin">
        {view.status === 'error' && <Caption>{view.error.message}</Caption>}
        {v && !v.chipType && (
          <Panel title="No chip types yet">
            <Caption>Set up a chip type first.</Caption>
          </Panel>
        )}
        {v?.chipType && (
          <>
            <div className="lt-col">
              <Panel>
                <label className="lb" htmlFor="lt-barcode">
                  Chip barcode
                </label>
                <BarcodeInput
                  ref={barcode}
                  id="lt-barcode"
                  value={code}
                  onChange={(c) => {
                    setCode(c);
                    setOnList(null);
                  }}
                  onEnter={(c) => void confirmCode(c)}
                  placeholder="Scan or type chip ID"
                  selectOnFocus
                />
                <div className="lt-ci-status">
                  <span className="cy">● USB SCANNER READY</span>
                  {onList != null && <span className={onList ? 'cy' : 'am'}>{onList ? '✓ On the expected list' : 'Not on the expected list'}</span>}
                </div>
              </Panel>
              <Panel title="Pre-measure · result" right={`${v.chipType.name} setup`}>
                <div ref={form} className="lt-ci-form" onKeyDown={onFormKey}>
                  {fields.map((f) => (
                    <div key={f.id} className={f.type === 'passfail' ? 'pf' : undefined}>
                      {renderDataField(f, values[f.id] ?? null, setValue(f))}
                    </div>
                  ))}
                  <div className="grid2 lt-ci-result" role="radiogroup" aria-label="Result">
                    <button type="button" role="radio" aria-checked={result === 'accept'} className={result === 'accept' ? 'chip on' : 'chip'} onClick={() => pick('accept')}>
                      Accept → Mount <kbd>A</kbd>
                    </button>
                    <button type="button" role="radio" aria-checked={result === 'reject'} className={result === 'reject' ? 'chip on ng' : 'chip'} onClick={() => pick('reject')}>
                      Reject <kbd>R</kbd>
                    </button>
                  </div>
                  {result === 'reject' && <ReasonBox label="Reject reason" value={reason} onChange={setReason} options={v.rejectReasons} inputRef={reasonBox} onEnter={pressSave} autoFocus />}
                </div>
              </Panel>
              <div data-save ref={saveWrap}>
                <SaveButton onSave={save} onDone={afterSave}>
                  {result === 'reject' ? 'SAVE · REJECT' : 'SAVE · NEXT CHIP'} <kbd>ENTER</kbd>
                </SaveButton>
              </div>
            </div>

            <Panel title={`This session · ${v.session.length}`} right="CLICK A ROW TO FIX IT" className="grow">
              {v.session.length === 0 ? (
                <Caption>No chips checked in today.</Caption>
              ) : (
                <div className="scroll">
                  <table className="lt-tbl">
                    <thead>
                      <tr>
                        <th>Time</th>
                        <th>Chip ID</th>
                        <th className="r">
                          <MuText>{start}</MuText>
                        </th>
                        <th>Result</th>
                      </tr>
                    </thead>
                    <tbody>
                      {v.session.map((r: CheckInSessionRow, i) => (
                        <tr key={`${r.chipId}-${r.at}`} className={['click', i === 0 && r.chipId === newest ? 'new' : ''].join(' ').trim()} onClick={() => nav.goto('chips', [{ screen: 'Chips' }, { screen: 'ChipDetail', params: { chipId: r.chipId } }])}>
                          <td className="m">{hhmm(r.at)}</td>
                          <td className="id">{r.chipCode}</td>
                          <td className="r">{r.result === 'rejected' ? <span className="m">{r.reasonLabel ?? '—'}</span> : formatUm(r.start)}</td>
                          <td>
                            <span className={r.result === 'accepted' ? 'res pass' : 'res fail'}>{r.result}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>

            <Panel title="Expected" right={`${v.upcoming.length} LEFT`} className="grow">
              {p ? (
                <>
                  <Caption>
                    {p.done} of {p.total} checked in
                  </Caption>
                  <div className="lt-ci-track">
                    <Track value={p.total ? p.done / p.total : 0} />
                  </div>
                </>
              ) : (
                <Caption>No expected list. Import one, or scan any chip.</Caption>
              )}
              <div className="scroll lt-list">
                {v.upcoming.map((x) => (
                  <button key={x.chipId} type="button" className={x.chipCode === code.trim() ? 'cur' : undefined} onClick={() => {
                    setCode(x.chipCode);
                    void confirmCode(x.chipCode);
                  }}>
                    <span className="grow">{x.chipCode}</span>
                  </button>
                ))}
              </div>
              <Button variant="secondary" onClick={() => void importList()}>
                IMPORT LIST
              </Button>
            </Panel>
          </>
        )}
      </div>
    </>
  );
}
