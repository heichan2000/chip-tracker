import { useCallback } from 'react';
import type { AddPhotoInput, AddPhotoResult } from '../data';
import { useHaptic, useToast } from '../ui';
import { useApp } from './AppContext';

/** Longest edge of a stored photo, and its JPEG quality. */
export const PHOTO_MAX_EDGE = 2000;
export const PHOTO_QUALITY = 0.85;

/** What a photo belongs to: everything addPhoto takes except the bytes. */
export type PhotoTarget = Omit<AddPhotoInput, 'jpeg'>;

/** Scales (w, h) down to fit `max` on the longest edge. Never scales up. */
export function fitWithin(width: number, height: number, max: number): { width: number; height: number } {
  const k = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/**
 * Opens the camera (Android WebView / phone browser) or a file picker (desktop) and resolves with
 * the image, or null if cancelled. Call it synchronously from a tap so the browser allows it.
 */
export function pickImage(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.setAttribute('capture', 'environment');
    input.hidden = true;
    const done = (f: File | null) => {
      input.remove();
      resolve(f);
    };
    input.addEventListener('change', () => done(input.files?.[0] ?? null), { once: true });
    input.addEventListener('cancel', () => done(null), { once: true });
    document.body.append(input);
    input.click();
  });
}

async function decode(file: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === 'function') {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  await img.decode();
  return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
}

/** Any image → JPEG bytes, at most PHOTO_MAX_EDGE on the longest edge. */
export async function toJpeg(file: Blob, maxEdge = PHOTO_MAX_EDGE, quality = PHOTO_QUALITY): Promise<Uint8Array> {
  const img = await decode(file);
  try {
    const { width, height } = fitWithin(img.width, img.height, maxEdge);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext('2d');
    if (!g) throw new Error('This device cannot process photos.');
    g.drawImage(img.source, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', quality));
    if (!blob) throw new Error('The photo could not be saved as JPEG.');
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    img.close();
  }
}

/**
 * Take a photo and save it to a chip without opening the Photo screen (e.g. "+ PHOTO" on a form).
 * Resolves with the saved photo, or null when cancelled or failed (failures show a toast).
 */
export function usePhotoCapture(): (target: PhotoTarget) => Promise<AddPhotoResult | null> {
  const { adapter } = useApp();
  const toast = useToast();
  const haptic = useHaptic();
  return useCallback(
    async (target: PhotoTarget) => {
      const file = await pickImage();
      if (!file) return null;
      try {
        const saved = await adapter.addPhoto({ ...target, jpeg: await toJpeg(file) });
        haptic();
        return saved;
      } catch (e) {
        toast(e instanceof Error ? e.message : String(e));
        return null;
      }
    },
    [adapter, toast, haptic],
  );
}
