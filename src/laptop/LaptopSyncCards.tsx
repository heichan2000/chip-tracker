import { useEffect, useState, type ReactNode } from 'react';
import { useApp } from '../app/AppContext';
import type { ScreenProps } from '../app/screens';
import { useView } from '../app/useView';
import type { SyncCardView, SyncForkSide, SyncWho } from '../data';
import { Button, Caption, Chip, Hint, MuText, Panel, formatRemoval, useToast } from '../ui';
import { isTextEntry, LaptopBar } from './parts';
import { useSync } from './sync';
import { plural, timeOf, when } from './syncText';

type Kind = SyncCardView['kind'];
const KIND: Record<Kind, { tag: string; filter: string }> = {
  fork: { tag: 'Two outcomes', filter: 'Two outcomes' },
  value: { tag: 'Fixed two ways', filter: 'Fixes' },
  register: { tag: 'Two values', filter: 'Values' },
  deleted: { tag: 'Deleted, then logged', filter: 'Deleted' },
};
/** What keeping a side does to the chip, for a side nothing was logged after yet. */
const EFFECT: Record<string, string> = {
  final_pass: 'Goes to the Check-Out list.',
  final_pass_check_out: 'Checked out.',
  final_rework: 'Rework count ×1. Goes to Failed chips to remount.',
  remove_rework: 'Rework count ×1. Waits under Failed chips to remount.',
  final_fail: 'Fail. Counts in the fail Pareto; no rework.',
  remove_fail: 'Fail. Counts in the fail Pareto; no rework.',
  accept: 'Accepted · waits to mount.',
  reject: 'Rejected at Check-In.',
};
const PICK_NOTE = 'Your pick is saved as a record of its own. Both sides stay in the history, and the card closes on this laptop.';

const devicesOf = (ws: SyncWho[]) => {
  const ds = [...new Set(ws.map((w) => w.device))];
  return ds.length > 2 ? `${ds.length} laptops` : ds.join(', ');
};
const sideValue = (c: SyncCardView, i: number) => {
  if (c.kind === 'fork') return `${c.sides[i]!.short} on ${devicesOf(c.sides[i]!.events)}`;
  if (c.kind === 'value') return `${c.sides[i]!.value} on ${devicesOf(c.sides[i]!.heads)}`;
  if (c.kind === 'register') return `${c.sides[i]!.value} on ${devicesOf(c.sides[i]!.heads)}`;
  return '';
};
const titleOf = (c: SyncCardView) => (c.kind === 'fork' || c.kind === 'deleted' ? c.chipCode : c.kind === 'value' ? c.what : `${c.what} · ${c.field}`);
const summaryOf = (c: SyncCardView) => (c.kind === 'deleted' ? `Deleted on ${c.deleted.device} · logged on ${c.after.device}` : c.sides.map((_, i) => sideValue(c, i)).join(' · '));
function stateOf(c: SyncCardView): ReactNode {
  if (c.kind === 'fork' && c.how === 'picks disagree') return <span className="mk two">Picked two ways</span>;
  if (c.kind === 'fork') return <span className="mk prov">{c.sides.find((s) => s.stands)?.short} stands</span>;
  if (c.kind === 'deleted') return <span className="mk">Delete stands</span>;
  const s = c.sides.find((x) => x.stands);
  return <span className="mk prov">{s ? `${s.value}${c.kind === 'register' && c.field === 'slots' ? ' slots' : ''} shows` : 'Provisional'}</span>;
}

/** "MI" for Mina, "AL" for Ana Lu: the badge beside who logged a side. */
function initials(name: string): string {
  const words = name.trim().split(/\s+/);
  const letters = words.length > 1 ? words.map((w) => [...w][0]) : [...(words[0] ?? '')];
  return letters.slice(0, 2).join('').toUpperCase();
}

/** Sync cards: the open cards on the left with kind filters, the selected card on the right. design: boards 16 to 21. */
export function LaptopSyncCards({ params }: ScreenProps<'SyncCards'>) {
  const { adapter } = useApp();
  const { importFile } = useSync();
  const toast = useToast();
  const view = useView((a) => a.syncCardsView(), []);
  const [kind, setKind] = useState<Kind | 'all'>('all');
  const [sel, setSel] = useState<string | undefined>(params?.key);
  const all = view.data ?? [];
  const rows = all.filter((c) => kind === 'all' || c.kind === kind);
  const card = rows.find((c) => c.key === sel) ?? rows[0];

  const pick = async (c: SyncCardView, i: number) => {
    const side = c.sides[i];
    if (!side) return;
    try {
      await adapter.resolveCard(c.key, side.choice);
      toast('Pick saved on this laptop');
      view.reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTextEntry(e.target) || e.ctrlKey || e.altKey || e.metaKey || !card) return;
      if (e.key === '1' || e.key === '2') {
        e.preventDefault();
        void pick(card, Number(e.key) - 1);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const i = rows.indexOf(card) + (e.key === 'ArrowDown' ? 1 : -1);
        if (rows[i]) setSel(rows[i]!.key);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const count = (k: Kind) => all.filter((c) => c.kind === k).length;
  return (
    <>
      <LaptopBar
        crumb={['Home', 'Sync cards']}
        back
        title="Sync cards"
        sub={`${plural(all.length, 'open card')} · logging goes on · picks are saved on this laptop`}
        actions={
          <Button variant="secondary" onClick={() => void importFile()}>
            IMPORT A PHONE FILE…
          </Button>
        }
      />
      <div className="lt-body lt-cards">
        <div className="lt-col">
          <div className="seg" role="radiogroup" aria-label="Kind of card">
            <Chip on={kind === 'all'} onClick={() => setKind('all')}>
              All {all.length}
            </Chip>
            {(Object.keys(KIND) as Kind[]).map((k) => (
              <Chip key={k} on={kind === k} onClick={() => setKind(k)}>
                {KIND[k].filter} {count(k)}
              </Chip>
            ))}
          </div>
          <Panel title={kind === 'all' ? plural(all.length, 'open card') : `${KIND[kind].filter} · ${rows.length} of ${all.length}`} right="NEWEST FIRST" className="grow">
            <div className="scroll">
              {rows.map((c) => (
                <button key={c.key} type="button" className={c.key === card?.key ? 'crow on' : 'crow'} onClick={() => setSel(c.key)} data-card={c.kind}>
                  <span className="grow">
                    <span className="ktag">{KIND[c.kind].tag}</span>
                    <span className="t" style={{ display: 'block' }}>
                      <MuText>{titleOf(c)}</MuText>
                    </span>
                    <span className="s" style={{ display: 'block' }}>
                      {summaryOf(c)}
                    </span>
                  </span>
                  <span className="r">
                    <span className="w">{when(c.at)}</span>
                    {stateOf(c)}
                  </span>
                </button>
              ))}
              {view.status === 'ready' && !rows.length && <Caption>No open cards. Every device agrees.</Caption>}
            </div>
          </Panel>
        </div>
        <div className="lt-col">{card && <CardDetail c={card} onPick={(i) => void pick(card, i)} />}</div>
      </div>
    </>
  );
}

function Who({ w }: { w: SyncWho }) {
  return (
    <div className="who2">
      {w.operator && (
        <span className="lt-avatar" aria-hidden="true">
          {initials(w.operator)}
        </span>
      )}
      <span>
        <span className="dv">{w.device}</span>
        {w.operator ? ` · ${w.operator}` : ''}
      </span>
      <span className="tm">{when(w.at)}</span>
    </div>
  );
}

function Head({ c, sub, mark }: { c: SyncCardView; sub: string; mark: ReactNode }) {
  return (
    <div className="head">
      <div style={{ minWidth: 0 }}>
        <span className="ktag">{KIND[c.kind].tag}</span>
        <h2>
          <MuText>{titleOf(c)}</MuText>
        </h2>
        <div className="sub">
          <MuText>{sub}</MuText>
        </div>
      </div>
      {mark}
    </div>
  );
}

function Picks({ labels, fail, onPick, note }: { labels: string[]; fail?: boolean[]; onPick: (i: number) => void; note: string }) {
  return (
    <>
      <div className="grow-space" />
      <div className="pick">
        {labels.map((l, i) => (
          <Button key={i} className={fail?.[i] ? 'fail' : undefined} onClick={() => onPick(i)}>
            <MuText>{l}</MuText> <kbd>{i + 1}</kbd>
          </Button>
        ))}
      </div>
      <p className="cap mt">{note}</p>
    </>
  );
}

function CardDetail({ c, onPick }: { c: SyncCardView; onPick: (i: number) => void }) {
  return (
    <Panel className="grow lt-card" key={c.key}>
      {c.kind === 'fork' ? <Fork c={c} onPick={onPick} /> : c.kind === 'value' ? <Value c={c} onPick={onPick} /> : c.kind === 'register' ? <Register c={c} onPick={onPick} /> : <Deleted c={c} onPick={onPick} />}
    </Panel>
  );
}

function Fork({ c, onPick }: { c: Extract<SyncCardView, { kind: 'fork' }>; onPick: (i: number) => void }) {
  const win = c.sides.find((s) => s.stands) ?? c.sides[0]!;
  const other = c.sides.find((s) => s !== win);
  const twoWays = c.how === 'picks disagree';
  const picks = c.sides.flatMap((s) => s.picks.map((p) => ({ ...p, side: s })));
  return (
    <>
      <Head c={c} sub={`${c.chipType} · the phone and the laptop logged different results ${c.after ? `after ${c.after}` : 'at check-in'}`} mark={twoWays ? <span className="mk two">Picked two ways</span> : <span className="mk prov">Provisional</span>} />
      <div className="sides">
        {c.sides.map((s, i) => (
          <ForkSide key={i} s={s} picked={c.how !== 'provisional'} />
        ))}
      </div>
      <div className="mt">
        <Hint>
          {twoWays ? (
            <>
              {picks.map((p, i) => `${i ? ' and ' : ''}${p.operator ?? 'Someone'} picked ${p.side.short} on ${p.device}`).join('')} on two devices. The latest pick stands until a new pick that has seen both closes the card.
            </>
          ) : (
            <>
              The earliest, <b>{win.short}</b> at {timeOf(win.events[0]!.at)}, stands until you pick.
              {other ? ` Keep ${other.short}: ${EFFECT[other.type] ?? 'its result counts instead.'}` : ''}
            </>
          )}
        </Hint>
      </div>
      <Picks labels={c.sides.map((s) => `Keep ${s.short}`)} fail={c.sides.map((s) => s.tone === 'fail')} onPick={onPick} note={PICK_NOTE} />
    </>
  );
}

function ForkSide({ s, picked }: { s: SyncForkSide; picked: boolean }) {
  return (
    <div className={s.stands ? 'side win' : 'side'}>
      <span className={`act ${s.tone}`}>
        <MuText>{s.label}</MuText>
      </span>
      {s.reason && <div className="was">Reason · {s.reason}</div>}
      {s.events.map((w, i) => (
        <Who key={i} w={w} />
      ))}
      {s.picks.map((p, i) => (
        <div key={i} className="who2 picked">
          <span>
            Picked by <b>{p.operator ?? '—'}</b> · {p.device}
          </span>
          <span className="tm">{when(p.at)}</span>
        </div>
      ))}
      <div className="then">{s.then.length ? `Then: ${s.then.join(' · ')}` : `If kept: ${EFFECT[s.type] ?? 'its result counts.'}`}</div>
      <div>{s.stands ? <span className="mk prov">{picked ? 'Stands · latest pick' : 'Stands until you pick'}</span> : <span className="mk cf">Not counted</span>}</div>
    </div>
  );
}

function Value({ c, onPick }: { c: Extract<SyncCardView, { kind: 'value' }>; onPick: (i: number) => void }) {
  const u = c.unit ? ` ${c.unit}` : '';
  return (
    <>
      <Head c={c} sub={`${c.chipCode ?? ''} · ${c.field} · the same reading was fixed on the phone and on the laptop`} mark={<span className="mk prov">Provisional</span>} />
      <div className="sides">
        {c.sides.map((s, i) => (
          <div key={i} className={s.stands ? 'side win' : 'side'}>
            <span className="lb" style={{ margin: 0 }}>
              Fixed to
            </span>
            <div className="big">
              {s.value}
              {c.unit && (
                <small>
                  <MuText>{c.unit}</MuText>
                </small>
              )}
            </div>
            {c.old != null && (
              <div className="was">
                <s>{c.old}</s> → <MuText>{`${s.value}${u}`}</MuText>
              </div>
            )}
            {s.heads.map((w, j) => (
              <Who key={j} w={w} />
            ))}
            {s.removal != null && (
              <div className="then">
                <MuText>{`Removed this pass ${formatRemoval(s.removal)}${u}`}</MuText>
                {s.passAverage != null && (
                  <>
                    {' · '}
                    <MuText>{`pass average ${formatRemoval(s.passAverage)}${u}`}</MuText>
                  </>
                )}
              </div>
            )}
            <div>{s.stands ? <span className="mk prov">Shows until you pick · latest</span> : <span className="mk">Kept in the edit log</span>}</div>
          </div>
        ))}
      </div>
      <div className="mt">
        <Hint tone="cyan">Picking writes a fix on top of both. The pass, the next pass and the slot map recalculate on this laptop.</Hint>
      </div>
      <Picks labels={c.sides.map((s) => `Keep ${s.value}`)} onPick={onPick} note={PICK_NOTE} />
    </>
  );
}

function Register({ c, onPick }: { c: Extract<SyncCardView, { kind: 'register' }>; onPick: (i: number) => void }) {
  const slots = c.field === 'slots';
  const recipe = c.field === 'current recipe';
  const sub = c.setup ? `${c.what} · two devices each saved a different ${recipe ? 'current recipe' : 'current setup'}` : slots ? `${c.chipType ?? ''} fixture · made on two devices with different slot counts` : `${c.field} set two ways on two devices`;
  const keep = (s: (typeof c.sides)[number]) => (c.setup ? (s.origin?.startsWith('From the') ? `Keep template ${s.value}` : `Keep ${s.value} from ${s.heads[0]?.device ?? ''}`) : `Keep ${s.value}${slots ? ' slots' : ''}`);
  return (
    <>
      <Head c={c} sub={sub} mark={<span className="mk prov">Provisional</span>} />
      <div className="sides">
        {c.sides.map((s, i) => (
          <div key={i} className={s.stands ? 'side win' : 'side'}>
            <span className="lb" style={{ margin: 0 }}>
              {c.setup ? s.origin : c.field}
            </span>
            <div className="big">
              {s.value}
              {slots && <small>slots</small>}
            </div>
            {s.heads.length > 1 ? <Who w={{ ...s.heads[0]!, device: devicesOf(s.heads) }} /> : s.heads.map((w, j) => <Who key={j} w={w} />)}
            {c.setup && (
              <div className="then">
                Chips logged with it <b>{s.chips}</b> · they keep it either way
              </div>
            )}
            <div>{s.stands ? <span className="mk prov">Shows until you pick · latest</span> : <span className="mk">Kept · not current</span>}</div>
          </div>
        ))}
      </div>
      {c.history && (
        <div className="mt">
          <span className="lb">
            {c.what} {recipe ? 'recipe' : 'setup'} history · every version is kept
          </span>
          <table className="lt-tbl">
            <thead>
              <tr>
                <th>Version</th>
                <th>Made on</th>
                <th className="r">When</th>
              </tr>
            </thead>
            <tbody>
              {c.history.map((h, i) => (
                <tr key={i}>
                  <td className="am">{h.version}</td>
                  <td>{h.madeOn}</td>
                  <td className="r m">{when(h.at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {slots && (
        <div className="mt">
          <Hint tone="cyan">{`${c.what} has ${c.runs ? plural(c.runs, 'run') : 'no runs'}, so neither choice changes logged data. A run started later uses the kept slot count.`}</Hint>
        </div>
      )}
      <Picks labels={c.sides.map(keep)} onPick={onPick} note={c.setup ? (recipe ? 'New runs use the recipe you keep. Every version and every run stay as they are.' : 'New check-ins use the version you keep. Both versions and every chip stay as they are.') : PICK_NOTE} />
    </>
  );
}

function Deleted({ c, onPick }: { c: Extract<SyncCardView, { kind: 'deleted' }>; onPick: (i: number) => void }) {
  return (
    <>
      <Head c={c} sub={`${c.chipType} · deleted on one laptop while another logged on it`} mark={<span className="mk">Delete stands</span>} />
      <div className="sides">
        <div className="side win">
          <span className="act fail">Deleted</span>
          <Who w={c.deleted} />
          <div className="then">It had seen up to: {c.deleted.sawUpTo ?? '—'}</div>
          <div>
            <span className="mk prov">Stands · chip hidden</span>
          </div>
        </div>
        <div className="side">
          <span className="act pass">Logged after</span>
          <div className="was">
            <MuText>{c.after.label}</MuText>
          </div>
          <Who w={c.after} />
          <div className="then">{c.after.device} had not merged the delete yet.</div>
          <div>
            <span className="mk">Kept in the history</span>
          </div>
        </div>
      </div>
      <div className="mt">
        <Hint>Restore brings the chip back with every record, the check-out included. Keep deleted hides it again; nothing is erased either way.</Hint>
      </div>
      <Picks labels={['Restore', 'Keep deleted']} fail={[false, true]} onPick={onPick} note={PICK_NOTE} />
    </>
  );
}
