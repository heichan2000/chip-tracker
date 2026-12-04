import { useNav } from '../app/nav';
import type { ScreenProps } from '../app/screens';
import { Settings } from '../screens/Settings';
import { Setup } from '../screens/Setup';
import { Button, Caption, Chip, Hint, KV, Panel } from '../ui';
import { LaptopBar } from './parts';
import { useSync } from './sync';

export type SetupTab = 'chip_types' | 'recipes' | 'tools' | 'sync' | 'backup';
const TABS: [SetupTab, string][] = [
  ['chip_types', 'Chip types'],
  ['recipes', 'Recipes'],
  ['tools', 'Tools & films'],
  ['sync', 'Phone files'],
  ['backup', 'Backup'],
];

/**
 * Setup with its tabs (Jin's answer 2: phone files and Backup are separate tabs). Phone files is board 14 without
 * the shared folder; the other tabs show the phone screens that hold them until their laptop boards are built.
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
        sub={tab === 'sync' ? `Phone files · ${status?.deviceLabel ?? ''}` : label}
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
        <div className="lt-tabpane">{tab === 'backup' ? <Settings params={undefined} /> : <Setup params={undefined} />}</div>
      )}
    </>
  );
}

function SyncTab() {
  const { status: s, importFile } = useSync();
  if (!s) return <div className="lt-body" />;
  return (
    <div className="lt-body lt-sync">
      <div className="lt-col">
        <Panel title="Phone files" right="BY FILE">
          <Button full onClick={() => void importFile()}>
            IMPORT A PHONE FILE…
          </Button>
          <p className="cap mt">On the phone, Settings › Export changes saves a file. Bring it over by USB cable or drive and import it here. Importing the same file again is safe.</p>
        </Panel>
        <Panel title="Missing from the phone" className="grow">
          <div className="stack">
            {s.gaps.map((g) => (
              <Hint key={`${g.device}-${g.from}`}>
                Waiting for {g.label} rows {g.from} to {g.to}. On the phone, <b>Export everything</b> and import that file.
              </Hint>
            ))}
            {!s.gaps.length && <Caption>Nothing missing.</Caption>}
            <KV k="Rows waiting for earlier rows" v={String(s.parked)} />
          </div>
        </Panel>
      </div>
      <div className="lt-col">
        <Panel title="What a phone file brings">
          <span className="lb">From the phone</span>
          <ul>
            <li>Chips, every logged value, passes and fixes</li>
            <li>Setups, recipes, fixtures, tools and films</li>
            <li>Photo records, without the photo files</li>
          </ul>
          <span className="lb">Not in a phone file</span>
          <ul>
            <li>Photo files</li>
            <li>Settings: motion, vibrate, check-out default</li>
            <li>Snapshots and the database file</li>
          </ul>
        </Panel>
      </div>
    </div>
  );
}
