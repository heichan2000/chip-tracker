import type { ScreenProps } from '../app/screens';
import { Body, Caption, Panel, Screen } from '../ui';

/** Placeholder. Build from design/2026-11-23-phone-v1/screens/FixtureRun.dc.html (pass view); target screenshots/05b-fixture-run-pass-view.png. */
export function PassView(_props: ScreenProps<'PassView'>) {
  return (
    <Screen title="Pass" back>
      <Body>
        <Panel title="Not built yet">
          <Caption>Screen placeholder. Design: FixtureRun.dc.html (pass view).</Caption>
        </Panel>
      </Body>
    </Screen>
  );
}
