import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useApp } from '../app/AppContext';
import { useNav } from '../app/nav';
import type { SyncImportResult, SyncStatus } from '../data';
import { Button, Hint, IconButton, KV, Panel, useToast } from '../ui';
import { when } from './syncText';
import './sync.css';

type ImportShown = { name: string; result: SyncImportResult; gap: SyncStatus['gaps'][number] | null };

interface SyncServices {
  status: SyncStatus | null;
  importFile(): Promise<void>;
  panel: ImportShown | null;
  close(): void;
}

const SyncContext = createContext<SyncServices | null>(null);

export function useSync(): SyncServices {
  const v = useContext(SyncContext);
  if (!v) throw new Error('useSync() outside <SyncProvider>');
  return v;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** What the laptop shows of the phone's files: the open card count, and Import a phone file with its result. */
export function SyncProvider({ children }: { children: ReactNode }) {
  const { adapter, native, dataVersion } = useApp();
  const toast = useToast();
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [panel, setPanel] = useState<ImportShown | null>(null);

  useEffect(() => {
    let live = true;
    adapter.syncStatus().then((s) => live && setStatus(s), () => {});
    return () => {
      live = false;
    };
  }, [adapter, dataVersion]);

  const importFile = useCallback(async () => {
    try {
      const picked = await native.pickSyncFile();
      if (!picked) return;
      const result = await adapter.importSyncFile(picked.bytes);
      const s = await adapter.syncStatus();
      setStatus(s);
      setPanel({ name: picked.name, result, gap: s.gaps.find((g) => g.device === result.deviceId) ?? null });
    } catch (e) {
      toast(message(e));
    }
  }, [adapter, native, toast]);

  const value = useMemo(() => ({ status, importFile, panel, close: () => setPanel(null) }), [status, importFile, panel]);
  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}

/** A side panel over the current screen, under the top bar. Esc or the scrim closes it. */
function Side({ title, sub, onClose, footer, children, label }: { title: string; sub: ReactNode; onClose: () => void; footer: ReactNode; children: ReactNode; label: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return (
    <>
      <button type="button" className="lt-side-scrim" aria-label="Close the side panel" onClick={onClose} />
      <aside className="lt-side" role="dialog" aria-label={label}>
        <div className="lt-side-h">
          <div style={{ flex: 1, minWidth: 0 }}>
            <h3>{title}</h3>
            <div className="sub">{sub}</div>
          </div>
          <IconButton icon="close" label="Close" onClick={onClose} />
        </div>
        <div className="lt-side-b">{children}</div>
        <div className="lt-side-f">{footer}</div>
      </aside>
    </>
  );
}

/** An import's result (board 23), over the current screen. */
export function SyncPanels() {
  const { panel } = useSync();
  return panel ? <ImportPanel p={panel} /> : null;
}

function ImportPanel({ p }: { p: ImportShown }) {
  const nav = useNav();
  const { close, importFile } = useSync();
  const r = p.result;
  const ok = r.result !== 'error';
  const head = { applied: '✓ Imported', 'already imported': '✓ Already imported', held: 'Held · update this laptop', error: 'Not imported' }[r.result];
  return (
    <Side
      title="Import a phone file"
      label="Import a phone file"
      sub={p.name}
      onClose={close}
      footer={
        <>
          <Button variant="secondary" onClick={() => void importFile()}>
            IMPORT ANOTHER…
          </Button>
          <Button
            onClick={() => {
              close();
              nav.goto('home', [{ screen: 'Home' }, { screen: 'SyncCards' }]);
            }}
          >
            OPEN SYNC CARDS
          </Button>
        </>
      }
    >
      <div className="between">
        <span className={ok ? 'done-h' : 'done-h no'}>{head}</span>
        <span className="cap">{when(r.at)}</span>
      </div>
      <div className="steps">
        <div className={ok ? 'st' : 'st no'}>
          <i>{ok ? '✓' : '×'}</i>
          {ok ? 'File checked · whole and readable' : (r.error ?? 'The file could not be read')}
          {r.device && <span className="r">from {r.device}</span>}
        </div>
        {ok && (
          <>
            <div className="st">
              <i>✓</i>Snapshot taken<span className="r">pre-import</span>
            </div>
            <div className="st">
              <i>✓</i>Kept on this laptop · not copied anywhere
            </div>
            <div className="st">
              <i>✓</i>
              {r.result === 'held' ? 'Held until this laptop is updated' : r.result === 'already imported' ? 'Merged before · nothing to do' : 'Merged in one step'}
            </div>
          </>
        )}
      </div>
      {ok && (
        <div className="grid3">
          <div className="stat">
            <div className="big-n">{r.inserted}</div>
            <span className="lb">{r.from != null ? `Rows ${r.from} to ${r.to}` : 'Rows'}</span>
          </div>
          <div className="stat">
            <div className="big-n">+{r.newCards}</div>
            <span className="lb">{r.newCards === 1 ? 'New sync card' : 'New sync cards'}</span>
          </div>
          <div className="stat">
            <div className="big-n">{r.waiting}</div>
            <span className="lb">Rows waiting</span>
          </div>
        </div>
      )}
      {p.gap && (
        <Hint>
          Still missing from {p.gap.label}: rows {p.gap.from} to {p.gap.to}. Nothing waits on them. On the phone, <b>Export everything</b> and import that file to fill the gap.
        </Hint>
      )}
      <div>
        <span className="lb">Other results</span>
        <KV k="Already imported" v={<span className="cap">Nothing to do</span>} />
        <KV k="Needs a newer app" v={<span className="cap">Held · Update this laptop</span>} />
        <KV k="Can’t be merged" v={<span className="cap">Nothing changed · error shown</span>} />
      </div>
    </Side>
  );
}

/** Home: the open card count at the end of the middle column (board 15). */
export function HomeSyncCards() {
  const nav = useNav();
  const { status } = useSync();
  const n = status?.cards ?? 0;
  if (!n) return null;
  return (
    <Panel>
      <button type="button" className="lt-cards-row" onClick={() => nav.goto('home', [{ screen: 'Home' }, { screen: 'SyncCards' }])} data-sync-cards>
        <span className="n">
          <b>{n}</b>
          <small>{n === 1 ? 'CARD' : 'CARDS'}</small>
        </span>
        <span className="grow">
          <span className="t">Sync cards</span>
          <span className="s" style={{ display: 'block' }}>
            Phone and laptop disagree · logging goes on
          </span>
        </span>
        <span className="go" aria-hidden="true">
          →
        </span>
      </button>
    </Panel>
  );
}
