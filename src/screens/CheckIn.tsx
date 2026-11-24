import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useApp } from '../app/AppContext';
import { renderDataField, fromUiValue, toUiValue } from '../app/fieldDef';
import { useNav } from '../app/nav';
import type { ScreenProps } from '../app/screens';
import { useView } from '../app/useView';
import type { ChipId, ChipTypeId, CheckInResult, CheckInSessionRow, FieldDef, FieldDefId, FieldValue } from '../data';
import { Badge, Body, Button, Caption, Chip, ChipGroup, Field, IconButton, Panel, PassFail, Photo, Row, SaveButton, Screen, Segmented, Track, formatUm, useToast, type PassFailValue } from '../ui';
import { useScannerKeys } from './useScannerKeys';

type Result = 'accept' | 'reject';
const RESULTS = [
  { value: 'accept', label: 'ACCEPT → MOUNT' },
  { value: 'reject', label: 'REJECT', tone: 'fail' },
] as const;
const SAVED_MS = 1200;

/**
 * Every field starts blank, checks included (rule 8: never log a value nobody entered).
 * ALL OK on the checks panel sets every check to OK in one tap for speed with gloves.
 */
const freshValues = (_fields: FieldDef[]): Record<string, FieldValue> => ({});

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function sessionSub(r: CheckInSessionRow): string {
  if (r.result === 'rejected') return r.reasonLabel ?? '—';
  const label = (r.startLabel ?? 'start').toLowerCase();
  return r.start == null ? `${label} —` : `${formatUm(r.start)} ${r.startUnit ?? ''} ${label}`.replace(/\s+/g, ' ');
}

const checkRow: CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-2h)', minHeight: 'var(--btn-h)', borderBottom: '1px solid var(--line-soft)', font: 'var(--font-body-sm)' };
const statusLine: CSSProperties = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 'var(--space-2)', marginTop: 'var(--space-2)', font: 'var(--font-label)', letterSpacing: 'var(--tracking-sub)' };
const linkButton: CSSProperties = { border: 'none', background: 'none', color: 'var(--ink-muted)', font: 'inherit', letterSpacing: 'inherit', textDecoration: 'underline', cursor: 'pointer', padding: 'var(--space-3) 0', margin: 'calc(-1 * var(--space-3)) 0' };

/** Check-In: walk the expected list, check and pre-measure each chip, accept or reject (handoff §7.2). */
export function CheckIn(_props: ScreenProps<'CheckIn'>) {
  const nav = useNav();
  const toast = useToast();
  const { adapter, native } = useApp();
  const [chipTypeId, setChipTypeId] = useState<ChipTypeId | undefined>();
  const view = useView((a) => a.checkInView(chipTypeId), [chipTypeId]);
  const types = useView((a) => a.listChipTypes(), []);
  const v = view.data;
  const fields = v?.fields ?? [];

  const [code, setCode] = useState('');
  const [values, setValues] = useState<Record<string, FieldValue>>({});
  const [photos, setPhotos] = useState<Record<string, Uint8Array[]>>({});
  const [result, setResult] = useState<Result>('accept');
  const [reason, setReason] = useState<string | null>(null);
  const [typing, setTyping] = useState(false); // another text field has focus: scanner keys go there
  const [newest, setNewest] = useState<ChipId | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  const barcode = useRef<HTMLInputElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const photoField = useRef<FieldDef | null>(null);
  const saved = useRef<CheckInResult | null>(null);
  const savedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(savedTimer.current), []);

  // A (re)loaded view puts the next expected chip in the barcode field and resets the form.
  useEffect(() => {
    if (!v) return;
    setCode(v.current?.chipCode ?? '');
    setValues(freshValues(v.fields));
    setPhotos({});
    setResult('accept');
    setReason(null);
    requestAnimationFrame(() => barcode.current?.select());
  }, [v]);

  /** Enter in the barcode field (or a scan): warn about chips already past Check-In, else go to the first measurement. */
  const confirmCode = async (raw: string) => {
    const c = raw.trim();
    if (!c) return;
    try {
      const found = await adapter.scanLookup(c);
      if (found.found && found.badge.label !== 'EXPECTED') {
        toast(`${found.chipCode} is already checked in · ${found.badge.label}`);
        barcode.current?.select();
        return;
      }
    } catch (e) {
      toast(message(e));
      return;
    }
    const next = measure.current?.querySelector<HTMLInputElement>('input:not([type=file])');
    if (next) next.focus();
    else barcode.current?.blur();
  };

  const takeCode = (c: string) => {
    setCode(c);
    void confirmCode(c);
  };
  useScannerKeys(takeCode);

  const scanWithCamera = async () => {
    if (!native.cameraScanAvailable) return toast('Camera scan works on the phone');
    try {
      const c = await native.scanBarcode();
      if (c) takeCode(c);
    } catch (e) {
      toast(message(e));
    }
  };

  const importList = async () => {
    if (!v?.chipType) return;
    if (!native.xlsxAvailable) return toast('Excel import works on the phone');
    try {
      const cells = await native.importXlsxFirstSheet();
      if (!cells) return;
      const stamp = new Date().toLocaleString('en-GB', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      const r = await adapter.importExpectedList(v.chipType.id, cells, `Expected list ${stamp}`);
      const skipped = [r.skippedDuplicate && `${r.skippedDuplicate} already known`, r.skippedBlank && `${r.skippedBlank} blank`].filter(Boolean).join(', ');
      toast(`Imported ${r.imported} chip${r.imported === 1 ? '' : 's'}${skipped ? ` · skipped ${skipped}` : ''}`);
      view.reload();
    } catch (e) {
      toast(message(e));
    }
  };

  const onPhoto = async (file: File | undefined) => {
    const f = photoField.current;
    if (!file || !f) return;
    const jpeg = new Uint8Array(await file.arrayBuffer());
    setPhotos((p) => ({ ...p, [f.id]: [...(p[f.id] ?? []), jpeg] }));
  };

  const save = async () => {
    if (!v?.chipType) throw new Error('Set up a chip type first.');
    const chipCode = code.trim();
    if (!chipCode) throw new Error('Scan or type the chip ID first.');
    if (result === 'reject' && !reason) throw new Error('Pick a reject reason.');
    const r = await adapter.checkIn({
      chipTypeId: v.chipType.id,
      chipCode,
      result,
      rejectReasonKey: result === 'reject' ? reason : null,
      values: fields.filter((f) => f.type !== 'photo' && values[f.id] != null).map((f) => ({ fieldDefId: f.id as FieldDefId, value: values[f.id] ?? null })),
    });
    saved.current = r;
    // Photos attach to the saved visit. A failed photo must not undo or repeat the check-in.
    try {
      for (const f of fields) {
        for (const [i, jpeg] of (photos[f.id] ?? []).entries()) {
          await adapter.addPhoto({ chipId: r.chipId, jpeg, recordId: r.stepRecordId, fieldDefId: i === 0 ? f.id : undefined });
        }
      }
    } catch (e) {
      toast(`${chipCode} is saved, but the photo was not: ${message(e)}`);
    }
  };

  const afterSave = () => {
    setNewest(saved.current?.chipId ?? null);
    setJustSaved(true);
    clearTimeout(savedTimer.current);
    savedTimer.current = setTimeout(() => setJustSaved(false), SAVED_MS);
    view.reload();
    barcode.current?.focus();
  };

  const checks = fields.filter((f) => f.type === 'passfail');
  const numbers = fields.filter((f) => f.type === 'number');
  const photoFields = fields.filter((f) => f.type === 'photo');
  const others = fields.filter((f) => f.type !== 'passfail' && f.type !== 'number' && f.type !== 'photo');
  const setValue = (f: FieldDef) => (x: FieldValue) => setValues((s) => ({ ...s, [f.id]: x }));
  const p = v?.progress;
  const showForm = !!v?.chipType && (!v.allDone || code.trim() !== '');
  const multiType = (types.data?.length ?? 0) > 1;
  const title = v?.chipType ? `${v.chipType.name} · ${p ? `${p.done} of ${p.total} expected` : 'no expected list'}` : ' ';

  return (
    <Screen title="Check-In" sub={title} back actions={<IconButton icon="scan" label="Scan with camera" onClick={() => void scanWithCamera()} />}>
      <Body>
        {view.status === 'error' && <Caption>{view.error.message}</Caption>}
        {v && !v.chipType && (
          <Panel title="No chip types yet">
            <Caption>Set up a chip type first.</Caption>
          </Panel>
        )}
        {v?.chipType && (
          <Panel>
            {multiType && (
              <div style={{ marginBottom: 'var(--space-3)' }}>
                <Segmented label="Chip type" options={types.data!.map((t) => ({ value: t.id, label: t.name }))} value={v.chipType.id} onChange={(id) => setChipTypeId(id as ChipTypeId)} />
              </div>
            )}
            <Field label="Chip barcode">
              {(id) => (
                <input
                  id={id}
                  ref={barcode}
                  className="in"
                  autoFocus
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  enterKeyHint="next"
                  placeholder="Scan or type chip ID"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  onFocus={(e) => e.currentTarget.select()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void confirmCode(code);
                    }
                  }}
                />
              )}
            </Field>
            <div style={statusLine}>
              <span style={{ color: typing ? 'var(--ink-muted)' : 'var(--cyan)' }}>{typing ? '○ SCANNER PAUSED' : '● USB SCANNER READY'}</span>
              <button type="button" style={linkButton} onClick={() => void importList()}>
                IMPORT EXPECTED LIST
              </button>
            </div>
            {p && (
              <div style={{ marginTop: 'var(--space-2h)' }}>
                <Track value={p.total ? p.done / p.total : 0} />
              </div>
            )}
          </Panel>
        )}

        {showForm && (
          <>
            {checks.length > 0 && (
              <Panel
                title={`${code.trim() || 'Chip'} · checks`}
                delay={1}
                right={<Chip label="Set every check to OK" onClick={() => setValues((s) => ({ ...s, ...Object.fromEntries(checks.map((f) => [f.id, 'pass'])) }))}>ALL OK</Chip>}
              >
                {checks.map((f) => (
                  <div key={f.id} style={checkRow}>
                    <span>{f.label}</span>
                    <div style={{ width: 'calc(3 * var(--touch-min))', flexShrink: 0 }}>
                      <PassFail label={f.label} value={toUiValue(f, values[f.id] ?? null) as PassFailValue | null} onChange={(x) => setValue(f)(fromUiValue(f, x))} />
                    </div>
                  </div>
                ))}
              </Panel>
            )}
            {numbers.length + photoFields.length + others.length > 0 && (
              <Panel title="Pre-measure" delay={2}>
                <div ref={measure} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2h)' }} onFocus={(e) => setTyping(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)} onBlur={() => setTyping(false)}>
                  {numbers.length > 0 && <div className="grid2">{numbers.map((f) => renderDataField(f, values[f.id] ?? null, setValue(f)))}</div>}
                  {photoFields.length + others.length > 0 && (
                    <div style={{ display: 'grid', gridTemplateColumns: photoFields.length ? 'calc(2 * var(--touch-min)) minmax(0, 1fr)' : 'minmax(0, 1fr)', gap: 'var(--space-2h)' }}>
                      {photoFields.length > 0 && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
                          {photoFields.map((f) => {
                            const n = photos[f.id]?.length ?? 0;
                            return (
                              <Photo
                                key={f.id}
                                label={n ? `${n} PHOTO${n === 1 ? '' : 'S'} · +` : `+ ${f.label.toUpperCase()}`}
                                onClick={() => {
                                  photoField.current = f;
                                  fileInput.current?.click();
                                }}
                              />
                            );
                          })}
                        </div>
                      )}
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2h)' }}>{others.map((f) => renderDataField(f, values[f.id] ?? null, setValue(f)))}</div>
                    </div>
                  )}
                </div>
                <input
                  ref={fileInput}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  hidden
                  onChange={(e) => {
                    void onPhoto(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </Panel>
            )}
            <Panel title="Result" delay={3}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
                <Segmented label="Result" options={RESULTS} value={result} onChange={setResult} />
                {result === 'reject' &&
                  (v!.rejectReasons.length ? (
                    <div className="pop">
                      <span className="lb">Reject reason</span>
                      <ChipGroup label="Reject reason" options={v!.rejectReasons.map((r) => ({ value: r.key, label: r.label, tone: 'fail' as const }))} value={reason} onChange={setReason} />
                    </div>
                  ) : (
                    <Caption>This setup has no reject reasons yet.</Caption>
                  ))}
                <SaveButton onSave={save} onDone={afterSave}>
                  {justSaved ? 'SAVED ✓ · SCAN NEXT' : 'SAVE · NEXT CHIP'}
                </SaveButton>
              </div>
            </Panel>
          </>
        )}

        {v?.chipType && v.allDone && !code.trim() && (
          <Panel title="All expected chips checked in" className="pop">
            <Caption>Accepted chips are waiting to mount. Import another expected list, or scan a chip.</Caption>
            <div style={{ marginTop: 'var(--space-2h)' }}>
              <Button full onClick={() => nav.push('Mount')}>
                GO TO MOUNT
              </Button>
            </div>
          </Panel>
        )}

        {v?.chipType && (
          <Panel title={`This session · ${v.session.length}`} delay={4}>
            {v.session.length === 0 ? (
              <Caption>No chips checked in today.</Caption>
            ) : (
              <div>
                {v.session.map((r, i) => (
                  <Row key={`${r.chipId}-${r.at}`} title={r.chipCode} sub={sessionSub(r)} isNew={i === 0 && r.chipId === newest} right={<Badge status={r.result === 'accepted' ? 'ACCEPTED' : 'REJECTED'} />} />
                ))}
              </div>
            )}
          </Panel>
        )}
      </Body>
    </Screen>
  );
}
