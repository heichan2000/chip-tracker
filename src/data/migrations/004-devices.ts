/**
 * Device labels (design section 7; gap G1 of design/2026-11-28-sync-v1). One synced identity row per device,
 * its id the device id. The label is a register, so a new name reaches every device. Additive only.
 */
export const migration004: string[] = [
  `CREATE TABLE devices (
    id TEXT PRIMARY KEY, label TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, device_id TEXT NOT NULL,
    operator_id TEXT REFERENCES operators(id), hlc INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0)`,
];
