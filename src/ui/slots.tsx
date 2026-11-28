import type { CSSProperties, ReactNode } from 'react';

/** done = reached the square (cyan value), near = near a film switch (amber), out = off the fixture, empty = no chip. */
export type SlotState = 'done' | 'near' | 'out' | 'empty';

export interface SlotView {
  /** Slot number as printed on the fixture (1..n). */
  n: number;
  /** Chip short ID or name, top right. */
  chip?: ReactNode;
  /** Main value (a reading, a status word). Use formatUm(...) so blanks show "—". */
  value?: ReactNode;
  state?: SlotState;
  /** Screen-reader label, e.g. "Slot 3, LPDN2-0043, 37.2 µm left". */
  label: string;
}

/** Slot map columns: 3 for up to 6 slots, 4 above. */
export const slotColumns = (slots: number) => (slots <= 6 ? 3 : 4);

/** Mono characters of a chip ID that fit one slot cell on a 390px phone: about 86px wide in 3 columns, 58px in 4. */
export const slotChars = (columns: number) => (columns <= 3 ? 10 : 6);

/**
 * A chip ID that fits `chars` characters. The chip type prefix becomes "#" ("LPDN2-0041" → "#0041"),
 * then a longer ID keeps its end, the part that tells chips apart: "…18-0047-R".
 * Show the full ID in the aria-label and the selected-slot line.
 */
export function slotCode(code: string, chars: number, typeName?: string): string {
  const prefix = typeName ? `${typeName.toUpperCase()}-` : null;
  const s = prefix && code.length > prefix.length && code.toUpperCase().startsWith(prefix) ? `#${code.slice(prefix.length)}` : code;
  return s.length <= chars ? s : `…${s.slice(-(chars - 1))}`;
}

/** Fixture slot map. 3 columns for up to 6 slots, 4 above. Tapping selects (cyan). */
export function SlotMap({ slots, selected, onSelect, columns }: { slots: readonly SlotView[]; selected?: number | null; onSelect?: (index: number) => void; columns?: number }) {
  const c = columns ?? slotColumns(slots.length);
  const style = { gridTemplateColumns: `repeat(${c}, minmax(0, 1fr))` } as CSSProperties;
  return (
    <div className={c > 3 ? 'slots dense' : 'slots'} style={style}>
      {slots.map((s, i) => {
        const cls = ['slot', s.state ?? '', selected === i ? 'cur' : ''].join(' ').trim();
        const inner = (
          <>
            <span className="top">
              <span className="n">{s.n}</span>
              {s.chip != null && <span className="c">{s.chip}</span>}
            </span>
            <span className="v">{s.value}</span>
          </>
        );
        return onSelect ? (
          <button key={i} type="button" className={cls} aria-label={s.label} aria-pressed={selected === i} onClick={() => onSelect(i)}>
            {inner}
          </button>
        ) : (
          <div key={i} className={cls} aria-label={s.label} role="img">
            {inner}
          </div>
        );
      })}
    </div>
  );
}

/** r = running, p = stand by, w = rework, f = fail, null = empty. */
export type MiniCell = 'r' | 'p' | 'w' | 'f' | null;

/** Small status grid on a fixture card. Up to 8 per row. */
export function MiniSlots({ cells, label }: { cells: readonly MiniCell[]; label?: string }) {
  const style = { gridTemplateColumns: `repeat(${Math.min(8, Math.max(1, cells.length))}, minmax(0, 1fr))` } as CSSProperties;
  return (
    <span className="mini" style={style} role="img" aria-label={label}>
      {cells.map((c, i) => (
        <i key={i} className={c ?? undefined} />
      ))}
    </span>
  );
}

export const ROUTE_STEPS = ['CHECK-IN', 'MOUNT', 'GRIND & POLISH', 'FINAL', 'CHECK-OUT'] as const;

/** Route progress: steps before `current` are done (cyan), `current` is amber. current = 5 means all done. */
export function RouteProgress({ current, labels }: { current: number; labels?: boolean }) {
  return (
    <div>
      <div className="route" role="img" aria-label={current >= ROUTE_STEPS.length ? 'Route complete' : `Route step ${current + 1} of ${ROUTE_STEPS.length}: ${ROUTE_STEPS[current]}`}>
        {ROUTE_STEPS.map((s, i) => (
          <i key={s} className={i < current ? 'd' : i === current ? 'c' : undefined} />
        ))}
      </div>
      {labels && (
        <div className="route-labels" aria-hidden="true">
          {ROUTE_STEPS.map((s, i) => (
            <span key={s} className={i === current ? 'c' : undefined}>
              {s}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Progress / chart bar: grows from the left. value is a 0..1 fraction. */
export function Track({ value, tone, delayMs }: { value: number; tone?: 'amber' | 'fail'; delayMs?: number }) {
  const pct = Math.max(0, Math.min(1, value)) * 100;
  return (
    <div className="track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
      <div className={tone ? `bar-f ${tone}` : 'bar-f'} style={{ width: `${pct}%`, animationDelay: delayMs ? `${delayMs}ms` : undefined }} />
    </div>
  );
}
