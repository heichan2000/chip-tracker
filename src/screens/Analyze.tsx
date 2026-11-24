import type { ScreenProps } from '../app/screens';
import { Body, Caption, Panel, Screen } from '../ui';

/** Analyze is deferred to v1.1 (design: Analyze.dc.html, screenshots 13*). */
export function Analyze(_props: ScreenProps<'Analyze'>) {
  return (
    <Screen title="Analyze" sub="Pass rate, fail reasons, switch points">
      <Body>
        <Panel title="Coming in v1.1">
          <Caption>Charts are computed from every chip you log. Keep logging pass and fail; the data is already being kept.</Caption>
        </Panel>
      </Body>
    </Screen>
  );
}
