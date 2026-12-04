/**
 * Device labels (G1). A label is the `devices.label` register; a device that has
 * not synced its row yet shows "Device" and the start of its id. Two devices with one label add the first
 * four characters of their ids, as in "LAPTOP-7 · a1b2" (design section 7).
 */
import { nameKey } from '../identity';
import type { SqlTransport } from '../transport';

type Query = SqlTransport['query'];

export type Labels = (deviceId: string) => string;

export async function deviceLabels(q: Query, me: string, myLabel: string): Promise<Labels> {
  const m = new Map((await q('SELECT id, label FROM devices')).map((r) => [String(r['id']), String(r['label'])]));
  m.set(me, myLabel);
  const n = new Map<string, number>();
  for (const l of m.values()) n.set(nameKey(l), (n.get(nameKey(l)) ?? 0) + 1);
  for (const [id, l] of m) if ((n.get(nameKey(l)) ?? 0) > 1) m.set(id, `${l} · ${id.slice(0, 4)}`);
  return (id) => m.get(id) ?? `Device ${id.slice(0, 8)}`;
}

/** The label a device starts with: the Windows computer name, "<operator>'s phone" on the phone. */
export function defaultLabel(device: 'phone' | 'laptop' | 'browser', computerName: string | null, operatorName: string | null): string {
  if (computerName?.trim()) return computerName.trim();
  if (device === 'phone') return operatorName ? `${operatorName}'s phone` : 'Phone';
  return device === 'laptop' ? 'Laptop' : 'This browser';
}
