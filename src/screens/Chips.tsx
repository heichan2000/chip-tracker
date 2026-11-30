import { useState } from 'react';
import { useApp } from '../app/AppContext';
import { useNav } from '../app/nav';
import type { ScreenProps } from '../app/screens';
import { useView } from '../app/useView';
import type { ChipGroup, ChipTypeId } from '../data';
import { Body, Caption, IconButton, MuText, Panel, Row, Screen, useToast } from '../ui';
import { BarcodeInput, ChipBadge, isDemo } from './lookupParts';

const GROUPS: readonly [ChipGroup, string][] = [
  ['all', 'ALL'],
  ['in_progress', 'IN PROGRESS'],
  ['rework', 'REWORK'],
  ['done', 'DONE'],
  ['fail_reject', 'FAIL / REJECT'],
];
/** Rows rendered at once; the title says when more match. */
const SHOW = 100;

export function Chips(_props: ScreenProps<'Chips'>) {
  const nav = useNav();
  const { adapter } = useApp();
  const toast = useToast();
  const [type, setType] = useState<ChipTypeId | 'all'>('all');
  const [group, setGroup] = useState<ChipGroup>('all');
  const [query, setQuery] = useState('');
  const types = useView((a) => a.listChipTypes(), []);
  const list = useView((a) => a.chips({ chipTypeId: type, group, query }), [type, group, query]);

  const all = types.data?.reduce((n, t) => n + t.chips, 0);
  const rows = list.data?.rows ?? [];
  const shown = rows.slice(0, SHOW);
  const open = (chipId: (typeof rows)[number]['chipId']) => nav.push('ChipDetail', { chipId });
  // Enter (a scanner ends every code with it) opens an exact ID match, else the only row left.
  const find = async (v: string) => {
    try {
      const r = await adapter.scanLookup(v);
      if (r.found) open(r.chipId);
      else if (rows.length === 1) open(rows[0]!.chipId);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Screen title="Chips" sub={all == null ? ' ' : `${all} ${all === 1 ? 'chip' : 'chips'}${isDemo() ? ' · sample data' : ''}`}>
      <div className="filt">
        <div className="q">
          <label className="sr-only" htmlFor="ch-q">
            Search chips
          </label>
          <BarcodeInput
            id="ch-q"
            value={query}
            onChange={setQuery}
            onEnter={find}
            placeholder="Search chip ID"
          />
          <IconButton icon="scan" label="Scan to find" large onClick={() => nav.push('Scan')} />
        </div>
        <div className="seg" role="radiogroup" aria-label="Chip type">
          {[{ id: 'all' as const, name: 'All' }, ...(types.data ?? [])].map((t) => (
            <button key={t.id} type="button" role="radio" aria-checked={type === t.id} className={type === t.id ? 'chip on' : 'chip'} onClick={() => setType(t.id)}>
              <span className="up">
                <MuText>{t.name}</MuText>
              </span>
            </button>
          ))}
        </div>
        <div className="hscroll" role="radiogroup" aria-label="Status">
          {GROUPS.map(([g, label]) => (
            <button key={g} type="button" role="radio" aria-checked={group === g} className={group === g ? 'chip on' : 'chip'} onClick={() => setGroup(g)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <Body>
        {list.status === 'error' ? (
          <Panel title="Could not load chips">
            <Caption>{list.error.message}</Caption>
          </Panel>
        ) : (
          <Panel
            className="list"
            title={list.data ? `${list.data.total} ${list.data.total === 1 ? 'chip' : 'chips'}${list.data.total > SHOW ? ` · first ${SHOW} shown` : ''}` : ' '}
            tag={isDemo() ? 'SAMPLE DATA' : undefined}
          >
            {shown.map((r) => (
              <Row
                key={r.chipId}
                title={<span className="amb">{r.chipCode}</span>}
                sub={r.reworkCount > 0 && r.status !== 'waiting_mount' ? `${r.now} · rework ×${r.reworkCount}` : r.now}
                right={<ChipBadge badge={r.badge} />}
                onClick={() => open(r.chipId)}
                label={`${r.chipCode}, ${r.badge.label}`}
              />
            ))}
            {list.data && rows.length === 0 && <Caption>No chips match.</Caption>}
          </Panel>
        )}
      </Body>
    </Screen>
  );
}
