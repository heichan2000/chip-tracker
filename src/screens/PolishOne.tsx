import { useEffect, useRef, useState } from 'react';
import { fromUiValue, toFieldDefLike, toInputs, toUiValue } from '../app/fieldDef';
import { useNav } from '../app/nav';
import type { ScreenProps } from '../app/screens';
import { useView } from '../app/useView';
import { formatDuration, type FieldDef, type FieldValue, type PolishView, type RunId, type ToolsView } from '../data';
import { useApp } from '../app/AppContext';
import { Body, Button, Caption, IconButton, Panel, renderField, SaveButton, Screen } from '../ui';
import { FilmField } from './FilmField';
import './finish.css';

const STATE_WORD = { done: 'DONE', now: 'NOW', stand_by: 'STAND BY' } as const;
const STATE_CLASS = { done: 'slot done', now: 'slot cur', stand_by: 'slot empty' } as const;

/** One-at-a-time polish (handoff §7.9): one chip on the film, the others on Stand By, Done · next. */
export function PolishOne({ params }: ScreenProps<'PolishOne'>) {
  const runId = params.runId as RunId;
  const nav = useNav();
  const view = useView((a) => Promise.all([a.polishView(runId), a.toolsView()]), [runId]);
  const last = useRef<[PolishView, ToolsView] | undefined>(undefined);
  if (view.data) last.current = view.data;
  const data = view.data ?? last.current;
  /** Chips polished when the last one finished the run (the queue is empty once they are off the fixture). */
  const [completed, setCompleted] = useState<number | null>(null);

  // The Remove sheet changes the run: reload when it closes.
  const sheetOpen = nav.state.sheet != null;
  const wasOpen = useRef(sheetOpen);
  const { reload } = view;
  useEffect(() => {
    if (wasOpen.current && !sheetOpen) reload();
    wasOpen.current = sheetOpen;
  }, [sheetOpen, reload]);

  if (view.status === 'error') return <Message title="Polish" heading="Could not load" text={view.error.message} />;
  if (!data) return <Screen title="Polish" back />;
  const [p, tools] = data;
  const title = `Polish · ${p.phase?.label ?? '—'}`;

  if (!p.finished && !p.phase?.oneAtATime) {
    return (
      <Message
        title={title}
        heading="Not a one-at-a-time phase"
        text={`${p.fixtureLabel} is on ${p.phase?.label ?? 'no phase'}, which polishes as a batch. Log it as a pass from the fixture run, or switch the run to its one-at-a-time polish phase first.`}
      />
    );
  }

  const finished = p.finished || p.current == null;
  const sub = `${p.fixtureLabel} · one at a time · ${finished ? 'done' : `${p.position} of ${p.queue.length}`}`;
  const cur = p.current;

  return (
    <Screen
      title={title}
      sub={sub}
      back
      actions={cur ? <IconButton icon="camera" label="Take a photo" onClick={() => nav.push('Photo', { chipId: cur.chipId, tag: `slot ${cur.slot} · polish` })} /> : undefined}
    >
      <Body>
        {p.queue.length > 0 && (
          <div className="po-queue" role="list" aria-label="Polish queue">
            {p.queue.map((q) => (
              <div key={q.slot} role="listitem" className={STATE_CLASS[q.state]} aria-label={`Slot ${q.slot}, ${q.chipCode}, ${STATE_WORD[q.state]}`}>
                <span className="n">S{q.slot}</span>
                <span className="st">{STATE_WORD[q.state]}</span>
              </div>
            ))}
          </div>
        )}
        {!finished && cur ? (
          <Current
            key={cur.slot}
            view={p}
            tools={tools}
            onToolsChanged={reload}
            onDone={(r) => {
              if (r.finished) setCompleted(p.queue.length);
              reload();
            }}
          />
        ) : (
          <>
            <Panel title="Polish complete" className="pop">
              <Caption>
                {completed != null ? `All ${completed} chips polished. ` : ''}They are in Final inspection and {p.fixtureLabel} is free.
              </Caption>
            </Panel>
            <Button full onClick={() => nav.reset([{ screen: 'Home' }, { screen: 'FinalInspection' }])}>
              UNMOUNT → FINAL INSPECTION
            </Button>
          </>
        )}
      </Body>
    </Screen>
  );
}

function Message({ title, heading, text }: { title: string; heading: string; text: string }) {
  const nav = useNav();
  return (
    <Screen title={title} back>
      <Body>
        <Panel title={heading}>
          <Caption>{text}</Caption>
        </Panel>
        <Button variant="secondary" onClick={nav.back}>
          BACK TO THE FIXTURE RUN
        </Button>
      </Body>
    </Screen>
  );
}

/** Seconds on the polish timer; null until it is started (an unstarted timer logs no time). */
function useTimer() {
  const [secs, setSecs] = useState<number | null>(null);
  const [running, setRunning] = useState(false);
  const base = useRef({ from: 0, acc: 0 });
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setSecs(base.current.acc + Math.floor((Date.now() - base.current.from) / 1000)), 250);
    return () => clearInterval(t);
  }, [running]);
  const toggle = () => {
    if (running) {
      base.current.acc += Math.floor((Date.now() - base.current.from) / 1000);
      setSecs(base.current.acc);
      setRunning(false);
    } else {
      base.current.from = Date.now();
      setSecs((s) => s ?? 0);
      setRunning(true);
    }
  };
  const read = () => (secs == null ? null : running ? base.current.acc + Math.floor((Date.now() - base.current.from) / 1000) : base.current.acc);
  return { secs, running, toggle, read };
}

/** The chip on the film. Keyed by slot, so the next chip starts with a blank timer and checks. */
function Current({ view, tools: toolsView, onToolsChanged, onDone }: { view: PolishView; tools: ToolsView; onToolsChanged: () => void; onDone: (r: { finished: boolean }) => void }) {
  const tools = toolsView.tools;
  const { adapter } = useApp();
  const nav = useNav();
  const cur = view.current!;
  const film = view.filmField;
  const duration = view.durationField;
  const [vals, setVals] = useState<Record<string, FieldValue>>(() => (film && view.film ? { [film.id]: view.film.toolId } : {}));
  const timer = useTimer();
  const result = useRef({ finished: false });

  const set = (def: FieldDef) => (ui: FieldValue) => setVals((s) => ({ ...s, [def.id]: fromUiValue(def, ui) }));
  const field = (def: FieldDef, layout?: 'row') => renderField(toFieldDefLike(def, tools), toUiValue(def, vals[def.id] ?? null), set(def), { layout });
  const batch = view.batchFields.filter((f) => f.id !== duration?.id && f.id !== film?.id);
  const pair = batch.filter((f) => f.type === 'number');
  const rest = batch.filter((f) => f.type !== 'number');

  const save = async () => {
    const secs = timer.read();
    const withTime = duration && secs != null ? { ...vals, [duration.id]: secs } : vals;
    const r = await adapter.polishOne({ runId: view.runId, slot: cur.slot, batch: toInputs(view.batchFields, withTime), values: toInputs(view.chipFields, vals) });
    result.current = { finished: r.finished };
  };

  return (
    <>
      <Panel title="Now polishing">
        <div className="po-slot">SLOT {cur.slot}</div>
        <div className="po-chip">{cur.chipCode} · the others are on stand by</div>
        {duration && (
          <div className="po-timer">
            <span className="big" aria-label={duration.label} role="timer">
              {timer.secs == null ? '0:00' : formatDuration(timer.secs)}
            </span>
            <button type="button" className={timer.running ? 'chip on' : 'chip'} onClick={timer.toggle}>
              {timer.running ? '■ STOP' : '▶ START'}
            </button>
          </div>
        )}
        <div className="po-fields">
          {pair.length > 0 && <div className="grid2">{pair.map((f) => field(f))}</div>}
          {film && (
            <FilmField
              field={film}
              phase={view.phase}
              tools={tools}
              typeName={toolsView.toolTypes.find((t) => t.key === film.toolTypeKey)?.name ?? film.label}
              value={(vals[film.id] as string | null) ?? null}
              onChange={set(film)}
              onAdded={onToolsChanged}
            />
          )}
          {rest.map((f) => field(f))}
        </div>
        {view.chipFields.map((f) => field(f, f.type === 'passfail' ? 'row' : undefined))}
      </Panel>
      <div className="grid2 po-actions">
        <Button variant="secondary" onClick={() => nav.openSheet('RemoveChip', { runId: view.runId, slot: cur.slot })}>
          REMOVE / FAIL
        </Button>
        <SaveButton full={false} onSave={save} onDone={() => onDone(result.current)}>
          DONE · NEXT →
        </SaveButton>
      </div>
    </>
  );
}
