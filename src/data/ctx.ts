import type { SqlValue } from './transport';

/** What a planner needs to build statements: one timestamp per command, the device, fresh ids. */
export interface Ctx {
  now: string;
  deviceId: string;
  id(): string;
}

export function sync(ctx: Ctx): Record<string, SqlValue> {
  return { created_at: ctx.now, updated_at: ctx.now, device_id: ctx.deviceId, deleted: 0 };
}

export function touched(ctx: Ctx): Record<string, SqlValue> {
  return { updated_at: ctx.now, device_id: ctx.deviceId };
}
