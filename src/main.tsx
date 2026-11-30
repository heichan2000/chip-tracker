import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './ui/fonts/fonts.css';
import './ui/tokens.css';
import './ui/hud.css';
import { App } from './app/App';
import { Gallery } from './app/Gallery';
import { openApp } from './platform';

const params = new URLSearchParams(location.search);
const root = createRoot(document.getElementById('root')!);

if (params.has('gallery')) {
  root.render(<StrictMode><Gallery /></StrictMode>);
} else {
  openApp({ demo: params.get('demo') === 'sync' ? 'sync' : params.has('demo'), tabs: params.has('tabs') }).then(
    async ({ adapter, native }) => {
      const settings = await adapter.getSettings();
      root.render(<StrictMode><App adapter={adapter} native={native} settings={settings} /></StrictMode>);
    },
    (e: unknown) => {
      const pre = document.createElement('pre');
      pre.className = 'boot-error';
      pre.textContent = `Chip Tracker could not open its data.\n\n${e instanceof Error ? e.stack ?? e.message : String(e)}`;
      document.getElementById('root')!.replaceChildren(pre);
    },
  );
}
