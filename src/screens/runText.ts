import { formatDuration, type FieldValueView, type PhaseView, type RecipeRef, type SlotState } from '../data';
import { BLANK, formatNum, slotCode } from '../ui';

/** A chip ID for a reading row: whole when it fits 14 characters, else its end ("…W24A-118-0047-R" style). */
export const shortCode = (code: string | null): string => (code ? slotCode(code, 14) : '');

export const recipeName = (r: RecipeRef | null): string => (r ? `Recipe ${r.label}` : 'the recipe');

/** A reading at or under the recipe switch point of the phase. */
export const isNear = (phase: PhaseView | null | undefined, v: number | null): boolean => v != null && phase?.switchAt != null && v <= phase.switchAt;

/** Caption under the film phase chips, from the setup and the recipe. */
export function phaseNote(p: PhaseView, recipe: RecipeRef | null): string {
  if (!p.used) return `${p.label} · not used in ${recipeName(recipe)}`;
  const parts = [p.label, p.oneAtATime ? 'one at a time' : 'batch'];
  if (p.switchNote) parts.push(`switch at ${p.switchNote} left`);
  if (p.isPolish) parts.push('polish to the square');
  return parts.join(' · ');
}

/** Film switch advice. `near` = slot numbers at or under the switch point; `nextPass` words it for pass entry. */
export function switchHint(phase: PhaseView | null, near: readonly number[], switchTo: PhaseView | null, recipe: RecipeRef | null, nextPass = false): string {
  if (!phase) return 'Pick the film phase for the next pass.';
  if (!phase.used) return `${phase.label} is not part of ${recipeName(recipe)}.`;
  if (phase.isPolish) return phase.oneAtATime ? 'Polish to the square, one chip at a time.' : 'Batch polish to the square. Log each polish as a pass.';
  if (phase.switchAt == null) return `No switch point for ${phase.label} in ${recipeName(recipe)}.`;
  if (!near.length) return `No slot near the switch point yet. Stay on ${phase.label}.`;
  const band = phase.switchNote ?? `${phase.switchAt} µm`;
  const to = switchTo ? `switch to ${switchTo.label}` : 'switch film';
  return `Slot ${near.join(', ')} within ${band} of the square. ${recipeName(recipe)}: ${to}${nextPass ? ' next pass' : ''}.`;
}

const OFF: Record<SlotState, string> = { running: 'running', stand_by: 'STAND BY', rework: 'REWORK', fail: 'FAIL', unmounted: 'FINAL', empty: 'EMPTY' };
/** Word shown in a slot that is not running. */
export const offWord = (s: SlotState): string => OFF[s];

/** "3:00 · 300 rpm" style summary of a pass's numeric batch values; blanks read "time —". */
export function batchSummary(batch: readonly FieldValueView[]): string {
  return batch
    .filter((v) => v.field.type === 'number')
    .map((v) => {
      const label = v.field.label.toLowerCase();
      if (typeof v.value !== 'number') return `${label} ${BLANK}`;
      if (v.field.binding === 'duration') return formatDuration(v.value);
      const n = formatNum(v.value, Number.isInteger(v.value) ? 0 : 1);
      return v.field.unit ? `${n} ${v.field.unit}` : `${label} ${n}`;
    })
    .join(' · ');
}

/** "Today 14:05" or "Nov 22 14:05" in local time. */
export function whenText(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const sameDay = d.toDateString() === now.toDateString();
  return `${sameDay ? 'Today' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${hm}`;
}

/** Seconds from "3:00", "3:5" or digits typed on a number pad ("300" = 3:00, "45" = 0:45). Blank or junk → null. */
export function parseDuration(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const m = /^(\d+):(\d{1,2})$/.exec(t) ?? /^(\d*?)(\d{1,2})$/.exec(t);
  if (!m) return null;
  const secs = Number(m[2]);
  return secs < 60 ? Number(m[1] || 0) * 60 + secs : null;
}
