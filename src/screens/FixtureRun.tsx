import { useState, type CSSProperties } from 'react';
import { useApp } from '../app/AppContext';
import { useNav } from '../app/nav';
import type { ScreenProps } from '../app/screens';
import { useView } from '../app/useView';
import type { FixtureRunView, PhaseView, RunId, RunSlotView } from '../data';
import { Body, Button, Caption, Chip, Hint, IconButton, KV, MuText, Panel, Row, Screen, SlotMap, formatRemoval, formatUm, slotChars, slotCode, slotColumns, useToast, type SlotView } from '../ui';
import { useReloadAfterSheet } from './RemoveChip';
import { batchSummary, offWord, phaseNote, switchHint } from './runText';
import './run.css';

function slotView(s: RunSlotView, chars: number, typeName: string): SlotView {
  const running = s.state === 'running';
  const value = running ? formatUm(s.last) : offWord(s.state);
  return {
    n: s.slot,
    chip: s.chipCode ? slotCode(s.chipCode, chars, typeName) : '',
    value,
    state: s.state === 'empty' ? 'empty' : !running ? 'out' : s.near ? 'near' : 'done',
    label: `Slot ${s.slot}${s.chipCode ? `, ${s.chipCode}` : ''}, ${running ? `${value} left${s.near ? ', near switch' : ''}` : value.toLowerCase()}`,
  };
}

function slotStateText(s: RunSlotView): string {
  if (s.state === 'empty') return '—';
  if (s.state === 'running') return s.near ? 'running · near switch' : 'running';
  return `${s.state === 'unmounted' ? 'final inspection' : offWord(s.state).toLowerCase()} · off the fixture`;
}

/** One fixture on the machine: film phase, slot map, passes. design: FixtureRun.dc.html, FixtureRunIce.dc.html · screenshots/05, 06 */
export function FixtureRun({ params }: ScreenProps<'FixtureRun'>) {
  const runId = params.runId as RunId;
  const v = useView((a) => a.fixtureRunView(runId), [runId]);
  useReloadAfterSheet(v.reload);
  return v.data ? (
    <Run d={v.data} reload={v.reload} initialSlot={params.slot} />
  ) : (
    <Screen title="Fixture run" back>
      <Body>{v.status === 'error' && <Hint>{v.error.message}</Hint>}</Body>
    </Screen>
  );
}

function Run({ d, reload, initialSlot }: { d: FixtureRunView; reload: () => void; initialSlot?: number }) {
  const nav = useNav();
  const toast = useToast();
  const { adapter } = useApp();
  const [sel, setSel] = useState<number | null>(initialSlot ?? null);
  const [confirmUnmount, setConfirmUnmount] = useState(false);
  const fail = (e: unknown) => toast(e instanceof Error ? e.message : String(e));

  const open = !d.endedAt;
  const s = d.slots.find((x) => x.slot === sel) ?? d.slots.find((x) => x.state === 'running') ?? d.slots[0]!;
  const lastPass = d.passes[0]?.passNo ?? 0;
  const polish = d.polish;
  const polishing = !!polish && d.currentPhase?.key === polish.key;
  const polishLogged = !!polish && d.passes.some((p) => p.phaseKey === polish.key);
  // Before the last used phase ahead of polish, the polish action skips a phase: say so.
  const prePolish = polish ? d.phases.filter((p) => p.used && p.position < polish.position).at(-1) : undefined;
  const skips = !!prePolish && !polishLogged && (d.currentPhase?.position ?? -1) < prePolish.position;
  const polishVerb = polishLogged ? 'CONTINUE' : skips ? 'SKIP TO' : 'START';

  const pickPhase = async (p: PhaseView) => {
    if (!open || p.key === d.currentPhase?.key) return;
    try {
      await adapter.setRunPhase(d.runId, p.key);
      reload();
      toast(`Film phase set to ${p.label}.`);
    } catch (e) {
      fail(e);
    }
  };

  const toPolish = async () => {
    if (!polish) return;
    if (!d.running) return toast('No chips running on this fixture.');
    try {
      if (!polishing) await adapter.setRunPhase(d.runId, polish.key);
      if (polish.oneAtATime) nav.push('PolishOne', { runId: d.runId });
      else nav.push('PassEntry', { runId: d.runId });
    } catch (e) {
      fail(e);
    }
  };

  const unmount = async () => {
    if (!confirmUnmount) return setConfirmUnmount(true);
    try {
      const r = await adapter.unmountRun(d.runId);
      toast(`${r.moved} ${r.moved === 1 ? 'chip' : 'chips'} moved to Final inspection. ${d.fixtureLabel} is free.`);
      nav.reset([{ screen: 'Home' }, { screen: 'FinalInspection' }]);
    } catch (e) {
      fail(e);
    }
  };

  const removeLabel = s.state === 'running' ? `REMOVE SLOT ${s.slot} FROM FIXTURE` : s.state === 'empty' ? `SLOT ${s.slot} IS EMPTY` : `SLOT ${s.slot} IS ALREADY OFF THE FIXTURE`;
  const hint = open ? switchHint(d.currentPhase, d.nearSlots, d.switchTo, d.recipe) : `This run ended. ${d.fixtureLabel} is free.`;
  const phaseCols = { gridTemplateColumns: `repeat(${Math.max(1, d.phases.length)}, minmax(0, 1fr))` } as CSSProperties;

  return (
    <Screen
      title={d.fixtureLabel}
      sub={`${d.chipType.name} · Grind & Polish · ${d.recipe ? d.recipe.label : `setup v${d.setupVersion}`}`}
      back
      actions={<IconButton icon="camera" label="Take a photo" onClick={() => nav.push('Photo', s.chipId ? { chipId: s.chipId } : undefined)} />}
    >
      <Body>
        <Panel title="Film phase" right={lastPass ? `PASS ${lastPass} DONE` : 'NO PASSES YET'}>
          <div className="grid4 phases" style={phaseCols} role="group" aria-label="Film phase">
            {d.phases.map((p) => (
              <Chip key={p.key} on={p.key === d.currentPhase?.key} off={!p.used && p.key !== d.currentPhase?.key} onClick={() => void pickPhase(p)} label={`Film phase ${p.label}`}>
                <MuText>{p.label}</MuText>
              </Chip>
            ))}
          </div>
          {d.currentPhase && (
            <p className="cap pnote">
              <MuText>{phaseNote(d.currentPhase, d.recipe)}</MuText>
            </p>
          )}
        </Panel>

        <Panel title={d.readingField?.label ?? 'µm left to square'} tag="LAST READING" delay={1}>
          <SlotMap slots={d.slots.map((x) => slotView(x, slotChars(slotColumns(d.slots.length)), d.chipType.name))} selected={s.slot - 1} onSelect={(i) => setSel(i + 1)} />
          <div className="selkv">
            <KV k={`Slot ${s.slot}${s.chipCode ? ` · ${s.chipCode}` : ''}`} v={slotStateText(s)} />
            <KV k="Removed per pass (avg)" v={s.removedPerPass != null ? `${formatUm(s.removedPerPass)} ${d.readingField?.unit ?? ''}`.trim() : '—'} />
          </div>
          <Button
            variant="ghost"
            className="wide"
            onClick={() => (s.state === 'running' && open ? nav.openSheet('RemoveChip', { runId: d.runId, slot: s.slot }) : toast(s.state === 'empty' ? `Slot ${s.slot} is empty.` : `Slot ${s.slot} is already off the fixture.`))}
          >
            {removeLabel}
          </Button>
        </Panel>

        <Hint>
          <MuText>{hint}</MuText>
        </Hint>

        <Panel title="Pass history" right="TAP TO OPEN OR FIX" delay={2}>
          {d.passes.length ? (
            d.passes.map((p) => (
              <Row
                key={p.passId}
                title={`Pass ${p.passNo} · ${p.phaseLabel}`}
                sub={[batchSummary(p.batch), `${p.readings} ${p.readings === 1 ? 'reading' : 'readings'}`, p.edited ? 'edited' : ''].filter(Boolean).join(' · ')}
                right={<span className="cy">{p.avgRemoval != null ? `${formatRemoval(p.avgRemoval)} avg` : '—'}</span>}
                onClick={() => nav.push('PassView', { runId: d.runId, passId: p.passId })}
              />
            ))
          ) : (
            <Caption>No passes yet. Log the first pass after the first grind.</Caption>
          )}
        </Panel>

        {open && (
          <Button full dim={!d.running} onClick={() => (d.running ? nav.push('PassEntry', { runId: d.runId }) : toast('No chips running on this fixture.'))}>
            + NEW PASS {d.nextPassNo}
          </Button>
        )}
        {open && polish && (
          <Button variant="secondary" onClick={() => void toPolish()}>
            <MuText>{polish.oneAtATime ? `${polishVerb} ${polish.label} POLISH · ONE AT A TIME` : `LOG A BATCH POLISH PASS · ${polish.label}`}</MuText>
          </Button>
        )}
        {open && polish && !polish.oneAtATime && polishLogged && (
          <Button variant="secondary" onClick={() => void unmount()}>
            {confirmUnmount ? `TAP AGAIN · UNMOUNT ${d.running} ${d.running === 1 ? 'CHIP' : 'CHIPS'}` : 'UNMOUNT → FINAL INSPECTION'}
          </Button>
        )}
      </Body>
    </Screen>
  );
}
