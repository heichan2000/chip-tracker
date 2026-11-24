import { AppProvider } from './AppContext';
import { NavProvider } from './nav';
import { Shell } from './Shell';

/** Root. The integration step passes the real adapter, native services and saved settings here. */
export function App() {
  return (
    <AppProvider>
      <NavProvider>
        <Shell />
      </NavProvider>
    </AppProvider>
  );
}
