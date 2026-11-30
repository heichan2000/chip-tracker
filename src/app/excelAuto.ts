import { useEffect } from 'react';
import type { DataAdapter } from '../data';
import { isExcelDue } from '../data/excelSave';
import { useApp } from './AppContext';

const CHECK_MS = 60_000;

/**
 * Checks now, then every minute, whether the end-of-day Excel save is due, and runs it. After sleep the next
 * check finds a missed save. A failed save is kept in the adapter's excelSave(), which the screens show.
 */
export function startExcelAuto(adapter: Pick<DataAdapter, 'excelSave' | 'saveExcel'>, now: () => Date = () => new Date()): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = async () => {
    try {
      if (isExcelDue(await adapter.excelSave(), now()) && !stopped) await adapter.saveExcel();
    } catch {
      // The database could not be read or written. The next check tries again.
    }
    if (!stopped) timer = setTimeout(() => void check(), CHECK_MS);
  };
  void check();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

/** Runs the end-of-day save while the app is open, on devices that keep an Excel file (the laptops). */
export function ExcelAuto() {
  const { adapter, native } = useApp();
  useEffect(() => (native.workbookAvailable ? startExcelAuto(adapter) : undefined), [adapter, native]);
  return null;
}
