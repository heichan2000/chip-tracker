import { useCallback, useEffect, useState } from 'react';
import { version } from '../../package.json';
import { useApp } from '../app/AppContext';
import { useIsLaptop } from '../app/layout';
import { useOperator } from '../app/operator';
import type { ScreenProps } from '../app/screens';
import { useView } from '../app/useView';
import type { ChipTypeId, OperatorId } from '../data';
import { ExcelFile } from '../laptop/ExcelFile';
import { deviceNoun, type SnapshotInfo } from '../platform/native';
import { Body, Button, Caption, Field, Hint, KV, Panel, Row, SaveButton, Screen, Segmented, ToggleRow, useHaptic, useToast } from '../ui';
import { BarcodeInput, formatWhen, localDay } from './lookupParts';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function Settings(_props: ScreenProps<'Settings'>) {
  const { settings, setSettings, native } = useApp();
  const laptop = useIsLaptop() || native.device === 'laptop';
  return (
    <Screen title="Settings" sub={laptop ? 'Backup, export, scanner, display' : 'Sync, backup, export, scanner'} back>
      <Body>
        {!laptop && <PhoneSync />}
        <WhoIsLoggingPanel />
        <Backup />
        {native.workbookAvailable && <ExcelFile />}
        <Excel />
        <Panel title="Scanner" delay={2}>
          <ScannerTest />
          <ToggleRow on={settings.cameraFallback} onChange={(cameraFallback) => setSettings({ cameraFallback })}>
            Camera scan as fallback
          </ToggleRow>
          <ToggleRow on={settings.vibrate} onChange={(vibrate) => setSettings({ vibrate })} sub="Short buzz on save and scan">
            Vibrate on save and scan
          </ToggleRow>
        </Panel>
        <Panel title="Display" delay={3}>
          <ToggleRow on={settings.motion} onChange={(motion) => setSettings({ motion })} sub={`Also off when ${native.device === 'laptop' ? 'Windows' : 'the phone'} asks for reduced motion`}>
            Motion and transitions
          </ToggleRow>
        </Panel>
        <Panel title="Final inspection" delay={3}>
          <ToggleRow on={settings.checkOutNowDefault} onChange={(checkOutNowDefault) => setSettings({ checkOutNowDefault })} sub="Already logged in the company MES when it passes">
            Check out now by default
          </ToggleRow>
        </Panel>
        <Privacy />
        <About />
      </Body>
    </Screen>
  );
}

/**
 * The phone joins the laptops by file (design section 9; sync-v1 board 24, Jin's answer 6: no per-kind
 * breakdown). The export counts only once the file is saved: cancel and the rows stay new.
 */
function PhoneSync() {
  const { adapter, native } = useApp();
  const toast = useToast();
  const status = useView((a) => a.syncStatus(), []);
  const s = status.data;
  const fresh = s ? Math.max(0, s.outbox - s.exportedTo) : 0;
  const exportFile = async (everything: boolean) => {
    try {
      let name = '';
      const r = await adapter.exportSyncFile({ everything, save: (n, bytes) => ((name = n), native.saveSyncFile(n, bytes)) });
      toast(r.saved ? `✓ Saved ${name}` : 'Export cancelled · the rows stay new');
      status.reload();
    } catch (e) {
      toast(message(e));
    }
  };
  return (
    <Panel title="Sync with the laptops" right={<span className="ok">BY FILE</span>}>
      <KV k="Last export" v={s?.lastExportAt ? formatWhen(s.lastExportAt) : '—'} />
      <KV k="New since then" v={<><b className="amb">{fresh}</b> rows</>} />
      <div className="stack mt">
        <Button full onClick={() => void exportFile(false)} disabled={!s || fresh === 0}>
          EXPORT CHANGES · {fresh} ROWS
        </Button>
        <Button variant="secondary" className="wfull" onClick={() => void exportFile(true)} disabled={!s || s.outbox === 0}>
          EXPORT EVERYTHING · {s?.outbox ?? 0} ROWS
        </Button>
      </div>
      <p className="cap mt">Saves a file for a laptop to import in Setup › Sync. Use a USB cable or drive. Export everything when a laptop says rows from this phone are missing.</p>
    </Panel>
  );
}

/** Snapshots on the phone: list, back up, copy out, restore. The browser build has none. */
function useSnapshots() {
  const { native } = useApp();
  const [list, setList] = useState<SnapshotInfo[] | null>(null);
  const reload = useCallback(() => {
    native.listSnapshots().then(
      (s) => setList([...s].sort((a, b) => b.createdAt.localeCompare(a.createdAt))),
      () => setList([]),
    );
  }, [native]);
  useEffect(reload, [reload]);
  return { list, reload };
}

/**
 * Who's logging on this device, and the operators it knows. Every record saved here carries the picked
 * name until someone switches. Hiding takes a name off the picker; its records keep it. design: laptop-v1 board 11.
 */
function WhoIsLoggingPanel() {
  const { adapter } = useApp();
  const toast = useToast();
  const { view, switchOperator } = useOperator();
  const hide = async (id: OperatorId, name: string) => {
    try {
      await adapter.setOperatorHidden(id, true);
      toast(`${name} is off the picker. Their records keep the name.`);
    } catch (e) {
      toast(message(e));
    }
  };
  return (
    <Panel title="Who's logging" right={view ? `${view.list.length} ${view.list.length === 1 ? 'OPERATOR' : 'OPERATORS'} · NAMES, NOT LOGINS` : undefined}>
      <div className="withbtn">
        <div style={{ flex: 1 }}>
          <KV k="Logging as" v={view?.current?.name ?? '—'} />
        </div>
        <Button variant="secondary" onClick={switchOperator}>
          SWITCH
        </Button>
      </div>
      {view?.list.map((o) => (
        <Row
          key={o.id}
          title={o.name}
          sub={o.lastAt ? `Last logged ${formatWhen(o.lastAt)}` : 'Not logged yet'}
          right={
            o.id === view.current?.id ? (
              <span className="cap">NOW</span>
            ) : (
              <button type="button" className="chip" aria-label={`Hide ${o.name}`} onClick={() => void hide(o.id, o.name)}>
                HIDE
              </button>
            )
          }
        />
      ))}
      <div className="mt">
        <Button variant="ghost" onClick={switchOperator}>
          + ADD OPERATOR
        </Button>
      </div>
    </Panel>
  );
}

function Backup() {
  const { native, settings, setSettings } = useApp();
  const toast = useToast();
  const { list, reload } = useSnapshots();
  const [restoring, setRestoring] = useState<'pick' | SnapshotInfo | null>(null);
  const phone = native.kind === 'tauri';
  const newest = list?.[0];

  const copy = async () => {
    if (!newest) return toast('No snapshot yet. Back up first.');
    try {
      toast((await native.exportSnapshot(newest.name)) ? `Copied ${newest.name}` : 'Copy cancelled');
    } catch (e) {
      toast(message(e));
    }
  };

  return (
    <Panel
      title="Backup"
      right={newest ? <span className={newest.integrityOk ? 'ok' : 'ng'}>{newest.integrityOk ? 'INTEGRITY OK' : 'INTEGRITY FAILED'}</span> : undefined}
    >
      <KV k="Last snapshot" v={phone ? (newest ? formatWhen(newest.createdAt) : '—') : 'Phone app only'} />
      <KV k="Snapshots kept" v={phone && list ? String(list.length) : '—'} />
      <ToggleRow on={settings.snapshotOnClose} onChange={(snapshotOnClose) => setSettings({ snapshotOnClose })}>
        Snapshot on close and before changes
      </ToggleRow>
      {phone ? (
        <>
          <div className="mt">
            <SaveButton
              onSave={async () => {
                const s = await native.snapshot('manual');
                if (!s) throw new Error('Snapshot is not available here.');
                if (!s.integrityOk) throw new Error(`${s.name} failed its integrity check.`);
              }}
              onDone={() => {
                toast('Snapshot saved · integrity OK');
                reload();
              }}
            >
              BACK UP NOW
            </SaveButton>
          </div>
          <div className="grid2 mt">
            <Button variant="secondary" onClick={copy}>
              COPY TO…
            </Button>
            <Button variant="secondary" onClick={() => setRestoring(restoring ? null : 'pick')} aria-expanded={!!restoring}>
              RESTORE
            </Button>
          </div>
          {restoring === 'pick' && (
            <div className="mt">
              <Caption>Pick a snapshot to restore, newest first.</Caption>
              {(list ?? []).map((s) => (
                <Row key={s.name} title={formatWhen(s.createdAt)} sub={`${s.reason} · ${(s.bytes / 1e6).toFixed(1)} MB${s.integrityOk ? '' : ' · integrity failed'}`} onClick={() => setRestoring(s)} />
              ))}
              {list?.length === 0 && <Caption>No snapshots yet.</Caption>}
            </div>
          )}
          {restoring && restoring !== 'pick' && <ConfirmRestore s={restoring} onCancel={() => setRestoring(null)} />}
          <Caption>Snapshots are kept on {deviceNoun(native.device)}: the newest 10 plus one per week.</Caption>
        </>
      ) : (
        <div className="mt">
          <Hint tone="cyan">Backups run in the phone app. This browser copy keeps its data in memory and loses it on reload.</Hint>
        </div>
      )}
    </Panel>
  );
}

function ConfirmRestore({ s, onCancel }: { s: SnapshotInfo; onCancel: () => void }) {
  const { native } = useApp();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const restore = async () => {
    setBusy(true);
    try {
      await native.restoreSnapshot(s.name);
      location.reload();
    } catch (e) {
      setBusy(false);
      toast(message(e));
    }
  };
  return (
    <div className="mt stack" role="alertdialog" aria-label="Restore snapshot">
      <Hint>
        Restore the snapshot from {formatWhen(s.createdAt)}? Everything logged after it disappears from the app. The current data is saved as a snapshot first, so you can come back to it.
      </Hint>
      <div className="grid2">
        <Button variant="secondary" onClick={onCancel} disabled={busy}>
          CANCEL
        </Button>
        <Button variant="secondary" onClick={restore} disabled={busy} className="ng">
          {busy ? 'RESTORING…' : 'RESTORE IT'}
        </Button>
      </div>
    </div>
  );
}

function Excel() {
  const { adapter, native } = useApp();
  const toast = useToast();
  const types = useView((a) => a.listChipTypes(), []);
  const [type, setType] = useState<ChipTypeId | null>(null);
  const list = types.data ?? [];
  const chosen = type ?? (list.length === 1 ? list[0]!.id : null);

  const exportAll = async () => {
    try {
      const name = `chip-tracker-${localDay()}.xlsx`;
      toast((await native.exportXlsx(name, await adapter.buildExportSheets())) ? `Saved ${name}` : 'Export cancelled');
    } catch (e) {
      toast(message(e));
    }
  };

  const importList = async () => {
    if (!chosen) return toast(list.length ? 'Pick the chip type first.' : 'Set up a chip type first.');
    try {
      const cells = await native.importXlsxFirstSheet();
      if (!cells) return toast('Import cancelled');
      const r = await adapter.importExpectedList(chosen, cells, `Expected list ${localDay()}`);
      const skipped = r.skippedBlank + r.skippedDuplicate;
      toast(`${r.imported} expected chips imported${skipped ? ` · ${skipped} skipped` : ''}. They wait at Check-In.`);
    } catch (e) {
      toast(message(e));
    }
  };

  return (
    <Panel title="Excel" delay={1}>
      <div className="stack">
        <Button variant="ghost" className="wfull" onClick={exportAll} disabled={!native.xlsxAvailable}>
          EXPORT ALL TO .XLSX
        </Button>
        <Caption>One sheet per chip type, plus raw values and field definitions, so the file doubles as a backup.</Caption>
        {native.xlsxAvailable && list.length > 1 && <Segmented label="Chip type for the import" options={list.map((t) => ({ value: t.id, label: t.name }))} value={chosen} onChange={setType} />}
        <Button variant="secondary" className="wfull" onClick={importList} disabled={!native.xlsxAvailable}>
          IMPORT EXPECTED CHIP LIST
        </Button>
        {!native.xlsxAvailable && <Caption>Excel files open and save in the phone app only.</Caption>}
      </div>
    </Panel>
  );
}

function ScannerTest() {
  const { native } = useApp();
  const haptic = useHaptic();
  const [text, setText] = useState('');
  const [reads, setReads] = useState<string[]>([]);
  const last = reads[0];
  return (
    <div>
      <Field label={native.device === 'laptop' ? 'Test the USB scanner' : 'Test the USB-C scanner'}>
        {(id) => (
          <BarcodeInput
            id={id}
            value={text}
            onChange={setText}
            onEnter={(v) => {
              if (!v.trim()) return;
              haptic();
              setReads((r) => [v.trim(), ...r].slice(0, 5));
              setText('');
            }}
            placeholder="Pull the trigger here"
          />
        )}
      </Field>
      <div className={last ? 'st-msg ok' : 'st-msg'} role="status">
        {last ? `✓ READ "${last}" · Enter received` : text ? 'Typing… no Enter yet. Set the scanner to send Enter after the code.' : 'Waiting for a scan'}
      </div>
      {reads.length > 1 && <div className="st-msg">Earlier: {reads.slice(1).join(' · ')}</div>}
    </div>
  );
}

function Privacy() {
  const { native } = useApp();
  return (
    <Panel title="Privacy" delay={4}>
      <KV k="Data location" v={`${deviceNoun(native.device).replace(/^t/, 'T')} only`} />
      <KV k="Cloud features" v="OFF" />
      <div className="mt">
        <Caption>Nothing leaves {deviceNoun(native.device)} unless you export it or turn on a cloud feature later.</Caption>
      </div>
    </Panel>
  );
}

function About() {
  const { native } = useApp();
  const [sqlite, setSqlite] = useState<string | null>(null);
  useEffect(() => {
    native.sqliteVersion().then(setSqlite, () => setSqlite(null));
  }, [native]);
  return (
    <p className="cap center">
      Chip Tracker {version} · SQLite {sqlite ?? '—'}
    </p>
  );
}
