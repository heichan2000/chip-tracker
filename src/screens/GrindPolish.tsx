import { useNav } from '../app/nav';
import type { ScreenProps } from '../app/screens';
import { useView } from '../app/useView';
import type { RunCard, SlotState } from '../data';
import { Body, Button, Caption, Hint, IconButton, MiniSlots, MuText, Panel, Screen, type MiniCell } from '../ui';
import './run.css';

const MINI: Record<SlotState, MiniCell> = { running: 'r', stand_by: 'p', rework: 'w', fail: 'f', unmounted: null, empty: null };
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function cardLine(r: RunCard): string {
  const p = r.phase;
  const mode = p?.isPolish ? (p.oneAtATime ? ' one at a time' : ' batch polish') : '';
  const parts = [r.chipType.name, p ? p.label + mode : 'no film phase', r.passes ? `pass ${r.passes} done` : 'no passes yet'];
  if (r.recipe) parts.push(`recipe ${r.recipe.label}`);
  return parts.join(' · ');
}

export function FixtureCard({ r, onOpen }: { r: RunCard; onOpen: () => void }) {
  const tags = [
    ['r', 'RUNNING', r.counts.running],
    ['p', 'STAND BY', r.counts.standBy],
    ['w', 'REWORK', r.counts.rework],
    ['f', 'FAIL', r.counts.fail],
  ] as const;
  return (
    <button type="button" className="fxcard" onClick={onOpen} aria-label={`${r.fixtureLabel}: ${r.counts.running} running${r.nearSwitch ? `, ${r.nearSwitch} near switch` : ''}`}>
      <span className="hd">
        <span className="id">{r.fixtureLabel}</span>
        {r.phase && (
          <span className="res run">
            <MuText>{`${r.phase.isPolish ? 'POLISH' : 'GRIND'} · ${r.phase.label}`}</MuText>
          </span>
        )}
      </span>
      <span className="ln">
        <MuText>{cardLine(r)}</MuText>
      </span>
      <MiniSlots cells={r.slots.map((s) => MINI[s.state])} label={`${r.slots.length} slots`} />
      <span className="sts">
        {tags.map(([cls, label, n]) => (
          <span key={cls} className={n ? cls : `${cls} zero`}>
            <i />
            {label} <b>{n}</b>
          </span>
        ))}
      </span>
      <span className="lk">
        {r.nearSwitch ? `${r.nearSwitch} near switch →` : 'open →'}
      </span>
    </button>
  );
}

/** Every fixture on the machine, one card each. design: GrindPolish.dc.html · screenshots/04-grind-polish.png */
export function GrindPolish(_props: ScreenProps<'GrindPolish'>) {
  const nav = useNav();
  const v = useView((a) => a.grindPolishView(), []);
  const d = v.data;
  const sub = d ? `${plural(d.runs.length, 'fixture', 'fixtures')} on the machine · ${plural(d.chipsOnMachine, 'chip', 'chips')}` : undefined;
  const hint = !d
    ? null
    : !d.runs.length
      ? 'Mount a fixture to start grinding.'
      : d.nearSwitch
        ? `${plural(d.nearSwitch, 'chip is', 'chips are')} near a film switch. Open the fixture to log the next pass.`
        : 'Open a fixture to log a pass, switch film or remove a chip.';
  return (
    <Screen title="Grind & Polish" sub={sub} back actions={<IconButton icon="scan" label="Scan a chip" onClick={() => nav.push('Scan')} />}>
      <Body>
        {v.status === 'error' && <Hint>{v.error.message}</Hint>}
        {d && (
          <Panel title="On the machine">
            {d.runs.length ? (
              d.runs.map((r) => <FixtureCard key={r.runId} r={r} onOpen={() => nav.push('FixtureRun', { runId: r.runId })} />)
            ) : (
              <Caption>No runs. Every fixture is free.</Caption>
            )}
          </Panel>
        )}
        {hint && <Hint>{hint}</Hint>}
        {d && (
          <Button variant="ghost" onClick={() => nav.push('Mount')}>
            {d.runs.length ? '+ MOUNT ANOTHER FIXTURE' : '+ MOUNT A FIXTURE'}
          </Button>
        )}
      </Body>
    </Screen>
  );
}
