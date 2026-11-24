import type { ScreenProps } from '../app/screens';
import { Body, Caption, Panel, Screen } from '../ui';

/** Placeholder. Build from design/2026-11-23-phone-v1/screens/Scan.dc.html; target screenshots/14-scan.png. */
export function Scan(_props: ScreenProps<'Scan'>) {
  return (
    <Screen title="Scan" back={'close'} flat>
      <Body>
        <Panel title="Not built yet">
          <Caption>Screen placeholder. Design: Scan.dc.html.</Caption>
        </Panel>
      </Body>
    </Screen>
  );
}
