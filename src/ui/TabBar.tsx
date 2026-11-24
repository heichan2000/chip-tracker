import type { CSSProperties } from 'react';
import { Icon, type IconName } from './Icon';

export interface TabItem<T extends string> {
  id: T;
  label: string;
  icon: IconName;
}

/** Bottom navigation (72px). The amber indicator slides to the active tab. */
export function TabBar<T extends string>({ tabs, active, onSelect }: { tabs: readonly TabItem<T>[]; active: T; onSelect: (id: T) => void }) {
  const index = Math.max(0, tabs.findIndex((t) => t.id === active));
  const ind = { width: `${100 / tabs.length}%`, transform: `translateX(${index * 100}%)` } as CSSProperties;
  return (
    <nav className="tabbar" aria-label="Main" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
      <span className="tind" style={ind} aria-hidden="true" />
      {tabs.map((t) => (
        <button key={t.id} type="button" className={t.id === active ? 'tab on' : 'tab'} aria-current={t.id === active ? 'page' : undefined} onClick={() => onSelect(t.id)}>
          <Icon name={t.icon} />
          {t.label}
        </button>
      ))}
    </nav>
  );
}

/** 60px amber scan button, bottom right above the tab bar. */
export function Fab({ onClick, label = 'Scan a chip barcode' }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" className="fab" aria-label={label} onClick={onClick}>
      <Icon name="scan" />
    </button>
  );
}
