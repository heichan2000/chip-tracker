import type { DataAdapter, Settings } from '../data';
import { LaptopShell } from '../laptop/LaptopShell';
import type { Native } from '../platform/native';
import { AppProvider } from './AppContext';
import { ExcelAuto } from './excelAuto';
import { useIsLaptop } from './layout';
import { NavProvider } from './nav';
import { OperatorProvider } from './operator';
import { Shell } from './Shell';

export function App({ adapter, native, settings }: { adapter: DataAdapter; native: Native; settings: Settings }) {
  return (
    <AppProvider adapter={adapter} native={native} initialSettings={settings} onSettingsChange={(next) => void adapter.updateSettings(next)}>
      <ExcelAuto />
      <OperatorProvider>
        <NavProvider>
          <Layout />
        </NavProvider>
      </OperatorProvider>
    </AppProvider>
  );
}

/** One app, one adapter: the window width picks the frame. */
function Layout() {
  return useIsLaptop() ? <LaptopShell /> : <Shell />;
}
