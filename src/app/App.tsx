import type { DataAdapter, Settings } from '../data';
import type { Native } from '../platform/native';
import { AppProvider } from './AppContext';
import { NavProvider } from './nav';
import { Shell } from './Shell';

export function App({ adapter, native, settings }: { adapter: DataAdapter; native: Native; settings: Settings }) {
  return (
    <AppProvider adapter={adapter} native={native} initialSettings={settings} onSettingsChange={(next) => void adapter.updateSettings(next)}>
      <NavProvider>
        <Shell />
      </NavProvider>
    </AppProvider>
  );
}
