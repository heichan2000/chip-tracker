import { useRef, useState, type CSSProperties, type MutableRefObject } from 'react';
import { useApp } from '../app/AppContext';
import { useNav } from '../app/nav';
import type { ScreenProps } from '../app/screens';
import { useView } from '../app/useView';
import { clearSlot, newMountDraft, placeChip, selectSlot, waitingNotPlaced, type ChipId, type ChipTypeId, type FixtureView, type MountDraft, type MountView, type RunId, type WaitingChip } from '../data';
import { Badge, Body, Caption, Chip, Hint, IconButton, Panel, Row, SaveButton, Screen, Segmented, formatUm, useToast } from '../ui';
import { useScannerKeys } from './useScannerKeys';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Slot label: "LPDN2-0045" → "#0045" when the code starts with the chip type name. */
const short = (code: string, typeName: string) => (code.toUpperCase().startsWith(`${typeName.toUpperCase()}-`) ? `#${code.slice(typeName.length + 1)}` : code);

function waitingSub(w: WaitingChip): string {
  if (w.reworkCount) return `Rework · ${w.reasonLabel ? w.reasonLabel.toLowerCase() : '—'}`;
  const label = (w.startLabel ?? 'start').toLowerCase();
  return w.start == null ? `${label} —` : `${formatUm(w.start)} ${w.unit ?? ''} ${label}`.replace(/\s+/g, ' ');
}

const selectedBar: CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-2)', marginTop: 'var(--space-2)', padding: 'var(--space-2) var(--space-2h)', background: 'var(--surface-2)', borderLeft: '3px solid var(--amber)', font: 'var(--font-body-sm)' };

/** The mount form for one chip type: fixture, slots, waiting chips, Start run (handoff §7.3). */
function MountForm({ view, preselect, onScan }: { view: MountView; preselect: string | undefined; onScan: MutableRefObject<(code: string) => void> }) {
  const nav = useNav();
  const toast = useToast();
  const { adapter } = useApp();
  const typeName = view.chipType.name;
  const free = view.fixtures.filter((f) => !f.busy);
  const [draft, setDraft] = useState<MountDraft | null>(() => {
    const first = free[0];
    if (!first) return null;
    const d = newMountDraft(first);
    return preselect && view.waiting.some((w) => w.chipId === preselect) ? placeChip(d, preselect as ChipId).draft : d;
  });
  const [note, setNote] = useState('');
  const started = useRef<RunId | null>(null);
  const byId = new Map(view.waiting.map((w) => [w.chipId as string, w]));
  const code = (id: ChipId | null) => (id ? (byId.get(id)?.chipCode ?? id) : '');
  const fixture = draft ? view.fixtures.find((f) => f.id === draft.fixtureId) : undefined;

  const pickFixture = (f: FixtureView) => {
    if (f.busy) return setNote(`${f.label} is on the machine right now.`);
    if (draft?.fixtureId === f.id) return;
    setDraft(newMountDraft(f));
    setNote('');
  };

  const place = (w: WaitingChip) => {
    if (!draft) return setNote(`No free ${typeName} fixture.`);
    try {
      const r = placeChip(draft, w.chipId);
      setDraft(r.draft);
      setNote(r.returned ? `${w.chipCode} in slot ${r.slot}. ${code(r.returned)} is back in the waiting list.` : '');
    } catch (e) {
      setNote(message(e));
    }
  };

  /** USB scanner or camera: the scanned chip goes into the selected slot. */
  const scanned = (c: string) => {
    const w = view.waiting.find((x) => x.chipCode.toLowerCase() === c.trim().toLowerCase());
    if (w) place(w);
    else toast(`${c} is not waiting to mount on a ${typeName} fixture.`);
  };
  onScan.current = scanned;
  useScannerKeys(scanned);

  if (!draft || !fixture) {
    return (
      <Panel title="Fixture">
        <Caption>{view.fixtures.length ? `Every ${typeName} fixture is on the machine right now. Finish a run to free one.` : `No ${typeName} fixtures in the setup.`}</Caption>
      </Panel>
    );
  }

  const t = draft.target;
  const filled = draft.slots.filter(Boolean).length;
  const total = draft.slots.length;
  const sel = t >= 0 ? draft.slots[t] ?? null : null;
  const waiting = waitingNotPlaced(view.waiting, draft);
  const prompt =
    t < 0
      ? `All ${total} slots filled. Start the run, or tap a slot to change it.`
      : sel
        ? `Slot ${t + 1} holds ${short(code(sel), typeName)}. Tap a waiting chip to swap it in; ${short(code(sel), typeName)} goes back to waiting.`
        : `Scan a chip or tap one below to place it in slot ${t + 1}.`;

  return (
    <>
      <Panel>
        <span className="lb">Fixture</span>
        <div className="seg">
          {view.fixtures.map((f) => (
            <Chip key={f.id} on={draft.fixtureId === f.id} off={f.busy} label={f.busy ? `${f.label}, on the machine` : f.label} onClick={() => pickFixture(f)}>
              {f.busy ? `${f.label} · BUSY` : f.label}
            </Chip>
          ))}
        </div>
        <p className="cap" style={{ marginTop: 'var(--space-2)' }}>
          {plural(fixture.slots, 'slot')} · used {plural(fixture.runs, 'run')}
        </p>
      </Panel>
      <Panel title={`Slots · ${filled} of ${total}`} delay={1}>
        <div className="slots" style={{ gridTemplateColumns: `repeat(${total <= 6 ? 3 : 4}, minmax(0, 1fr))` }}>
          {draft.slots.map((id, i) => (
            <button
              key={i}
              type="button"
              className={['slot', i === t ? 'cur' : '', id ? 'done' : 'empty'].join(' ')}
              aria-label={`Slot ${i + 1}${id ? `, ${code(id)}` : ', empty'}`}
              aria-pressed={i === t}
              onClick={() => {
                setDraft(selectSlot(draft, i));
                setNote('');
              }}
            >
              <span className="n">SLOT {i + 1}</span>
              <span className="v" style={{ font: 'var(--font-body-sm)' }}>
                {id ? short(code(id), typeName) : i === t ? 'SCAN NOW' : 'empty'}
              </span>
            </button>
          ))}
        </div>
        <div style={{ marginTop: 'var(--space-2h)' }}>
          <Hint tone="cyan">{prompt}</Hint>
        </div>
        {sel && (
          <div className="pop" style={selectedBar}>
            <span>
              Slot {t + 1} · {code(sel)}
            </span>
            <Chip
              onClick={() => {
                const r = clearSlot(draft);
                setDraft(r.draft);
                setNote(r.returned ? `${code(r.returned)} is back in the waiting list.` : '');
              }}
            >
              BACK TO WAITING
            </Chip>
          </div>
        )}
        {note && (
          <p className="cap pop" style={{ marginTop: 'var(--space-2)', color: 'var(--cyan)' }} role="status">
            {note}
          </p>
        )}
      </Panel>
      <Panel title="Waiting · tap to place" delay={2}>
        {waiting.length === 0 ? (
          <Caption>{view.waiting.length ? 'Every waiting chip is placed.' : `Nothing waiting for ${typeName}.`}</Caption>
        ) : (
          <div>
            {waiting.map((w) => (
              <Row key={w.chipId} title={w.chipCode} sub={waitingSub(w)} right={w.reworkCount ? <Badge status="REWORK" count={w.reworkCount} /> : undefined} label={`Place ${w.chipCode}`} onClick={() => place(w)} />
            ))}
          </div>
        )}
      </Panel>
      <SaveButton
        onSave={async () => {
          started.current = (await adapter.startRun({ fixtureId: draft.fixtureId, slots: draft.slots })).runId;
        }}
        onDone={() => {
          // Back from the new run goes to Grind & Polish, not to Mount (handoff §3).
          nav.switchTab('home');
          nav.reset([{ screen: 'Home' }, { screen: 'GrindPolish' }, { screen: 'FixtureRun', params: { runId: started.current! } }]);
        }}
      >
        START RUN · {filled}/{total}
      </SaveButton>
    </>
  );
}

/** Mount: place waiting chips into a free fixture's slots, then start the run. */
export function Mount({ params }: ScreenProps<'Mount'>) {
  const toast = useToast();
  const { native } = useApp();
  const types = useView((a) => a.listChipTypes(), []);
  const preselect = params?.chipId;
  const preType = useView(async (a) => (preselect ? (await a.chipDetail(preselect as ChipId)).chipType.id : null), [preselect]);
  const [picked, setPicked] = useState<ChipTypeId | null>(null);
  const chipTypeId = picked ?? preType.data ?? types.data?.[0]?.id ?? null;
  const view = useView((a) => (chipTypeId ? a.mountView(chipTypeId) : Promise.resolve(null)), [chipTypeId]);
  const onScan = useRef<(code: string) => void>(() => {});

  const scanWithCamera = async () => {
    if (!native.cameraScanAvailable) return toast('Camera scan works on the phone');
    try {
      const c = await native.scanBarcode();
      if (c) onScan.current(c);
    } catch (e) {
      toast(message(e));
    }
  };

  const v = view.data;
  return (
    <Screen title="Mount" sub={v ? `${v.chipType.name} · only ${v.chipType.name} fixtures shown` : ' '} back actions={<IconButton icon="scan" label="Scan with camera" onClick={() => void scanWithCamera()} />}>
      <Body>
        {(types.data?.length ?? 0) > 1 && chipTypeId && (
          <Panel>
            <Segmented label="Chip type" options={types.data!.map((t) => ({ value: t.id, label: t.name }))} value={chipTypeId} onChange={(id) => setPicked(id as ChipTypeId)} />
          </Panel>
        )}
        {view.status === 'error' && <Caption>{view.error.message}</Caption>}
        {types.data?.length === 0 && <Caption>No chip types yet.</Caption>}
        {v && <MountForm key={v.chipType.id} view={v} preselect={preselect} onScan={onScan} />}
      </Body>
    </Screen>
  );
}
