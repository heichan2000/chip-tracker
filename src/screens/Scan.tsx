import { useRef, useState } from 'react';
import { useApp } from '../app/AppContext';
import { useNav } from '../app/nav';
import type { ScreenProps } from '../app/screens';
import type { NextAction, ScanResult } from '../data';
import { Body, Button, MuText, Panel, Row, Screen, Segmented, useHaptic, useToast } from '../ui';
import { BarcodeInput, ChipBadge, openNext } from './lookupParts';

/** Short labels for the half-width action button (the glossary words). */
const ACTION: Record<NextAction['kind'], string> = {
  check_in: 'START CHECK-IN',
  mount: 'MOUNT',
  open_run: 'OPEN RUN',
  final: 'INSPECT',
  check_out: 'CHECK OUT',
  history: 'HISTORY',
};
const KEEP = 20;

/** Codes looked up since the app opened, newest first. Lives for the app session, not the screen. */
let recent: ScanResult[] = [];
const remember = (r: ScanResult) => {
  const code = r.found ? r.chipCode : r.code;
  recent = [r, ...recent.filter((x) => (x.found ? x.chipCode : x.code) !== code)].slice(0, KEEP);
};

type Mode = 'camera' | 'usb';

export function Scan(_props: ScreenProps<'Scan'>) {
  const { adapter, native, settings } = useApp();
  const nav = useNav();
  const toast = useToast();
  const haptic = useHaptic();
  const camera = native.cameraScanAvailable && settings.cameraFallback;
  const [mode, setMode] = useState<Mode>('usb');
  const [code, setCode] = useState('');
  const [result, setResult] = useState<ScanResult | null>(null);
  const [history, setHistory] = useState(recent);
  const input = useRef<HTMLInputElement>(null);

  const lookup = async (raw: string) => {
    const c = raw.trim();
    if (!c) {
      toast('Type or scan a chip ID.');
      return;
    }
    try {
      const r = await adapter.scanLookup(c);
      haptic();
      remember(r);
      setHistory(recent);
      setResult(r);
      setCode('');
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
    input.current?.focus();
  };

  const scanWithCamera = async () => {
    try {
      const c = await native.scanBarcode();
      if (c) await lookup(c);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };

  const act = async (r: Extract<ScanResult, { found: true }>, a: NextAction) => {
    if (a.kind !== 'check_out') return openNext(nav, 'replace', a, r);
    try {
      await adapter.checkOut(r.chipId);
      haptic();
      toast(`${r.chipCode} checked out`);
      await lookup(r.chipCode);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Screen title="Scan" sub="Any chip, any step" back="close" flat>
      <Body>
        <Segmented<Mode>
          label="Scan with"
          value={camera ? mode : 'usb'}
          onChange={setMode}
          options={[
            { value: 'camera', label: 'CAMERA', disabled: !camera },
            { value: 'usb', label: 'USB SCANNER' },
          ]}
        />
        {camera && mode === 'camera' ? (
          <button type="button" className="vf" onClick={scanWithCamera} aria-label="Open the camera to scan a chip label">
            <span className="fr" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
              <span className="sl" />
            </span>
            <span className="msg">Tap to open the camera</span>
          </button>
        ) : (
          <div className="usb pop">
            <b>● USB SCANNER READY</b>
            <p className="cap">Pull the trigger. The ID types into the field below and Enter looks it up.</p>
            {!native.cameraScanAvailable && <p className="cap">Camera scan works in the phone app only.</p>}
          </div>
        )}
        <div className="find">
          <BarcodeInput ref={input} value={code} onChange={setCode} onEnter={lookup} placeholder="Or type a chip ID" label="Chip ID" autoFocus />
          <Button onClick={() => lookup(code)}>FIND</Button>
        </div>

        {result && <Result key={result.found ? result.chipId : result.code} r={result} onAct={act} />}

        {history.length > 0 && (
          <Panel title="History" right={`${history.length} this session`}>
            {history.map((h) => {
              const c = h.found ? h.chipCode : h.code;
              return (
                <Row
                  key={c}
                  title={<span className="amb">{c}</span>}
                  sub={h.found ? h.now : 'Not in the app'}
                  right={h.found ? <ChipBadge badge={h.badge} /> : undefined}
                  onClick={() => lookup(c)}
                  label={`Look up ${c} again`}
                />
              );
            })}
          </Panel>
        )}
      </Body>
    </Screen>
  );
}

function Result({ r, onAct }: { r: ScanResult; onAct: (r: Extract<ScanResult, { found: true }>, a: NextAction) => void }) {
  const nav = useNav();
  if (!r.found) {
    return (
      <Panel className="result pop" title={r.code}>
        <p className="now">Not in the app yet.</p>
        <Button full onClick={() => nav.replace('CheckIn', { code: r.code })}>
          CHECK IN THIS CHIP
        </Button>
      </Panel>
    );
  }
  const a = r.nextAction;
  const history = () => nav.replace('ChipDetail', { chipId: r.chipId });
  return (
    <Panel className="result pop" title={r.chipCode} right={<ChipBadge badge={r.badge} />}>
      <p className="now">
        <MuText>{r.now}</MuText>
      </p>
      {a && a.kind !== 'history' ? (
        <div className="grid2">
          <Button onClick={() => onAct(r, a)}>{ACTION[a.kind]}</Button>
          <Button variant="secondary" onClick={history}>
            HISTORY
          </Button>
        </div>
      ) : (
        <Button variant="secondary" onClick={history} className="wfull">
          HISTORY
        </Button>
      )}
    </Panel>
  );
}
