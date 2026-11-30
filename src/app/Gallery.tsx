import { useState, type ReactNode } from 'react';
import {
  Badge,
  Body,
  Button,
  Caption,
  Chip,
  ChipGroup,
  CountLead,
  DividerLabel,
  Field,
  Hint,
  IconButton,
  Keypad,
  KV,
  MiniSlots,
  Mu,
  NumberInput,
  Panel,
  PassFail,
  Photo,
  Readout,
  renderField,
  RouteProgress,
  Row,
  SaveButton,
  Screen,
  ScreenChromeProvider,
  Segmented,
  Sheet,
  SlotMap,
  TabBar,
  TextInput,
  ToggleRow,
  Track,
  formatNum,
  formatUm,
  useToast,
  type BadgeStatus,
  type FieldDefLike,
  type FieldValue,
  type PassFailValue,
  type SlotView,
} from '../ui';
import { AppFrame } from './Shell';

// Dev gallery (?gallery=1): every component in its states, for screen work and screenshot checks.
// Values here are illustrative UI states, not chip data.

const BADGES: BadgeStatus[] = ['EXPECTED', 'WAITING', 'IN PROGRESS', 'FINAL', 'CHECK-OUT', 'CHECKED OUT', 'REWORK', 'FAIL', 'REJECTED', 'STAND BY', 'RUNNING', 'ACCEPTED'];

const SLOTS6: SlotView[] = [
  { n: 1, chip: '#41', value: formatUm(41.8), state: 'near', label: 'Slot 1, near a film switch' },
  { n: 2, chip: '#42', value: 'FAIL', state: 'out', label: 'Slot 2, off the fixture' },
  { n: 3, chip: '#43', value: formatUm(37.2), state: 'near', label: 'Slot 3, near a film switch' },
  { n: 4, chip: '#44', value: formatUm(61.5), label: 'Slot 4, running' },
  { n: 5, chip: '#45', value: formatUm(0), state: 'done', label: 'Slot 5, at the square' },
  { n: 6, value: 'EMPTY', state: 'empty', label: 'Slot 6, empty' },
];
const SLOTS16: SlotView[] = Array.from({ length: 16 }, (_, i) => ({ n: i + 1, chip: `#${133 + i}`, value: formatUm(i % 5 === 3 ? null : 1.5 + i / 10), state: i % 5 === 3 ? 'out' : undefined, label: `Slot ${i + 1}` }));

const FIELDS: FieldDefLike[] = [
  { id: 'f-num', type: 'number', label: 'Above square', unit: 'µm', min: 0, max: 400 },
  { id: 'f-choice', type: 'choice', label: 'Film grit', choices: ['9 µm', '6 µm', '3 µm', '0.5 µm'].map((c) => ({ value: c, label: c })) },
  { id: 'f-long', type: 'choice', label: 'Machine setting', choices: ['A', 'B', 'C', 'D', 'E', 'F'].map((c) => ({ value: c, label: `Setting ${c}` })) },
  { id: 'f-text', type: 'text', label: 'Note' },
  { id: 'f-pf', type: 'passfail', label: 'Edge chipping' },
  { id: 'f-tool', type: 'tool', label: 'Film used', tools: [{ id: 't1', label: 'F9-007' }, { id: 't2', label: 'F9-006', retired: true }, { id: 't3', label: 'F3-004' }] },
  { id: 'f-photo', type: 'photo', label: 'Photo' },
  { id: 'f-calc', type: 'calc', label: 'Removed this pass', unit: 'µm', decimals: 1 },
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Panel title={title}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>{children}</div>
    </Panel>
  );
}

function Demo() {
  const toast = useToast();
  const [seg, setSeg] = useState<'a' | 'b' | 'c' | null>('a');
  const [pf, setPf] = useState<PassFailValue | null>('ng');
  const [reason, setReason] = useState<string | null>('skew');
  const [entry, setEntry] = useState('41.8');
  const [num, setNum] = useState<number | null>(null);
  const [text, setText] = useState('');
  const [toggle, setToggle] = useState(true);
  const [slot, setSlot] = useState<number | null>(2);
  const [sheet, setSheet] = useState(false);
  const [tab, setTab] = useState<'home' | 'chips' | 'analyze' | 'setup'>('chips');
  const [values, setValues] = useState<Record<string, FieldValue>>({ 'f-calc': 12.34 });

  return (
    <Screen title="Gallery" sub={<>Every component · values in <Mu /></>} back onBack={() => history.back()} actions={<IconButton icon="scan" label="Scan" onClick={() => toast('Icon button tapped')} />}>
      <Body>
        <Section title="Buttons">
          <SaveButton onSave={() => new Promise((r) => setTimeout(r, 100))} onDone={() => toast('Saved after the sweep')}>
            SAVE PASS
          </SaveButton>
          <SaveButton onSave={() => Promise.reject(new Error('Save failed: example error'))}>SAVE THAT FAILS</SaveButton>
          <Button full>PRIMARY FULL</Button>
          <Button>PRIMARY</Button>
          <Button full dim>
            DIM PRIMARY
          </Button>
          <div className="grid2">
            <Button variant="ghost">+ CHECK-IN</Button>
            <Button variant="secondary">MOUNT</Button>
          </div>
          <Button variant="secondary" onClick={() => setSheet(true)}>
            OPEN SHEET
          </Button>
          <Button variant="secondary" onClick={() => toast('Pass 5 logged for 4 chips. Film usage +1.')}>
            SHOW TOAST
          </Button>
        </Section>

        <Section title="Chips and segments">
          <div className="chips">
            <Chip>Off</Chip>
            <Chip on>On</Chip>
            <Chip on ng>
              NG on
            </Chip>
            <Chip off>Unavailable</Chip>
          </div>
          <Segmented label="Segment" options={[{ value: 'a', label: '9 µm' }, { value: 'b', label: '3 µm' }, { value: 'c', label: '0.5 µm' }]} value={seg} onChange={setSeg} />
          <PassFail label="Pass or fail" value={pf} onChange={setPf} />
          <ChipGroup label="Reason" options={[{ value: 'skew', label: 'Skew over tolerance' }, { value: 'past', label: 'Past polish square' }, { value: 'split', label: 'Split', tone: 'fail' }]} value={reason} onChange={setReason} />
        </Section>

        <Section title="Status badges">
          <div className="chips">
            {BADGES.map((b) => (
              <Badge key={b} status={b} count={b === 'REWORK' ? 2 : undefined} />
            ))}
          </div>
        </Section>

        <Section title="Rows and key values">
          <div>
            <Row lead={<CountLead n={5} unit="CHIPS" />} title="Check-In" sub="Inspect + pre-measure" onClick={() => toast('Row tapped')} label="Check-In: 5 chips waiting" />
            <Row lead={<CountLead n={0} unit="CHIPS" />} title="Final inspection" sub="A step with 0 fades" zero onClick={() => {}} />
            <Row title="LPDN2-0045" sub="Rework · waiting to mount" right={<Badge status="REWORK" count={1} />} onClick={() => {}} />
            <Row title="Films used" sub="Count at the end" count={24} />
            <Row title="Just added" sub="Slides in tinted cyan" isNew right={<Badge status="ACCEPTED" />} />
            <DividerLabel>Off the route · only for failed chips</DividerLabel>
          </div>
          <div>
            <KV k="Above square (µm)" v={formatUm(152.4)} />
            <KV k="Time" v={formatNum(null, 0)} />
          </div>
        </Section>

        <Section title="Slot maps">
          <SlotMap slots={SLOTS6} selected={slot} onSelect={setSlot} />
          <SlotMap slots={SLOTS16} />
          <MiniSlots cells={['r', 'f', 'r', 'r', 'w', 'r']} label="6 slots" />
          <MiniSlots cells={['r', 'r', 'r', 'p', 'r', 'r', 'r', 'r', 'r', 'r', 'p', 'r', 'r', 'r', 'r', null]} label="16 slots" />
        </Section>

        <Section title="Route and bars">
          <RouteProgress current={2} labels />
          <RouteProgress current={5} />
          <Track value={0.58} />
          <Track value={0.3} tone="amber" delayMs={100} />
          <Track value={0.12} tone="fail" delayMs={200} />
        </Section>

        <Section title="Keypad">
          <Readout value={entry}>
            <Mu /> left to square
          </Readout>
          <Keypad value={entry} onChange={setEntry} />
        </Section>

        <Section title="Inputs">
          <Field label="Above square" unit="µm">
            {(id) => <NumberInput id={id} value={num} onChange={setNum} min={0} max={400} placeholder="Type a number" />}
          </Field>
          <Field label="Note">{(id) => <TextInput id={id} value={text} onChange={setText} placeholder="Optional" />}</Field>
          <ToggleRow on={toggle} onChange={setToggle} sub="Switch row with a caption">
            Check out now
          </ToggleRow>
        </Section>

        <Section title="Field registry">
          {FIELDS.map((f) => renderField(f, values[f.id] ?? null, (v) => setValues((s) => ({ ...s, [f.id]: v })), { onCapture: () => toast('Camera opens here') }))}
        </Section>

        <Section title="Hints and photo">
          <Hint>
            Film switch near: slot 3 at 37.2 <Mu /> left.
          </Hint>
          <Hint tone="cyan">Tap a slot, then type the reading.</Hint>
          <div className="grid2">
            <Photo label="SKEW · P4" />
            <Photo label="+ PHOTO" onClick={() => toast('Camera opens here')} />
          </div>
        </Section>

        <Section title="Tab bar">
          <div style={{ position: 'relative', height: 'var(--tab-h)' }}>
            <TabBar
              tabs={[
                { id: 'home', label: 'HOME', icon: 'home' },
                { id: 'chips', label: 'CHIPS', icon: 'chip' },
                { id: 'analyze', label: 'ANALYZE', icon: 'analyze' },
                { id: 'setup', label: 'SETUP', icon: 'setup' },
              ]}
              active={tab}
              onSelect={setTab}
            />
          </div>
          <Caption>The FAB and the real tab bar live in the app shell.</Caption>
        </Section>
      </Body>
      {sheet && (
        <Sheet
          title="Remove slot 5"
          sub={<>LPDN2-0045 · after pass 4 · 52.7 <Mu /> left</>}
          onClose={() => setSheet(false)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setSheet(false)}>
                CANCEL
              </Button>
              <Button onClick={() => setSheet(false)}>REMOVE · REWORK</Button>
            </>
          }
        >
          <ChipGroup label="Reason" options={[{ value: 'skew', label: 'Skew over tolerance' }, { value: 'split', label: 'Split' }]} value={reason} onChange={setReason} />
        </Sheet>
      )}
    </Screen>
  );
}

export function Gallery() {
  const [motion] = useState(() => new URLSearchParams(location.search).get('motion') !== '0');
  return (
    <AppFrame motion={motion} haptic={() => {}} overlay={(t) => t && <div className="toast low" role="status">{t}</div>}>
      <div className="scr in-f">
        <ScreenChromeProvider value={{ back: () => history.back(), tabsVisible: false }}>
          <Demo />
        </ScreenChromeProvider>
      </div>
    </AppFrame>
  );
}
