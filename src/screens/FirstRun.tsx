import { useState, type CSSProperties } from 'react';
import { useApp } from '../app/AppContext';
import { deviceNoun } from '../platform/native';
import { useNav } from '../app/nav';
import type { ScreenProps } from '../app/screens';
import { useView } from '../app/useView';
import type { ChipTypeId } from '../data';
import { Body, Button, Caption, Panel, Row, Screen, Sheet, useToast } from '../ui';

/**
 * Picks a starter template (LPDN2, Iceman) and turns it into a chip type.
 * Used by First run and by Setup's "+ New chip type" until the chip type editor lands (v1.1).
 */
export function TemplatePicker({ onClose, onCreated }: { onClose: () => void; onCreated: (id: ChipTypeId, name: string) => void }) {
  const { adapter } = useApp();
  const toast = useToast();
  const types = useView((a) => a.listChipTypes(), []);
  const [busy, setBusy] = useState(false);
  const used = new Set((types.data ?? []).map((t) => t.name.toLowerCase()));

  const create = async (key: string, name: string) => {
    if (busy) return;
    setBusy(true);
    try {
      onCreated(await adapter.createChipTypeFromTemplate(key), name);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Sheet title="New chip type" sub="Start from a template" onClose={onClose}>
      <div>
        {adapter.listTemplates().map((t) => {
          const taken = used.has(t.name.toLowerCase());
          return (
            <Row
              key={t.key}
              title={t.name}
              sub={taken ? 'Already set up' : t.description}
              zero={taken}
              label={`Create ${t.name} from its template`}
              onClick={taken || types.status !== 'ready' ? undefined : () => void create(t.key, t.name)}
            />
          );
        })}
      </div>
      <Caption>A template sets the route, fixtures, fields and reason lists. Editing them comes in v1.1.</Caption>
    </Sheet>
  );
}

const STEPS = [
  ['Create a chip type', 'Name it, add its fixture and slot count.'],
  ['Build its route and fields', 'Steps like Check-In, grind, polish, final inspection, and what to record at each.'],
  ['Scan your first chip', 'Plug in the USB-C scanner or use the camera.'],
] as const;

const stepStyle: CSSProperties = { display: 'grid', gridTemplateColumns: 'var(--touch-min) minmax(0, 1fr)', gap: 'var(--space-3)', alignItems: 'start', padding: 'var(--space-3) 0' };
const numStyle: CSSProperties = {
  width: 'var(--touch-min)',
  height: 'var(--touch-min)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  background: 'var(--surface-3)',
  color: 'var(--amber)',
  font: 'var(--font-screen-title)',
  clipPath: 'polygon(var(--cut-md) 0, 100% 0, calc(100% - var(--cut-md)) 100%, 0 100%)',
};

/** First run: no chip types yet. Home replaces itself with this screen until one exists. */
export function FirstRun(_props: ScreenProps<'FirstRun'>) {
  const nav = useNav();
  const toast = useToast();
  const [picking, setPicking] = useState(false);
  const { native } = useApp();

  return (
    <Screen title="Chip Tracker" sub={`Offline · saved on ${deviceNoun(native.device)}`}>
      <Body>
        <Panel>
          <div style={{ font: 'var(--font-id-lg)', letterSpacing: 'var(--tracking-id-lg)', marginBottom: 'var(--space-2)' }}>NO CHIP TYPES YET</div>
          <p className="cap" style={{ color: 'var(--ink-2)' }}>
            You decide what gets tracked. Set up a chip type once, then logging is scan, type, save.
          </p>
        </Panel>
        <Panel delay={1}>
          {STEPS.map(([title, sub], i) => (
            <div key={title} style={{ ...stepStyle, borderBottom: i < STEPS.length - 1 ? '1px solid var(--line-soft)' : 'none' }}>
              <span style={numStyle}>{i + 1}</span>
              <div>
                <div>{title}</div>
                <Caption>{sub}</Caption>
              </div>
            </div>
          ))}
        </Panel>
        <Button full onClick={() => setPicking(true)}>
          CREATE FIRST CHIP TYPE
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            nav.switchTab('setup');
            nav.push('Settings');
          }}
        >
          RESTORE FROM A BACKUP
        </Button>
        <p className="cap" style={{ textAlign: 'center' }}>
          Nothing is sent anywhere unless you turn on a cloud feature.
        </p>
      </Body>
      {picking && (
        <TemplatePicker
          onClose={() => setPicking(false)}
          onCreated={(_id, name) => {
            toast(`${name} is set up. Check in your first chip.`);
            nav.switchTab('home');
            nav.reset([{ screen: 'Home' }]);
          }}
        />
      )}
    </Screen>
  );
}
