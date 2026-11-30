import { useState } from 'react';
import { useApp } from '../app/AppContext';
import { useNav } from '../app/nav';
import type { ScreenProps } from '../app/screens';
import { useView } from '../app/useView';
import type { ChipGroup, ChipId, ChipTypeId } from '../data';
import { Caption, Chip, Panel, useToast } from '../ui';
import { ChipDetail } from '../screens/ChipDetail';
import { BarcodeInput, ChipBadge, formatWhen } from '../screens/lookupParts';
import { LaptopBar } from './parts';
import './chips.css';

const GROUPS: readonly [ChipGroup, string][] = [
  ['all', 'All'],
  ['in_progress', 'In progress'],
  ['rework', 'Rework'],
  ['done', 'Done'],
  ['fail_reject', 'Fail / reject'],
  ['card', 'Has a sync card'],
];
const SHOW = 300;

/** Chips table with the chip's detail beside it. Rows are row-dense (32px). design: laptop-v1 board 10. */
export function LaptopChips({ params }: ScreenProps<'Chips'> | ScreenProps<'ChipDetail'>) {
  const nav = useNav();
  const toast = useToast();
  const { adapter } = useApp();
  const selected = (params as { chipId?: string } | undefined)?.chipId as ChipId | undefined;
  const [type, setType] = useState<ChipTypeId | 'all'>('all');
  const [group, setGroup] = useState<ChipGroup>('all');
  const [query, setQuery] = useState('');
  const types = useView((a) => a.listChipTypes(), []);
  const list = useView((a) => a.chips({ chipTypeId: type, group, query }), [type, group, query]);
  const all = types.data?.reduce((n, t) => n + t.chips, 0);
  const rows = list.data?.rows ?? [];

  const open = (chipId: ChipId) => (selected ? nav.replace('ChipDetail', { chipId }) : nav.push('ChipDetail', { chipId }));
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
    <>
      <LaptopBar title="Chips" sub={all == null ? ' ' : [`${all} ${all === 1 ? 'chip' : 'chips'}`, ...(types.data ?? []).map((t) => `${t.chips} ${t.name}`)].join(' · ')} />
      <div className={selected ? 'lt-body lt-chips with-detail' : 'lt-body lt-chips'}>
        <div className="lt-col">
          <div className="lt-chips-filt">
            <BarcodeInput id="lt-chips-q" value={query} onChange={setQuery} onEnter={find} placeholder="Search chip ID" label="Search chips" />
            <div className="seg" role="radiogroup" aria-label="Chip type">
              <Chip on={type === 'all'} onClick={() => setType('all')}>
                All {all ?? ''}
              </Chip>
              {(types.data ?? []).map((t) => (
                <Chip key={t.id} on={type === t.id} onClick={() => setType(t.id)}>
                  {t.name} {t.chips}
                </Chip>
              ))}
            </div>
          </div>
          <div className="lt-chips-groups" role="radiogroup" aria-label="Status">
            <span className="lb">Status</span>
            {GROUPS.map(([g, label]) => (
              <button key={g} type="button" role="radio" aria-checked={group === g} className={group === g ? 'chip on' : 'chip'} onClick={() => setGroup(g)}>
                {label}
              </button>
            ))}
          </div>
          <Panel title={`${rows.length} ${rows.length === 1 ? 'chip' : 'chips'}`} right="NEWEST FIRST" className="grow">
            {rows.length === 0 ? (
              <Caption>{list.status === 'loading' ? ' ' : 'No chips match.'}</Caption>
            ) : (
              <div className="scroll">
                <table className="lt-tbl" data-dense>
                  <thead>
                    <tr>
                      <th>Chip ID</th>
                      <th>Status</th>
                      <th>Sync</th>
                      <th>Where now</th>
                      <th className="r">Updated</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(0, SHOW).map((r) => (
                      <tr key={r.chipId} className={['click', r.chipId === selected ? 'sel' : ''].join(' ').trim()} onClick={() => open(r.chipId)}>
                        <td className="id">{r.chipCode}</td>
                        <td>
                          <ChipBadge badge={r.badge} />
                        </td>
                        <td>{r.card && <span className="mk card">Card</span>}</td>
                        <td>{r.now}</td>
                        <td className="r m">{formatWhen(r.updatedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
        {selected && (
          <aside className="lt-detail" aria-label="Chip detail">
            <ChipDetail params={{ chipId: selected }} />
          </aside>
        )}
      </div>
    </>
  );
}
