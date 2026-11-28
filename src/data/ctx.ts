import type { SqlValue } from './transport';

/** What a planner needs to build statements: one timestamp per command, the device, who is logging, fresh ids. */
export interface Ctx {
  now: string;
  deviceId: string;
  /** The operator picked on this device. A command without one fails before it plans (operator_required). */
  operatorId: string;
  id(): string;
}

export function sync(ctx: Ctx): Record<string, SqlValue> {
  return { created_at: ctx.now, updated_at: ctx.now, ...touched(ctx), deleted: 0 };
}

export function touched(ctx: Ctx): Record<string, SqlValue> {
  return { updated_at: ctx.now, device_id: ctx.deviceId, operator_id: ctx.operatorId };
}
