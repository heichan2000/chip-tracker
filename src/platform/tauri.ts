/**
 * Placeholder so the app builds before the native layer lands. The native worker's real
 * src/platform/tauri.ts replaces this file at merge with the same two exports.
 */
import type { SqlTransport } from '../data/transport';
import type { Native } from './native';

export function createTauriTransport(): SqlTransport {
  throw new Error('Tauri transport not built yet');
}

export function createTauriNative(): Native {
  throw new Error('Tauri native layer not built yet');
}
