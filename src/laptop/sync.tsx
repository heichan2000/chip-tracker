import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useApp } from '../app/AppContext';
import { useNav } from '../app/nav';
import type { EntryInit } from '../app/navState';
import { startSyncPoll } from '../app/syncPoll';
import type { SyncImportResult, SyncStatus } from '../data';
import { Button, Caption, Hint, IconButton, KV, MuText, Panel, useToast } from '../ui';
import { plural, syncLine, when } from './syncText';
import './sync.css';

type SidePanel = { kind: 'status' } | { kind: 'import'; name: string; result: SyncImportResult; gap: SyncStatus['gaps'][number] | null };

interface SyncServices {
  status: SyncStatus | null;
  /** Manual syncs finished (Sync now, F5): the e2e waits on it. */
  runs: number;
  syncNow(): Promise<void>;
  importFile(): Promise<void>;
  panel: SidePanel | null;
  openStatus(): void;
  close(): void;
}

const SyncContext = createContext<SyncServices | null>(null);

export function useSync(): SyncServices {
  const v = useContext(SyncContext);
  if (!v) throw new Error('useSync() outside <SyncProvider>');
  return v;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * The laptop's sync loop and what the frame shows of it: Sync now (F5, the button, and every 30 s in front
 * or 2 min behind), the status the top bar sums up, and the side panels for status and imports.
 */
export function SyncProvider({ children }: { children: ReactNode }) {
  const { adapter, native, dataVersion } = useApp();
  const toast = useToast();
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [panel, setPanel] = useState<SidePanel | null>(null);
  const [runs, setRuns] = useState(0);

  useEffect(() => {
    let live = true;
    adapter.syncStatus().then((s) => live && setStatus(s), () => {});
    return () => {
      live = false;
    };
  }, [adapter, dataVersion]);

  // On start, then on the poll: publish and read. Each run bumps dataVersion, which reloads the status.
  useEffect(() => {
    void adapter.syncNow().catch(() => {});
    return startSyncPoll(() => adapter.syncNow(), () => document.hasFocus());
  }, [adapter]);

  const syncNow = useCallback(async () => {
    try {
      setStatus(await adapter.syncNow());
    } catch (e) {
      toast(message(e));
    } finally {
      setRuns((n) => n + 1);
    }
  }, [adapter, toast]);

  const importFile = useCallback(async () => {
    try {
      const picked = await native.pickSyncFile();
      if (!picked) return;
      const result = await adapter.importSyncFile(picked.bytes);
      const s = await adapter.syncStatus();
      setStatus(s);
      setPanel({ kind: 'import', name: picked.name, result, gap: s.gaps.find((g) => g.device === result.deviceId) ?? null });
    } catch (e) {
      toast(message(e));
    }
  }, [adapter, native, toast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'F5') return;
      e.preventDefault(); // not a page reload: Sync now, from any screen
      void syncNow();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [syncNow]);

  const value = useMemo(
    () => ({ status, runs, syncNow, importFile, panel, openStatus: () => setPanel({ kind: 'status' }), close: () => setPanel(null) }),
    [status, runs, syncNow, importFile, panel],
  );
  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}

/** The top bar's sync line; it opens Sync status over the current screen (Jin's answer 1). */
export function SyncLine() {
  const { native } = useApp();
  const { status, runs, openStatus } = useSync();
  const line = syncLine(status, native.device === 'browser');
  return (
    <button type="button" className={`lt-status ${line.tone}`} onClick={openStatus} aria-label={`Sync status: ${line.text}`} data-sync-line data-runs={runs}>
      <i aria-hidden="true" />
      {line.text}
    </button>
  );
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

/** Whichever side panel is open: Sync status (board 13) or an import's result (board 23). */
export function SyncPanels() {
  const { panel } = useSync();
  if (!panel) return null;
  return panel.kind === 'status' ? <StatusPanel /> : <ImportPanel p={panel} />;
}

const FOLDER: Record<SyncStatus['folder'], string> = { ok: 'Box folder found', missing: 'Box folder not found', none: 'No Box folder picked' };

function StatusPanel() {
  const { adapter } = useApp();
  const nav = useNav();
  const toast = useToast();
  const { status: s, syncNow, close } = useSync();
  if (!s) return null;
  const others = s.devices.filter((d) => !d.me).length;
  const waitingForBox = s.outbox - s.publishedTo;
  const viaFile = new Set(s.devices.filter((d) => d.via === 'file').map((d) => d.id));
  const aheadMin = Math.round(s.filesAheadMs / 60_000);
  const go = (tab: 'home' | 'setup', entries: EntryInit[]) => {
    close();
    nav.goto(tab, entries);
  };
  const fileRow = (f: SyncStatus['held'][number], tag: ReactNode) => (
    <div className="kv" key={f.path}>
      <span>
        {f.device ? <b className="dev">{f.device}</b> : 'A file'} {f.from != null && <span>rows {f.from} to {f.to}</span>}
      </span>
      {tag}
    </div>
  );
  return (
    <Side
      title="Sync status"
      label="Sync status"
      sub={`${s.deviceLabel} · ${FOLDER[s.folder]} · ${plural(others, 'other device')}`}
      onClose={close}
      footer={
        <>
          <Button variant="secondary" onClick={() => go('setup', [{ screen: 'Setup', params: { tab: 'sync' } }])}>
            SETUP › SYNC
          </Button>
          <Button
            variant="secondary"
            disabled={s.folder !== 'ok'}
            onClick={async () => {
              try {
                await adapter.publishEverything();
                toast('Published everything this laptop holds');
                await syncNow();
              } catch (e) {
                toast(message(e));
              }
            }}
          >
            PUBLISH EVERYTHING I HOLD
          </Button>
        </>
      }
    >
      <div className="grid2">
        <Button onClick={() => void syncNow()} disabled={s.folder === 'none'}>
          SYNC NOW <kbd>F5</kbd>
        </Button>
        <Button variant="secondary" onClick={() => go('home', [{ screen: 'Home' }, { screen: 'SyncCards' }])}>
          {plural(s.cards, 'SYNC CARD')} →
        </Button>
      </div>
      <div>
        <KV k="Last publish" v={when(s.lastPublishAt)} />
        <KV k="Last merge" v={when(s.lastMergeAt)} />
        <KV k="Rows waiting for Box" v={waitingForBox > 0 ? `${waitingForBox} · go out within 30 s` : '0'} />
        <KV k="Rows waiting for earlier rows" v={String(s.parked)} />
      </div>
      <div>
        <span className="lb">Files</span>
        {s.held.map((f) => fileRow(f, <span className="mk card">Update this laptop</span>))}
        {s.waiting.map((f) => fileRow(f, <span className="mk">Waiting for Box</span>))}
        {s.damaged.map((f) => fileRow(f, <span className="mk cf">Can’t be read</span>))}
        {s.errors.map((f) => fileRow(f, <span className="mk cf">Can’t be merged</span>))}
        <KV k="Not sync files · ignored" v={s.ignored ? `${s.ignored} · Box conflict copies` : '0'} />
      </div>
      <div className="stack">
        <span className="lb">Missing rows</span>
        {s.gaps.map((g) => (
          <Hint key={`${g.device}-${g.from}`}>
            Waiting for {g.label} rows {g.from} to {g.to}. {viaFile.has(g.device) ? <><b>Export everything</b> on the phone fills it.</> : <><b>Publish everything I hold</b> on that device fills it.</>}
          </Hint>
        ))}
        {aheadMin >= 5 && <Hint>Another device’s clock is {aheadMin} min ahead of this one.</Hint>}
        {!s.gaps.length && aheadMin < 5 && <Caption>Nothing missing.</Caption>}
      </div>
    </Side>
  );
}

function ImportPanel({ p }: { p: Extract<SidePanel, { kind: 'import' }> }) {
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
            <div className={r.relayed ? 'st' : 'st no'}>
              <i>{r.relayed ? '✓' : '×'}</i>
              {r.relayed ? 'Copied to Box for the other laptops' : 'Not copied to Box: the folder was not found. Import it again once Box is back.'}
              {r.relayed && <span className="r">relay</span>}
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
        <KV k="Already imported" v={<span className="cap">Nothing to do · Box copy checked</span>} />
        <KV k="Needs a newer app" v={<span className="cap">Held · Update this laptop</span>} />
        <KV k="Can’t be merged" v={<span className="cap">Nothing changed · error shown</span>} />
      </div>
    </Side>
  );
}

/** Something only this laptop can fix (board 15): a file that needs a newer app, or a Box folder that is gone. */
export function SyncBanner() {
  const nav = useNav();
  const toast = useToast();
  const { status: s } = useSync();
  if (!s) return null;
  const held = s.held[0];
  if (held)
    return (
      <div className="lt-banner" role="status">
        <b>Update this laptop</b>
        <span className="grow">
          A file from {held.device ?? 'another device'}
          {held.from != null ? ` (rows ${held.from} to ${held.to})` : ''} needs a newer Chip Tracker. Its rows wait; everything else syncs.
        </span>
        <Button variant="secondary" onClick={() => toast('Install the Chip Tracker the other laptops run, then open it again. Nothing is lost meanwhile.')}>
          HOW TO UPDATE
        </Button>
      </div>
    );
  if (s.folder === 'missing')
    return (
      <div className="lt-banner" role="status">
        <b>Box folder not found</b>
        <span className="grow">
          <MuText>{`${s.folderPath ?? 'The Box folder'} can’t be reached. Logging goes on; rows go out when it is back.`}</MuText>
        </span>
        <Button variant="secondary" onClick={() => nav.goto('setup', [{ screen: 'Setup', params: { tab: 'sync' } }])}>
          SETUP › SYNC
        </Button>
      </div>
    );
  return null;
}

/** Home: the open card count at the end of the middle column (board 15). Every operator sees it (Jin's answer 3). */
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
            Two devices disagree · logging goes on
          </span>
        </span>
        <span className="go" aria-hidden="true">
          →
        </span>
      </button>
    </Panel>
  );
}
