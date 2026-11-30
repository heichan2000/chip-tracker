import type { SqlValue } from './transport';

/** What a planner needs to build statements: one timestamp per command, the device, who is logging, fresh ids and stamps. */
export interface Ctx {
  now: string;
  deviceId: string;
  /** The operator picked on this device. A command without one fails before it plans (operator_required). */
  operatorId: string | null;
  id(): string;
  /** The next HLC stamp (src/data/sync/hlc.ts). Every synced row a command writes takes one. */
  hlc(): number;
}

/** Stamps of a new row with created_at and deleted. */
export function sync(ctx: Ctx): Record<string, SqlValue> {
  return { created_at: ctx.now, deleted: 0, ...stamped(ctx) };
}

/** Stamps of a new row without created_at (chips, runs, run_slots). */
export function stamped(ctx: Ctx): Record<string, SqlValue> {
  return { updated_at: ctx.now, device_id: ctx.deviceId, operator_id: ctx.operatorId, hlc: ctx.hlc() };
}

/**
 * A cache update. Who made a row and when are facts in its file, so an update never rewrites
 * device_id, operator_id or hlc.
 */
export function touched(ctx: Ctx): Record<string, SqlValue> {
  return { updated_at: ctx.now };
}
