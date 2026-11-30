import { useEffect } from 'react';
import { useNav } from '../app/nav';
import type { ScreenId, ScreenProps } from '../app/screens';
import { useView } from '../app/useView';
import type { HomeView, StepRole } from '../data';
import { Body, Button, Caption, CountLead, DividerLabel, IconButton, Panel, Row, Screen } from '../ui';

const plural = (n: number, one: string, many = `${one}s`) => (n === 1 ? one : many);

/** "2026-11-23" → "Mon Nov 23" (local date, no time zone shift). */
export function dayLabel(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y!, m! - 1, d!).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).replace(',', '');
}

/** What each route step opens and its one-line description. Step names come from the setup. */
export const STEP: Record<StepRole, { screen: ScreenId; sub: (h: HomeView) => string; waiting: string }> = {
  check_in: { screen: 'CheckIn', sub: () => 'Inspect + pre-measure', waiting: 'waiting' },
  mount: { screen: 'Mount', sub: () => 'Accepted · ready for a fixture', waiting: 'waiting' },
  run: {
    screen: 'GrindPolish',
    sub: (h) => (h.fixturesRunning ? `On ${h.fixturesRunning} ${plural(h.fixturesRunning, 'fixture')}${h.nearSwitch ? ` · ${h.nearSwitch} near a film switch` : ''}` : 'Chips on fixtures'),
    waiting: 'on the machine',
  },
  final: { screen: 'FinalInspection', sub: () => 'Off the fixture · final checks', waiting: 'waiting' },
  check_out: { screen: 'FinalInspection', sub: () => 'Passed · log in the company MES, move out', waiting: 'waiting' },
};

/** Home: chips waiting at each route step (handoff §7.1). With no chip type yet, First run takes its place. */
export function Home(_props: ScreenProps<'Home'>) {
  const nav = useNav();
  const view = useView((a) => a.home(), []);
  const noTypes = view.status === 'ready' && view.data.chipTypes === 0;
  useEffect(() => {
    if (noTypes) nav.replace('FirstRun');
  }, [noTypes, nav]);

  const h = view.data;
  const sub = h ? `${dayLabel(h.today)} · ${h.fixturesRunning} ${plural(h.fixturesRunning, 'fixture')} running` : ' ';
  return (
    <Screen title="Home" sub={sub} actions={<IconButton icon="plus" label="Check in chips" onClick={() => nav.push('CheckIn')} />}>
      <Body>
        {view.status === 'error' && (
          <Panel title="Could not load">
            <Caption>{view.error.message}</Caption>
          </Panel>
        )}
        {h && !noTypes && (
          <>
            <Panel title="Waiting for you" right="CHIPS PER STEP · TAP TO START">
              <div>
                {h.steps.map((s) => (
                  <Row
                    key={s.role}
                    lead={<CountLead n={s.count} unit={plural(s.count, 'CHIP')} />}
                    title={s.label}
                    sub={STEP[s.role].sub(h)}
                    zero={s.count === 0}
                    label={`${s.label}: ${s.count} ${plural(s.count, 'chip')} ${STEP[s.role].waiting}`}
                    onClick={() => nav.push(STEP[s.role].screen)}
                  />
                ))}
              </div>
              {h.failedForRework > 0 && (
                <>
                  <DividerLabel>Off the route · only for failed chips</DividerLabel>
                  <Row
                    lead={<CountLead n={h.failedForRework} unit={plural(h.failedForRework, 'CHIP')} />}
                    title="Failed chips"
                    sub="Set for rework · remount when ready"
                    label={`Failed chips set for rework: ${h.failedForRework} ${plural(h.failedForRework, 'chip')}`}
                    onClick={() => nav.push('Mount')}
                  />
                </>
              )}
            </Panel>
            <div className="grid2">
              <Button variant="ghost" onClick={() => nav.push('CheckIn')}>
                + CHECK-IN
              </Button>
              <Button variant="secondary" onClick={() => nav.push('Mount')}>
                MOUNT
              </Button>
            </div>
          </>
        )}
      </Body>
    </Screen>
  );
}
