import { useEffect, useRef, useState } from 'react';
import { useApp } from '../app/AppContext';
import { useNav } from '../app/nav';
import type { ScreenProps } from '../app/screens';
import { useView } from '../app/useView';
import type { ChipTypeId, ChipTypeSummary, FieldDef, SetupView, StepMode, StepRole } from '../data';
import { Body, Button, Caption, Hint, KV, MuText, Panel, Row, Screen, Sheet, Tag, ToggleRow, useToast } from '../ui';
import { TemplatePicker } from './FirstRun';

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const MODE: Record<StepMode, string> = { per_chip: 'PER CHIP', fixture: 'FIXTURE', fixture_run: 'FIXTURE RUN', check: 'CHECK' };
const RUN_SCOPE: Partial<Record<FieldDef['scope'], string>> = { pass_batch: 'shared by the batch', pass_slot: 'per slot', polish: 'per chip in polish' };

function fieldSub(f: FieldDef): string {
  return [f.type === 'passfail' ? 'pass/fail' : f.type, f.unit, RUN_SCOPE[f.scope], f.hidden ? 'hidden' : null].filter(Boolean).join(' · ');
}

function snapshotLabel(iso: string | undefined): string {
  if (!iso) return 'No snapshot yet';
  const d = new Date(iso);
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const day = d.toDateString() === new Date().toDateString() ? 'today' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return `Last snapshot ${day} ${time}`;
}

/**
 * A field with its Hide/Show switch. Hiding saves a new setup version: logging screens stop asking
 * for it, and every value already logged stays. Fields the app computes with (a binding) stay on.
 */
function FieldLine({ f, onToggle }: { f: FieldDef; onToggle: (f: FieldDef, hidden: boolean) => void }) {
  if (f.binding) return <KV k={f.label} v={`${fieldSub(f)} · always on`} />;
  return (
    <ToggleRow on={!f.hidden} onChange={(on) => onToggle(f, !on)} sub={fieldSub(f)}>
      <MuText>{f.label}</MuText>
    </ToggleRow>
  );
}

/** Summary of a chip type's current setup, with Hide/Show per field. The full editor comes in v1.1. */
function SetupSummary({ chipType, onClose, onChanged }: { chipType: ChipTypeSummary; onClose: () => void; onChanged: () => void }) {
  const { adapter } = useApp();
  const toast = useToast();
  const setup = useView((a) => a.getSetup(chipType.id), [chipType.id]);
  const s: SetupView | undefined = setup.data;
  const busy = useRef(false);
  const fieldsOf = (role: StepRole | null) => (s?.fields ?? []).filter((f) => f.stepRole === role);
  const toggle = async (f: FieldDef, hidden: boolean) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const r = await adapter.saveSetup(chipType.id, [{ kind: 'update_field', stableKey: f.stableKey, patch: { hidden } }], `${hidden ? 'Hid' : 'Showed'} ${f.label}`);
      toast(`${f.label} ${hidden ? 'hidden' : 'shown'} · setup v${r.version}. Logged values stay.`);
      setup.reload();
      onChanged();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    } finally {
      busy.current = false;
    }
  };
  return (
    <Sheet title={chipType.name} sub={`Setup v${s?.version ?? chipType.setupVersion}`} onClose={onClose}>
      <Hint tone="cyan">Switch off a field you no longer log: it leaves the logging screens and its data stays. Editing the route, fixtures and new fields comes in v1.1.</Hint>
      {setup.status === 'error' && <Caption>{setup.error.message}</Caption>}
      {s && (
        <>
          <section>
            <div className="lb">Route</div>
            {s.steps.map((st) => (
              <div key={st.stableKey}>
                <Row title={`${st.position + 1}. ${st.name}`} sub={st.description ?? undefined} right={<Tag>{MODE[st.mode]}</Tag>} />
                {st.phases.map((p) => (
                  <KV key={p.key} k={`· ${p.label}`} v={p.oneAtATime ? 'One by one' : 'Batch'} />
                ))}
              </div>
            ))}
          </section>
          <section>
            <div className="lb">Fixtures</div>
            {s.fixtures.length ? s.fixtures.map((f) => <KV key={f.id} k={f.label} v={`${plural(f.slots, 'slot')} · ${plural(f.runs, 'run')}`} />) : <Caption>No fixtures.</Caption>}
          </section>
          <section>
            <div className="lb">Fields</div>
            <KV k="Built in" v="Chip ID · name · type" />
            {fieldsOf(null).length > 0 && (
              <>
                <Caption>Per chip</Caption>
                {fieldsOf(null).map((f) => (
                  <FieldLine key={f.id} f={f} onToggle={(x, h) => void toggle(x, h)} />
                ))}
              </>
            )}
            {s.steps.map((st) =>
              fieldsOf(st.role).length ? (
                <div key={st.stableKey}>
                  <div className="lb" style={{ marginTop: 'var(--space-3)', marginBottom: 0 }}>
                    {st.name}
                  </div>
                  {fieldsOf(st.role).map((f) => (
                    <FieldLine key={f.id} f={f} onToggle={(x, h) => void toggle(x, h)} />
                  ))}
                </div>
              ) : null,
            )}
          </section>
        </>
      )}
    </Sheet>
  );
}

/** Setup hub: chip types, library, app. */
export function Setup(_props: ScreenProps<'Setup'>) {
  const nav = useNav();
  const toast = useToast();
  const { native } = useApp();
  const types = useView((a) => a.listChipTypes(), []);
  const [open, setOpen] = useState<ChipTypeSummary | null>(null);
  const [picking, setPicking] = useState(false);
  const [lastSnapshot, setLastSnapshot] = useState<string | undefined>();

  useEffect(() => {
    let live = true;
    native.listSnapshots().then(
      (list) => live && setLastSnapshot(list.map((x) => x.createdAt).sort().at(-1)),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [native]);

  const later = () => toast('Coming in v1.1');
  return (
    <Screen title="Setup" sub="Things you change rarely">
      <Body>
        <Panel title="Chip types">
          {types.status === 'error' && <Caption>{types.error.message}</Caption>}
          {types.data?.length === 0 && <Caption>No chip types yet.</Caption>}
          <div>
            {types.data?.map((t) => (
              <Row key={t.id} title={t.name} sub={`Setup v${t.setupVersion} · ${plural(t.fixtures, 'fixture')} · ${plural(t.steps, 'step')}`} onClick={() => setOpen(t)} />
            ))}
          </div>
          <Button variant="ghost" style={{ marginTop: 'var(--space-2h)', width: '100%' }} onClick={() => setPicking(true)}>
            + NEW CHIP TYPE
          </Button>
        </Panel>
        <Panel title="Library" delay={1}>
          <Row title="Recipes" sub="Versions and presets per film phase" onClick={later} />
          <Row title="Tools & films" sub="Films in service, fixtures" onClick={later} />
          <Row title="Materials" sub="Layer materials" onClick={later} />
          <Row title="Fields & choice lists" sub="Fail reasons, defect types, checks" onClick={later} />
        </Panel>
        <Panel title="App" delay={2}>
          <Row title="Backup & export" sub={snapshotLabel(lastSnapshot)} onClick={() => nav.push('Settings')} />
          <Row title="Settings" sub="Scanner, motion, cloud features (off)" onClick={() => nav.push('Settings')} />
        </Panel>
      </Body>
      {open && <SetupSummary chipType={open} onClose={() => setOpen(null)} onChanged={types.reload} />}
      {picking && (
        <TemplatePicker
          onClose={() => setPicking(false)}
          onCreated={(_id: ChipTypeId, name) => {
            setPicking(false);
            toast(`${name} is set up.`);
            types.reload();
          }}
        />
      )}
    </Screen>
  );
}
