import type { ScreenProps } from '../app/screens';
import { Body, Caption, Panel, Screen } from '../ui';

/** Placeholder. Build from design/2026-11-23-phone-v1/screens/FirstRun.dc.html; target screenshots/16-first-run.png. */
export function FirstRun(_props: ScreenProps<'FirstRun'>) {
  return (
    <Screen title="Chip Tracker" back>
      <Body>
        <Panel title="Not built yet">
          <Caption>Screen placeholder. Design: FirstRun.dc.html.</Caption>
        </Panel>
      </Body>
    </Screen>
  );
}
