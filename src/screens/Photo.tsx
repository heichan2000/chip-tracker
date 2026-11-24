import type { ScreenProps } from '../app/screens';
import { Body, Caption, Panel, Screen } from '../ui';

/** Placeholder. Build from design/2026-11-23-phone-v1/screens/Photo.dc.html; target screenshots/15-photo.png. */
export function Photo(_props: ScreenProps<'Photo'>) {
  return (
    <Screen title="Photo" back={'close'} flat>
      <Body>
        <Panel title="Not built yet">
          <Caption>Screen placeholder. Design: Photo.dc.html.</Caption>
        </Panel>
      </Body>
    </Screen>
  );
}
