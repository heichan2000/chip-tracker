import { useEffect, useState } from 'react';
import { useApp } from '../app/AppContext';
import { useNav } from '../app/nav';
import { useOperator } from '../app/operator';
import type { ScreenProps } from '../app/screens';
import type { SyncDevice } from '../data';
import { Settings } from '../screens/Settings';
import { Setup } from '../screens/Setup';
import { Button, Caption, Chip, KV, Panel, useToast } from '../ui';
import { LaptopBar } from './parts';
import { useSync } from './sync';
import { when } from './syncText';

export type SetupTab = 'chip_types' | 'recipes' | 'tools' | 'sync' | 'backup' | 'operators';
const TABS: [SetupTab, string][] = [
  ['chip_types', 'Chip types'],
  ['recipes', 'Recipes'],
  ['tools', 'Tools & films'],
  ['sync', 'Sync'],
  ['backup', 'Backup'],
  ['operators', 'Operators'],
];
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Setup with its tabs (Jin's answer 2: Sync and Backup are separate tabs). Sync is board 14; the other tabs
 * show the phone screens that hold them until their laptop boards are built.
 */
export function LaptopSetup({ params }: ScreenProps<'Setup'>) {
  const nav = useNav();
  const { status } = useSync();
  const tab = (params?.tab as SetupTab | undefined) ?? 'chip_types';
  const label = TABS.find(([t]) => t === tab)![1];
  return (
    <>
      <LaptopBar
        title="Setup"
        sub={tab === 'sync' ? `Sync · ${status?.deviceLabel ?? ''}` : label}
        actions={
          <div className="seg lt-setup-tabs" role="tablist" aria-label="Setup">
            {TABS.map(([t, l]) => (
              <Chip key={t} on={t === tab} onClick={() => nav.replace('Setup', { tab: t })}>
                {l}
              </Chip>
            ))}
          </div>
        }
      />
      {tab === 'sync' ? (
        <SyncTab />
      ) : (
        <div className="lt-tabpane">{tab === 'backup' || tab === 'operators' ? <Settings params={undefined} /> : <Setup params={undefined} />}</div>
      )}
    </>
  );
}

function SyncTab() {
  const { adapter } = useApp();
  const toast = useToast();
  const { status: s, syncNow, importFile } = useSync();
  const { view: ops } = useOperator();
  const [label, setLabel] = useState('');
  useEffect(() => setLabel(s?.deviceLabel ?? ''), [s?.deviceLabel]);
  if (!s) return <div className="lt-body" />;

  const saveLabel = async () => {
    const l = label.trim();
    if (!l || l === s.deviceLabel) return setLabel(s.deviceLabel);
    try {
      await adapter.setDeviceLabel(l);
      toast(`Records from this laptop now show ${l}`);
      await syncNow();
    } catch (e) {
      toast(message(e));
    }
  };
  const who = ops?.current?.name ?? 'Operator';
  return (
    <div className="lt-body lt-sync">
      <div className="lt-col">
        <Panel title="Phone files" right="BY FILE">
          <Button full onClick={() => void importFile()}>
            IMPORT A PHONE FILE…
          </Button>
          <p className="cap mt">Sync between laptops is off. This laptop has no shared folder, so its records stay here. An imported phone file stays here too.</p>
        </Panel>
        <Panel title="This laptop" className="grow">
          <label className="lb" htmlFor="sync-label">
            Label · shown on every record
          </label>
          <input
            id="sync-label"
            className="in"
            value={label}
            autoComplete="off"
            onChange={(e) => setLabel(e.target.value)}
            onBlur={() => void saveLabel()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void saveLabel();
              } else if (e.key === 'Escape') setLabel(s.deviceLabel);
            }}
          />
          <p className="cap mt">
            Starts as the Windows computer name. Records show “{who} · {s.deviceLabel}”.
          </p>
          <KV k="Device id" v={s.deviceId.slice(0, 8)} />
          <KV k="Rows written here" v={String(s.outbox)} />
        </Panel>
      </div>
      <div className="lt-col">
        <Panel title={`Devices · ${s.devices.length}`} right="READ BY THIS LAPTOP" className="grow">
          {s.devices.map((d) => (
            <DeviceRow key={d.id} d={d} />
          ))}
        </Panel>
      </div>
      <div className="lt-col">
        <Panel title="What a phone file brings">
          <span className="lb">From the phone</span>
          <ul>
            <li>Chips, every logged value, passes and fixes</li>
            <li>Setups, recipes, fixtures, tools and films</li>
            <li>Operator names and device labels</li>
            <li>Photo records, without the photo files</li>
          </ul>
          <span className="lb">Not in a phone file</span>
          <ul>
            <li>Photo files</li>
            <li>Settings: motion, vibrate, check-out default</li>
            <li>Snapshots and the database file</li>
          </ul>
        </Panel>
        <Panel title={`Operators · ${ops?.list.length ?? 0}`} right="MANAGE IN OPERATORS" className="grow">
          <div className="scroll">
            {ops?.list.map((o) => <KV key={o.id} k={o.name} v={<span className="cap">{o.lastAt ? when(o.lastAt) : 'Not logged yet'}</span>} />)}
            {!ops?.list.length && <Caption>No operators yet.</Caption>}
          </div>
        </Panel>
      </div>
    </div>
  );
}

function DeviceRow({ d }: { d: SyncDevice }) {
  const where = d.me ? 'this laptop' : d.via === 'file' ? 'by file' : 'shared folder';
  const last = d.me ? 'Records stay here' : d.via === 'file' ? `Imported on ${d.importedOn} ${when(d.lastAt)}` : `Last file ${when(d.lastAt)}`;
  return (
    <div className="devrow" data-device={d.label}>
      <div>
        <b className="dev">{d.label}</b> <span className="k">· {where}</span>
      </div>
      <div className="s">
        {d.me ? last : `${last} · ${d.rows} rows`}
      </div>
    </div>
  );
}
