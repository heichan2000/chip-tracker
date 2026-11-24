import { useApp } from '../app/AppContext';
import type { ScreenProps } from '../app/screens';
import { Body, Panel, Screen, ToggleRow } from '../ui';

/**
 * Placeholder with the display toggles wired. Build the rest from
 * design/2026-11-23-phone-v1/screens/Settings.dc.html; target screenshots/22-settings.png.
 */
export function Settings(_props: ScreenProps<'Settings'>) {
  const { settings, setSettings } = useApp();
  return (
    <Screen title="Settings" sub="Backup, export, scanner, display" back>
      <Body>
        <Panel title="Display">
          <ToggleRow on={settings.motion} onChange={(motion) => setSettings({ motion })} sub="Off also when the phone asks for reduced motion">
            Motion
          </ToggleRow>
          <ToggleRow on={settings.vibrate} onChange={(vibrate) => setSettings({ vibrate })} sub="Short buzz on save and scan">
            Vibrate
          </ToggleRow>
        </Panel>
      </Body>
    </Screen>
  );
}
