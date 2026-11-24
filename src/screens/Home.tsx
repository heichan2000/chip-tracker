import { useNav } from '../app/nav';
import type { ScreenProps } from '../app/screens';
import { Body, Button, DividerLabel, IconButton, Panel, Row, Screen } from '../ui';

const today = () => new Date().toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }).replace(',', '');

/**
 * Placeholder with working navigation. Build from design/2026-11-23-phone-v1/screens/Main.dc.html;
 * target screenshots/01-home.png. Counts per step come from the data layer (handoff §7.1).
 */
export function Home(_props: ScreenProps<'Home'>) {
  const nav = useNav();
  return (
    <Screen title="Home" sub={today()} actions={<IconButton icon="plus" label="Check in chips" onClick={() => nav.push('CheckIn')} />}>
      <Body>
        <Panel title="Waiting for you" right="CHIPS PER STEP · TAP TO START">
          <Row title="Check-In" sub="Inspect + pre-measure" onClick={() => nav.push('CheckIn')} />
          <Row title="Mount" sub="Accepted · ready for a fixture" onClick={() => nav.push('Mount')} />
          <Row title="Grind & Polish" sub="Chips on fixtures" onClick={() => nav.push('GrindPolish')} />
          <Row title="Final inspection" sub="Off the fixture · final checks" onClick={() => nav.push('FinalInspection')} />
          <Row title="Check-Out" sub="Passed · log in the company MES, move out" onClick={() => nav.push('FinalInspection')} />
          <DividerLabel>Off the route · only for failed chips</DividerLabel>
          <Row title="Failed chips" sub="Set for rework · remount when ready" onClick={() => nav.push('Mount')} />
        </Panel>
        <div className="grid2">
          <Button variant="ghost" onClick={() => nav.push('CheckIn')}>
            + CHECK-IN
          </Button>
          <Button variant="secondary" onClick={() => nav.push('Mount')}>
            MOUNT
          </Button>
        </div>
      </Body>
    </Screen>
  );
}
