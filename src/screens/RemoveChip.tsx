import { useEffect, useRef, useState } from 'react';
import { useApp } from '../app/AppContext';
import { useNav } from '../app/nav';
import type { SheetProps } from '../app/screens';
import { useView } from '../app/useView';
import type { RemoveChipResult, RemoveOutcome, RunId } from '../data';
import { Button, ChipGroup, Field, Hint, Photo, SaveButton, Sheet, TextInput, formatUm, useToast } from '../ui';
import './run.css';

const OUTCOMES: readonly { value: RemoveOutcome; label: string; desc: string }[] = [
  { value: 'stand_by', label: 'STAND BY', desc: 'Reached the square early' },
  { value: 'rework', label: 'REWORK', desc: 'Fixable · back to the queue, same ID' },
  { value: 'fail', label: 'FAIL', desc: 'Done for good' },
];
const DONE_TEXT: Record<RemoveOutcome, string> = {
  stand_by: 'on stand by for Final inspection',
  rework: 'back in the rework queue',
  fail: 'marked fail',
};

/** Reloads a screen's view when the sheet over it closes (a chip may have left the fixture). */
export function useReloadAfterSheet(reload: () => void): void {
  const sheet = useNav().state.sheet;
  const prev = useRef(sheet);
  useEffect(() => {
    if (prev.current && !sheet) reload();
    prev.current = sheet;
  }, [sheet, reload]);
}

/** Take a chip off a running fixture: Stand By / Rework / Fail. design: ExitSheet.dc.html · screenshots/09-remove-chip-sheet.png */
export function RemoveChip({ params }: SheetProps<'RemoveChip'>) {
  const nav = useNav();
  const toast = useToast();
  const { adapter } = useApp();
  const runId = params.runId as RunId;
  const v = useView(async (a) => {
    const run = await a.fixtureRunView(runId);
    const setup = await a.getSetup(run.chipType.id);
    return { run, reasons: setup.choiceLists.find((l) => l.purpose === 'fail_reason') ?? null };
  }, [runId]);
  const [outcome, setOutcome] = useState<RemoveOutcome | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [newReason, setNewReason] = useState<string | null>(null);
  const result = useRef<RemoveChipResult | null>(null);

  const run = v.data?.run;
  const slot = run?.slots.find((s) => s.slot === params.slot);
  const list = v.data?.reasons ?? null;
  const needsReason = outcome === 'rework' || outcome === 'fail';
  const unit = run?.readingField?.unit ?? '';
  const sub = run && slot?.chipCode ? [slot.chipCode, run.passCount ? `after pass ${run.passCount}` : 'no passes yet', ...(slot.last != null ? [`${formatUm(slot.last)} ${unit} left`] : [])].join(' · ') : undefined;
  const missing = !slot || slot.state !== 'running' ? `Slot ${params.slot} is not running.` : outcome == null ? 'Pick Stand By, Rework or Fail.' : needsReason && reason == null ? `Pick a reason for ${outcome === 'fail' ? 'Fail' : 'Rework'}.` : null;
  const label = outcome ? `REMOVE · ${OUTCOMES.find((o) => o.value === outcome)!.label}` : 'REMOVE';

  const addReason = async () => {
    const text = newReason?.trim();
    if (!text || !list) return setNewReason(null);
    try {
      const key = await adapter.addChoiceItem(list.id, text);
      setReason(key);
      setNewReason(null);
      v.reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Sheet
      title={`Remove slot ${params.slot}`}
      sub={sub}
      onClose={nav.closeSheet}
      footer={
        <>
          <Button variant="secondary" onClick={nav.closeSheet}>
            CANCEL
          </Button>
          {missing ? (
            <Button dim onClick={() => toast(missing)}>
              {label}
            </Button>
          ) : (
            <SaveButton
              full={false}
              onSave={async () => {
                result.current = await adapter.removeChip({ runId, slot: params.slot, outcome: outcome!, reasonKey: needsReason ? reason : null, note: note.trim() || null });
              }}
              onDone={() => {
                const r = result.current!;
                toast(`${r.chipCode} removed · ${DONE_TEXT[outcome!]}${r.runEnded ? `. Run ended, ${run!.fixtureLabel} is free.` : '.'}`);
                if (r.runEnded) nav.reset([{ screen: 'Home' }, { screen: 'GrindPolish' }]);
                else nav.closeSheet();
              }}
            >
              {label}
            </SaveButton>
          )}
        </>
      }
    >
      {v.status === 'error' && <Hint>{v.error.message}</Hint>}
      <div>
        <span className="lb">Status off the fixture</span>
        <div className="grid3 outs" role="radiogroup" aria-label="Status off the fixture">
          {OUTCOMES.map((o) => (
            <button key={o.value} type="button" role="radio" aria-checked={outcome === o.value} className={outcome === o.value ? 'slot cur' : 'slot'} onClick={() => setOutcome(o.value)}>
              <span className="n">{o.label}</span>
              <span className="d">{o.desc}</span>
            </button>
          ))}
        </div>
      </div>
      {outcome === 'stand_by' && <Hint tone="cyan">Reached the square early. It waits on stand by for Final inspection; the rest keep running.</Hint>}
      {needsReason && list && (
        <div className="pop">
          <span className="lb">Reason · your list</span>
          <div className="chips">
            <ChipGroup label="Reason" options={list.items.filter((i) => !i.hidden).map((i) => ({ value: i.key, label: i.label }))} value={reason} onChange={setReason} />
            {newReason == null && (
              <button type="button" className="chip add" onClick={() => setNewReason('')}>
                + ADD
              </button>
            )}
          </div>
          {newReason != null && (
            <div className="withbtn pop">
              <TextInput value={newReason} onChange={setNewReason} placeholder="New reason" />
              <Button variant="secondary" onClick={addReason}>
                ADD
              </Button>
            </div>
          )}
        </div>
      )}
      {needsReason && !list && <Hint>This chip type has no fail reason list. Add one in Setup.</Hint>}
      <div className="photonote">
        <Photo label="+ PHOTO" onClick={() => slot?.chipId && nav.push('Photo', { chipId: slot.chipId })} />
        <Field label="Note">{(id) => <TextInput id={id} value={note} onChange={setNote} placeholder="Optional" />}</Field>
      </div>
    </Sheet>
  );
}
