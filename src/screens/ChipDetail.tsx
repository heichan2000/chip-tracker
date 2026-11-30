import { useEffect, useState } from 'react';
import { useApp } from '../app/AppContext';
import { useNav } from '../app/nav';
import type { ScreenProps } from '../app/screens';
import { useView } from '../app/useView';
import type { ChipDetailView, ChipId, TimelineItem } from '../data';
import { Body, Button, Caption, formatUm, KV, Mu, MuText, Panel, Photo, SaveButton, Screen, useToast } from '../ui';
import { ChipBadge, formatWhen, isDemo, openNext } from './lookupParts';

export function ChipDetail({ params }: ScreenProps<'ChipDetail'>) {
  const view = useView((a) => a.chipDetail(params.chipId as ChipId), [params.chipId]);
  const d = view.data;
  return (
    <Screen title={d?.chipCode ?? 'Chip'} sub={d ? `${d.chipName ? d.chipName + ' · ' : ''}${d.chipType.name} · setup v${d.setupVersion}` : ' '} back>
      <Body>
        {view.status === 'error' && (
          <Panel title="Could not load this chip">
            <Caption>{view.error.message}</Caption>
          </Panel>
        )}
        {d && <Detail d={d} reload={view.reload} />}
      </Body>
    </Screen>
  );
}

const ROUTE_CLASS: Record<ChipDetailView['route'][number]['state'], string | undefined> = { done: 'd', current: 'c', failed: 'f', todo: undefined };

function Detail({ d, reload }: { d: ChipDetailView; reload: () => void }) {
  const { adapter } = useApp();
  const nav = useNav();
  const toast = useToast();
  const checkIn = d.route[0]?.label ?? 'Check-In';
  const a = d.nextAction;
  const lastMount = d.timeline.map((t) => t.kind).lastIndexOf('mounted');
  // The device shows once the chip was logged on more than one (a laptop team); the phone alone never shows it.
  const devices = new Set(d.timeline.map((t) => t.device).filter(Boolean)).size;
  // A per-chip step shows once the chip has been through it, or once anything was logged there.
  const reached = new Set(d.route.filter((r) => r.state === 'done').map((r) => r.role));
  const steps = d.steps.filter((s) => s.values.length > 0 && (reached.has(s.role) || s.values.some((v) => v.value != null)));

  return (
    <>
      <Panel>
        <div className="ph">
          <ChipBadge badge={d.badge} />
          {isDemo() && <span className="tag">SAMPLE DATA</span>}
          {d.card && <span className="mk card">Sync card · provisional</span>}
        </div>
        <KV k="Now" v={d.now} />
        {d.start && <KV k={`${d.start.label} at ${checkIn}`} v={<Value n={d.start.value} unit={d.start.unit} />} />}
        <KV k="Latest reading" v={<Value n={d.latest?.value ?? null} unit={d.latest?.unit ?? null} />} />
        <div className="route-wrap">
          <div className="route" role="img" aria-label={`Route: ${d.route.map((r) => `${r.label} ${r.state}`).join(', ')}`}>
            {d.route.map((r) => (
              <i key={r.role} className={ROUTE_CLASS[r.state]} />
            ))}
          </div>
          <div className="route-labels" aria-hidden="true">
            {d.route.map((r) => (
              <span key={r.role} className={r.state === 'current' || r.state === 'failed' ? `${ROUTE_CLASS[r.state]} up` : 'up'}>
                <MuText>{r.label}</MuText>
              </span>
            ))}
          </div>
        </div>
        {a && (
          <div className={d.card ? 'mt grid2' : 'mt'}>
            {a.kind === 'check_out' ? (
              <SaveButton
                onSave={() => adapter.checkOut(d.chipId)}
                onDone={() => {
                  toast(`${d.chipCode} checked out`);
                  reload();
                }}
              >
                {a.label}
              </SaveButton>
            ) : (
              <Button full onClick={() => openNext(nav, 'push', a, d)}>
                {a.label}
              </Button>
            )}
            {d.card && <OpenCard cardKey={d.card} />}
          </div>
        )}
        {!a && d.card && (
          <div className="mt">
            <OpenCard cardKey={d.card} />
          </div>
        )}
      </Panel>

      <Panel title="History" delay={1}>
        <div className="tlr">
          {d.timeline.map((t, i) => (
            <Event key={i} t={t} open={i === lastMount} showDevice={devices > 1} />
          ))}
          {a && (
            <div className="ev now">
              <div className="w1">NOW</div>
              <div className="w2">
                <MuText>{d.now}</MuText>
              </div>
            </div>
          )}
        </div>
      </Panel>

      <Photos d={d} />

      {steps.map((s, i) => (
        <Panel key={s.role} title={s.name} delay={i < 2 ? ((3 + i) as 3 | 4) : 5}>
          {s.values.map((v) => (
            <KV key={v.field.id} k={v.field.label} v={v.display} />
          ))}
        </Panel>
      ))}
    </>
  );
}

function Value({ n, unit }: { n: number | null; unit: string | null }) {
  return (
    <>
      {formatUm(n)}
      {n != null && unit ? (
        <>
          {' '}
          <Mu>{unit}</Mu>
        </>
      ) : null}
    </>
  );
}

/** When, who and where: "Today 07:48 · Mina · DESK-1". Rows from before operators existed show no name (rule 8). */
const when = (t: TimelineItem, showDevice: boolean) => [formatWhen(t.at), t.by, showDevice ? t.device : null].filter(Boolean).join(' · ');

/** Both sides of a sync card stay in the history, marked (Jin's answer 5); only applied events count. design: sync-v1 board 22. */
const MARK = { duplicate: 'dup', conflict: 'cf', waiting: 'dup', invalid: 'cf' } as const;
function Marks({ t }: { t: TimelineItem }) {
  if (t.mergeState === 'duplicate') return <div className="mks"><span className="mk dup">Duplicate</span>{t.duplicateOf ? `Same as ${t.duplicateOf}’s · counted once` : 'Counted once'}</div>;
  if (t.mergeState === 'conflict') return <div className="mks"><span className="mk cf">Conflict</span>Not counted unless picked</div>;
  if (t.mergeState === 'waiting') return <div className="mks"><span className="mk">Waiting</span>Its earlier rows have not arrived</div>;
  if (t.mergeState === 'invalid') return <div className="mks"><span className="mk cf">Not counted</span>It does not follow the chip’s story</div>;
  if (t.cardKey) return <div className="mks"><span className="mk prov">Provisional</span>Stands until a pick</div>;
  return null;
}

function OpenCard({ cardKey }: { cardKey: string }) {
  const nav = useNav();
  return (
    <Button variant="secondary" onClick={() => nav.goto('home', [{ screen: 'Home' }, { screen: 'SyncCards', params: { key: cardKey } }])}>
      OPEN CARD
    </Button>
  );
}

function Event({ t, open: initiallyOpen, showDevice }: { t: TimelineItem; open: boolean; showDevice: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  const mark = t.mergeState && t.mergeState !== 'applied' ? MARK[t.mergeState] : t.cardKey ? 'pv' : '';
  const cls = ['ev', t.tone !== 'normal' ? t.tone : '', mark].join(' ').trim();
  const passes = t.passes;
  if (!passes) {
    return (
      <div className={cls}>
        <div className="w1">{when(t, showDevice)}</div>
        <div className="w2">
          <MuText>{t.text}</MuText>
        </div>
        <Marks t={t} />
      </div>
    );
  }
  const phases = [...new Set(passes.map((p) => p.phaseLabel))].join(' · ');
  return (
    <div className={cls}>
      <div className="w1">{when(t, showDevice)}</div>
      <button type="button" className="xp" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>
          <MuText>{t.text}</MuText>
        </span>
        <span className="arr" aria-hidden="true">
          {open ? '▴' : '▾'}
        </span>
      </button>
      <div className="w3">
        <MuText>{passes.length ? `${passes.length} ${passes.length === 1 ? 'pass' : 'passes'} · ${phases}` : 'No passes yet'}</MuText>
      </div>
      <Marks t={t} />
      {open && passes.length > 0 && (
        <div className="passes pop" role="table" aria-label="Passes on this run">
          <div className="kv hd" role="row">
            <span>PASS · FILM</span>
            <span>AFTER · REMOVED</span>
          </div>
          {passes.map((p) => (
            <div className="kv" role="row" key={p.passId}>
              <span>
                {p.passNo} · <MuText>{p.phaseLabel}</MuText>
                {p.edited ? ' · edited' : ''}
                {p.by ? ` · ${p.by}` : ''}
              </span>
              <span>
                {formatUm(p.value)} · <span className="ok">{formatUm(p.removal)}</span>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Photos({ d }: { d: ChipDetailView }) {
  const { native } = useApp();
  const nav = useNav();
  const [src, setSrc] = useState<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    Promise.all(d.photos.map(async (p) => [p.photoId, await native.photoSrc(p.relPath)] as const)).then(
      (pairs) => live && setSrc(Object.fromEntries(pairs)),
      () => {}, // a missing file shows the striped placeholder
    );
    return () => {
      live = false;
    };
  }, [d.photos, native]);
  return (
    <Panel title={`Photos · ${d.photos.length}`} delay={2}>
      <div className="grid3 thumbs">
        {d.photos.map((p) => {
          const tags = [p.kind, ...p.labels, p.afterPass != null ? `P${p.afterPass}` : null].filter(Boolean).join(' · ');
          return (
            <Photo
              key={p.photoId}
              src={src[p.photoId] || undefined}
              label={
                <span className="up">
                  <MuText>{tags || formatWhen(p.takenAt)}</MuText>
                </span>
              }
            />
          );
        })}
        <Photo label="+ ADD" onClick={() => nav.push('Photo', { chipId: d.chipId })} />
      </div>
    </Panel>
  );
}
