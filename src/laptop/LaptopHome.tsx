import { useEffect } from 'react';
import { useNav } from '../app/nav';
import type { EntryInit } from '../app/navState';
import type { ScreenProps } from '../app/screens';
import { useView } from '../app/useView';
import { Button, Caption, CountLead, DividerLabel, Hint, Panel, Row } from '../ui';
import { FixtureCard } from '../screens/GrindPolish';
import { STEP, dayLabel } from '../screens/Home';
import { LaptopBar } from './parts';
import { ExcelBanner } from './ExcelFile';
import { HomeSyncCards, SyncBanner } from './sync';
import './home.css';

const plural = (n: number, one: string, many = `${one}s`) => (n === 1 ? one : many);

/** Home: chips waiting per step and what is on the machine. design: laptop-v1 board 03 (Today's activity: not built yet). */
export function LaptopHome(_props: ScreenProps<'Home'>) {
  const nav = useNav();
  const view = useView(async (a) => ({ home: await a.home(), runs: await a.grindPolishView() }), []);
  const noTypes = view.status === 'ready' && view.data.home.chipTypes === 0;
  useEffect(() => {
    if (noTypes) nav.replace('FirstRun');
  }, [noTypes, nav]);
  const h = view.data?.home;
  const g = view.data?.runs;
  const open = (e: EntryInit[]) => nav.goto('home', [{ screen: 'Home' }, ...e]);

  return (
    <>
      <LaptopBar title="Home" sub={h ? `${dayLabel(h.today)} · ${h.fixturesRunning} ${plural(h.fixturesRunning, 'fixture')} running` : ' '} />
      <SyncBanner />
      <ExcelBanner />
      <div className="lt-body lt-home">
        {view.status === 'error' && <Hint>{view.error.message}</Hint>}
        {h && !noTypes && (
          <div className="lt-col">
            <Panel title="Waiting for you" right="CHIPS PER STEP">
              {h.steps.map((s) => (
                <Row
                  key={s.role}
                  lead={<CountLead n={s.count} unit={plural(s.count, 'CHIP')} />}
                  title={s.label}
                  sub={STEP[s.role].sub(h)}
                  zero={s.count === 0}
                  label={`${s.label}: ${s.count} ${plural(s.count, 'chip')} ${STEP[s.role].waiting}`}
                  onClick={() => open([{ screen: STEP[s.role].screen } as EntryInit])}
                />
              ))}
              {h.failedForRework > 0 && (
                <>
                  <DividerLabel>Off the route · only for failed chips</DividerLabel>
                  <Row
                    lead={<CountLead n={h.failedForRework} unit={plural(h.failedForRework, 'CHIP')} />}
                    title="Failed chips"
                    sub="Set for rework · remount when ready"
                    label={`Failed chips set for rework: ${h.failedForRework} ${plural(h.failedForRework, 'chip')}`}
                    onClick={() => open([{ screen: 'Mount' }])}
                  />
                </>
              )}
            </Panel>
            <div className="grid2">
              <Button variant="ghost" onClick={() => open([{ screen: 'CheckIn' }])}>
                + CHECK-IN
              </Button>
              <Button variant="secondary" onClick={() => open([{ screen: 'Mount' }])}>
                MOUNT
              </Button>
            </div>
          </div>
        )}
        {g && !noTypes && (
          <div className="lt-col">
            <Panel title="On the machine" right={`${g.runs.length} RUNNING`} className="grow">
              <div className="scroll">
                {g.runs.length ? (
                  g.runs.map((r) => <FixtureCard key={r.runId} r={r} onOpen={() => open([{ screen: 'GrindPolish' }, { screen: 'FixtureRun', params: { runId: r.runId } }])} />)
                ) : (
                  <Caption>No fixtures running. Mount chips to start one.</Caption>
                )}
              </div>
              <div className="mt">
                <Button variant="ghost" onClick={() => open([{ screen: 'Mount' }])}>
                  + MOUNT A FIXTURE
                </Button>
              </div>
            </Panel>
            <HomeSyncCards />
          </div>
        )}
      </div>
    </>
  );
}
