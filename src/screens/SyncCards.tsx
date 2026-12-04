import type { ScreenProps } from '../app/screens';
import { Body, Caption, Panel, Screen } from '../ui';

/** The phone holds only what was logged on it (design section 9), so it never has a sync card to resolve. */
export function SyncCards(_props: ScreenProps<'SyncCards'>) {
  return (
    <Screen title="Sync cards" sub="Resolved on the laptop" back>
      <Body>
        <Panel>
          <Caption>Sync cards open where the phone and the laptop disagree. The phone only sends files, so cards show and are picked on the laptop.</Caption>
        </Panel>
      </Body>
    </Screen>
  );
}
