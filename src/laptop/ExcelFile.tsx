import { useState } from 'react';
import { useApp } from '../app/AppContext';
import { useNav } from '../app/nav';
import { useView } from '../app/useView';
import { isClockTime, isExcelDue } from '../data/excelSave';
import { Button, Field, Hint, KV, Panel, ToggleRow, useToast } from '../ui';
import { when } from './syncText';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Setup › Backup: the Excel file this laptop keeps, updated by hand or at the end of the day. */
export function ExcelFile() {
  const { adapter, native, dataVersion } = useApp();
  const toast = useToast();
  const { data: s } = useView((a) => a.excelSave(), [dataVersion]);
  const { data: path } = useView(() => native.workbookPath(), [native]);
  const [busy, setBusy] = useState(false);
  if (!s) return null;

  const attempt = async (f: () => Promise<unknown>) => {
    try {
      await f();
    } catch (e) {
      toast(message(e));
    }
  };
  const update = () =>
    attempt(async () => {
      setBusy(true);
      try {
        const r = await adapter.saveExcel();
        toast(r.error ? r.error.message : 'Excel file updated');
      } finally {
        setBusy(false);
      }
    });

  return (
    <Panel title="Excel file" right="ON THIS LAPTOP ONLY">
      <KV k="Last updated" v={when(s.savedAt)} />
      {s.error && (
        <Hint>
          {when(s.error.at)}: {s.error.message} {s.savedAt && 'The last good file is still there.'}
          {isExcelDue({ ...s, error: null }, new Date()) && ' The end-of-day update tries again every 5 minutes until it works.'}
        </Hint>
      )}
      <div className="stack mt">
        <Button full onClick={() => void update()} disabled={busy}>
          {busy ? 'UPDATING…' : 'UPDATE NOW'}
        </Button>
        <Button variant="secondary" className="wfull" onClick={() => void attempt(() => native.openWorkbookFolder())}>
          OPEN FOLDER
        </Button>
      </div>
      <div className="mt">
        <ToggleRow on={s.auto} onChange={(auto) => void attempt(() => adapter.setExcelSave({ auto }))} sub="Turn on only on the team's main laptop. If the app is closed then, it updates when the app next opens.">
          Update at the end of the day
        </ToggleRow>
      </div>
      <div className="mt">
        <Field label="End of day">
          {(id) => (
            <input
              id={id}
              type="time"
              className="in"
              key={s.at}
              defaultValue={s.at}
              onBlur={(e) => {
                const at = e.target.value;
                if (!isClockTime(at)) e.target.value = s.at;
                else if (at !== s.at) void attempt(() => adapter.setExcelSave({ at }));
              }}
            />
          )}
        </Field>
      </div>
      <p className="cap mt">
        One workbook with all the data. Each update replaces the whole file, so don’t type in it. Copy it first if you want to edit. It isn’t encrypted. Keep copies out of Box and any folder the client can open.
      </p>
      {path && <p className="cap" data-excel-path style={{ overflowWrap: 'anywhere' }}>{path}</p>}
    </Panel>
  );
}

/** Home: a save that failed is never only in Setup. */
export function ExcelBanner() {
  const { native, dataVersion } = useApp();
  const nav = useNav();
  const { data: s } = useView((a) => a.excelSave(), [dataVersion]);
  if (!native.workbookAvailable || !s?.error) return null;
  return (
    <div className="lt-banner" role="status" data-excel-banner>
      <b>Excel file not updated</b>
      <span className="grow">{s.error.message} Logging goes on.</span>
      <Button variant="secondary" onClick={() => nav.goto('setup', [{ screen: 'Setup', params: { tab: 'backup' } }])}>
        SETUP › BACKUP
      </Button>
    </div>
  );
}
