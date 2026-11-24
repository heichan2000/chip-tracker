import { useNav } from '../app/nav';
import type { ScreenProps } from '../app/screens';
import { Body, Panel, Row, Screen } from '../ui';

/** Placeholder. Build from design/2026-11-23-phone-v1/screens/Setup.dc.html; target screenshots/17-setup.png. */
export function Setup(_props: ScreenProps<'Setup'>) {
  const nav = useNav();
  return (
    <Screen title="Setup" sub="Chip types, recipes, tools, settings">
      <Body>
        <Panel title="App">
          <Row title="Settings" sub="Backup, export, scanner, display" onClick={() => nav.push('Settings')} />
          <Row title="First-run preview" sub="What a new install shows" onClick={() => nav.push('FirstRun')} />
        </Panel>
      </Body>
    </Screen>
  );
}
