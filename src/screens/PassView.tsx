import { useEffect, useRef, useState } from 'react';
import { useApp } from '../app/AppContext';
import type { ScreenProps } from '../app/screens';
import { useView } from '../app/useView';
import { formatDuration, type CorrectionInput, type FieldDef, type FieldValueView, type PassId, type PassReadingRow, type PassView as PassViewModel } from '../data';
import { Body, Button, Caption, Field, Hint, KV, Keypad, MuText, NumberInput, Panel, Readout, Row, SaveButton, Screen, formatUm, parseNum, useToast } from '../ui';
import { parseDuration, shortCode, whenText } from './runText';
import './run.css';

/** One logged pass: readings with removal, fixes on the keypad, batch inputs, edit log. design: FixtureRun.dc.html (pass view) · screenshots/05b */
export function PassView({ params }: ScreenProps<'PassView'>) {
  const passId = params.passId as PassId;
  const v = useView(async (a) => {
    const pv = await a.passView(passId);
    const setup = await a.getSetup(pv.chipType.id);
    return { pv, readingField: setup.fields.find((f) => f.binding === 'remaining_um') ?? null };
  }, [passId]);
  return v.data ? (
    <Pass pv={v.data.pv} readingField={v.data.readingField} reload={v.reload} />
  ) : (
    <Screen title="Pass" back>
      <Body>{v.status === 'error' && <Hint>{v.error.message}</Hint>}</Body>
    </Screen>
  );
}

const isDuration = (f: FieldDef) => f.binding === 'duration';
const editText = (fv: FieldValueView) => (typeof fv.value !== 'number' ? '' : isDuration(fv.field) ? formatDuration(fv.value) : String(fv.value));

function Pass({ pv, readingField, reload }: { pv: PassViewModel; readingField: FieldDef | null; reload: () => void }) {
  const toast = useToast();
  const { adapter } = useApp();
  const unit = readingField?.unit ?? '';
  const [fixing, setFixing] = useState<PassReadingRow | null>(null);
  const [entry, setEntry] = useState('');
  const fixRef = useRef<HTMLDivElement>(null);
  const editable = pv.batch.filter((b) => b.field.type === 'number');
  const [batchText, setBatchText] = useState<Record<string, string>>(() => Object.fromEntries(editable.map((b) => [b.field.id, editText(b)])));

  useEffect(() => {
    if (fixing) fixRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [fixing]);

  const num = parseNum(entry);
  const fixNote = num == null ? 'Type the corrected reading' : fixing?.previous != null ? `Removed this pass becomes ${formatUm(fixing.previous - num)} ${unit}` : 'No earlier reading on this slot';

  const saveFix = async () => {
    if (!fixing) return;
    if (num == null) throw new Error('Type the corrected reading.');
    if (num === fixing.value) throw new Error('No change.');
    if (!fixing.readingFieldId) throw new Error('This setup has no reading field.');
    await adapter.correctValues([{ recordId: fixing.recordId, fieldDefId: fixing.readingFieldId, value: num }]);
  };

  const saveBatch = async () => {
    const edits: CorrectionInput[] = [];
    for (const b of editable) {
      const text = batchText[b.field.id] ?? '';
      const next = isDuration(b.field) ? parseDuration(text) : parseNum(text);
      if (text.trim() !== '' && next == null) return toast(`${b.field.label}: ${isDuration(b.field) ? 'type m:ss, e.g. 3:00' : 'type a number'}.`);
      if (next !== b.value) edits.push({ recordId: b.recordId, fieldDefId: b.field.id, value: next });
    }
    if (!edits.length) return toast('No change.');
    try {
      const r = await adapter.correctValues(edits);
      toast(`Pass ${pv.passNo} ${r.edits.map((e) => e.fieldLabel.toLowerCase()).join(' and ')} updated.`);
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Screen title={`Pass ${pv.passNo}`} sub={`${pv.fixtureLabel} · ${pv.phaseLabel} · ${pv.readings.length} ${pv.readings.length === 1 ? 'reading' : 'readings'}${pv.edited ? ' · edited' : ''}`} back>
      <Body>
        <Panel title={`Readings · ${readingField?.label ?? 'µm left to square'}`} right="TAP TO FIX">
          {pv.readings.map((r) => (
            <Row
              key={r.recordId}
              title={`Slot ${r.slot} · ${shortCode(r.chipCode)}`}
              sub={r.removal != null ? `Removed ${formatUm(r.removal)} ${unit} this pass` : 'No earlier reading'}
              right={<span className="rv">{formatUm(r.value)}</span>}
              label={`Fix slot ${r.slot}, ${formatUm(r.value)}`}
              onClick={() => {
                setFixing(r);
                setEntry(r.value != null ? String(r.value) : '');
              }}
            />
          ))}
          <KV k="Average removed this pass" v={<span className="cy">{pv.avgRemoval != null ? `${formatUm(pv.avgRemoval)} ${unit}` : '—'}</span>} />
        </Panel>

        {fixing && (
          <div ref={fixRef}>
            <Panel className="pop entry">
              <div className="enh">
                <b>
                  FIX SLOT {fixing.slot} · {fixing.chipCode}
                </b>
                <span>was {formatUm(fixing.value)}</span>
              </div>
              <Readout value={entry}>
                <MuText>{readingField?.label ?? 'µm left to square'}</MuText>
              </Readout>
              <div className="enote stack-gap">
                <MuText>{fixNote}</MuText>
              </div>
              <Keypad value={entry} onChange={setEntry} />
              <div className="grid2 fixbar fixacts">
                <Button variant="secondary" onClick={() => setFixing(null)}>
                  CANCEL
                </Button>
                <SaveButton
                  full={false}
                  onSave={saveFix}
                  onDone={() => {
                    toast(`Slot ${fixing.slot} corrected ${formatUm(fixing.value)} → ${formatUm(num)} ${unit}. Averages updated.`);
                    setFixing(null);
                    reload();
                  }}
                >
                  SAVE CORRECTION
                </SaveButton>
              </div>
            </Panel>
          </div>
        )}

        <Panel title="Batch inputs" tag="SHARED BY ALL SLOTS" delay={1}>
          <KV k="Film phase" v={<MuText>{pv.phaseLabel}</MuText>} />
          {pv.batch
            .filter((b) => b.field.type !== 'number')
            .map((b) => (
              <KV key={b.field.id} k={b.field.label} v={b.display} />
            ))}
          {editable.length > 0 && (
            <>
              <div className="grid2 fixbar">
                {editable.map((b) => (
                  <Field key={b.field.id} label={isDuration(b.field) ? `${b.field.label} (m:ss)` : b.field.label}>
                    {(id) =>
                      isDuration(b.field) ? (
                        <input id={id} className="in" inputMode="numeric" placeholder="—" value={batchText[b.field.id] ?? ''} onChange={(e) => setBatchText((t) => ({ ...t, [b.field.id]: e.target.value }))} />
                      ) : (
                        <NumberInput id={id} value={parseNum(batchText[b.field.id] ?? '')} placeholder="—" onChange={(x) => setBatchText((t) => ({ ...t, [b.field.id]: x == null ? '' : String(x) }))} />
                      )
                    }
                  </Field>
                ))}
              </div>
              <Button variant="ghost" className="wide" onClick={() => void saveBatch()}>
                SAVE {editable.map((b) => b.field.label.toUpperCase()).join(' & ')}
              </Button>
            </>
          )}
        </Panel>

        <Panel title="Edit log" delay={2}>
          {pv.edits.length ? (
            pv.edits.map((e, i) => (
              <KV
                key={`${e.at}-${e.recordId}-${i}`}
                k={`${e.slot != null ? `Slot ${e.slot}` : e.fieldLabel} · ${whenText(e.at)}`}
                v={
                  <>
                    <span className="mutedtx">{e.oldDisplay}</span> → <span className="am">{e.newDisplay}</span>
                  </>
                }
              />
            ))
          ) : (
            <Caption>No corrections. Every fix is kept here with the old value, so the analysis can be trusted.</Caption>
          )}
        </Panel>
      </Body>
    </Screen>
  );
}
