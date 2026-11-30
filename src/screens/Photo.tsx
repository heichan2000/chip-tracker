import { useEffect, useRef, useState } from 'react';
import { useApp } from '../app/AppContext';
import { useNav } from '../app/nav';
import { usePhotoCapture } from '../app/photo';
import type { ScreenProps } from '../app/screens';
import { useView } from '../app/useView';
import type { ChipId, FieldDefId, PhotoView, RecordId } from '../data';
import { Button, Chip, IconButton, Photo as PhotoTile, Screen, Segmented, useMotion, useToast, type Option } from '../ui';
import './finish.css';

type Kind = 'defect' | 'scope' | 'general';
const KINDS: readonly Option<Kind>[] = [
  { value: 'defect', label: 'DEFECT' },
  { value: 'scope', label: 'SCOPE SCREEN' },
  { value: 'general', label: 'GENERAL' },
];
const SHORT: Record<string, string> = { defect: 'DEF', scope: 'SCP', general: 'GEN' };
const THUMBS = 3;

/** Photo capture (screen 15): kind, defect type, shutter, this chip's photos. */
export function Photo({ params }: ScreenProps<'Photo'>) {
  const { adapter, native } = useApp();
  const nav = useNav();
  const toast = useToast();
  const motion = useMotion();
  const capture = usePhotoCapture();
  const [chipId, setChipId] = useState<string | undefined>(params?.chipId);
  // The tag line describes where the photo was taken; it no longer applies once the chip changes.
  const tag = chipId === params?.chipId ? params?.tag : undefined;
  const view = useView(
    async (a) => {
      if (!chipId) return null;
      const chip = await a.chipDetail(chipId as ChipId);
      const setup = await a.getSetup(chip.chipType.id);
      return { chip, defectList: setup.choiceLists.find((l) => l.purpose === 'defect_type') ?? null };
    },
    [chipId],
  );
  const [kind, setKind] = useState<Kind | null>(null);
  const [defect, setDefect] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [newDefect, setNewDefect] = useState('');
  const [picking, setPicking] = useState(!params?.chipId);
  const [code, setCode] = useState('');
  const [flash, setFlash] = useState(0);

  const data = view.data;
  const photos = data?.chip.photos ?? [];
  const srcs = usePhotoSrcs(photos.slice(-THUMBS));
  const latest = photos.at(-1);
  const defects = data?.defectList?.items.filter((i) => !i.hidden) ?? [];

  const shoot = async () => {
    if (!chipId) return;
    const labels = kind === 'defect' && defect ? [defects.find((d) => d.key === defect)?.label ?? defect] : [];
    const saved = await capture({
      chipId: chipId as ChipId,
      kind,
      labels,
      recordId: params?.recordId as RecordId | undefined,
      fieldDefId: params?.fieldDefId as FieldDefId | undefined,
    });
    if (!saved) return;
    if (motion) setFlash((n) => n + 1);
    view.reload();
  };

  const pick = async (raw: string) => {
    const want = raw.trim();
    if (!want) return;
    try {
      const r = await adapter.scanLookup(want);
      if (!r.found) {
        toast(`No chip ${want}`);
        return;
      }
      setChipId(r.chipId);
      setPicking(false);
      setCode('');
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };

  const addDefect = async () => {
    const label = newDefect.trim();
    const list = data?.defectList;
    if (!label || !list) return;
    try {
      const key = await adapter.addChoiceItem(list.id, label);
      setDefect(key);
      setAdding(false);
      setNewDefect('');
      view.reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };

  const n = photos.length;
  return (
    <Screen title="Photo" sub={chipId ? `${n} photo${n === 1 ? '' : 's'} this chip` : 'Pick a chip'} back="close" flat>
      <div className="ph-body">
        {data && (
          <div className="ph-tagline">
            <span className="t">{[data.chip.chipCode, tag].filter(Boolean).join(' · ')}</span>
            <button type="button" className="ph-link" onClick={() => setPicking((p) => !p)}>
              CHANGE
            </button>
          </div>
        )}
        {view.status === 'error' && <div className="ph-tagline">{view.error.message}</div>}
        {picking && (
          <div className="ph-pick">
            <input
              className="in"
              aria-label="Chip barcode"
              placeholder="Scan or type chip ID"
              value={code}
              autoFocus
              autoComplete="off"
              enterKeyHint="go"
              onChange={(e) => setCode(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void pick(code)}
            />
            {native.cameraScanAvailable && (
              <IconButton
                icon="scan"
                label="Scan with camera"
                large
                onClick={async () => {
                  const c = await native.scanBarcode();
                  if (c) void pick(c);
                }}
              />
            )}
          </div>
        )}
        <button type="button" className="ph-view" aria-label="Take photo with the camera" onClick={() => void shoot()} disabled={!chipId}>
          {latest && srcs[latest.relPath] ? <img src={srcs[latest.relPath]} alt={`Last photo of ${data?.chip.chipCode ?? 'this chip'}`} /> : <span className="grid" aria-hidden="true" />}
          {flash > 0 && <span key={flash} className="flash" aria-hidden="true" />}
          <span className="note">FIXED DISTANCE · SAME LIGHT EVERY TIME</span>
        </button>
        <div className="ph-kinds">
          <Segmented label="Photo kind" options={KINDS} value={kind} onChange={(k) => setKind((cur) => (cur === k ? null : k))} />
        </div>
        {kind === 'defect' && (
          <div className="pop ph-defects chips" role="group" aria-label="Defect type">
            {defects.map((d) => (
              <Chip key={d.key} on={defect === d.key} onClick={() => setDefect((cur) => (cur === d.key ? null : d.key))}>
                {d.label}
              </Chip>
            ))}
            {data?.defectList && (
              <Chip on={adding} onClick={() => setAdding((a) => !a)}>
                + ADD
              </Chip>
            )}
          </div>
        )}
        {kind === 'defect' && adding && (
          <div className="ph-add">
            <input className="in" aria-label="New defect type" placeholder="New defect type" value={newDefect} autoFocus onChange={(e) => setNewDefect(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void addDefect()} />
            <Button variant="secondary" onClick={() => void addDefect()}>
              ADD
            </Button>
          </div>
        )}
        <div className="ph-foot">
          <div className="ph-thumbs">
            {photos.slice(-THUMBS).map((p) => (
              <PhotoTile key={p.photoId} className="pop" src={srcs[p.relPath] || undefined} label={srcs[p.relPath] ? undefined : (SHORT[p.kind ?? ''] ?? '')} />
            ))}
          </div>
          <button type="button" className="ph-shutter" aria-label="Take photo" onClick={() => void shoot()} disabled={!chipId}>
            <span />
          </button>
          <div className="ph-done">
            <Button variant="secondary" onClick={nav.back}>
              DONE
            </Button>
          </div>
        </div>
      </div>
    </Screen>
  );
}

/** Resolves stored photo paths to <img> URLs through the platform (file on the phone, blob in the browser). */
function usePhotoSrcs(photos: readonly PhotoView[]): Record<string, string> {
  const { native } = useApp();
  const [srcs, setSrcs] = useState<Record<string, string>>({});
  const asked = useRef(new Set<string>());
  const paths = photos.map((p) => p.relPath).join('|');
  useEffect(() => {
    for (const rel of paths ? paths.split('|') : []) {
      if (asked.current.has(rel)) continue;
      asked.current.add(rel);
      native.photoSrc(rel).then(
        (src) => setSrcs((s) => ({ ...s, [rel]: src })),
        () => asked.current.delete(rel),
      );
    }
  }, [paths, native]);
  return srcs;
}
