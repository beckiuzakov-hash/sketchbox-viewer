import { useEffect, useMemo, useRef, useState } from 'react';
import { extractPhotoColors } from '../../services/colorMatcher';
import type { BoardItem, PhotoColor } from '../../types/moodboard';

type Entry = { source: string; crop: BoardItem['crop']; palette: PhotoColor[] };
const samePhoto = (photo: BoardItem, entry?: Entry) => !!entry && entry.source === photo.source && entry.crop === photo.crop;
const waitForBrowser = () => new Promise<void>(resolve => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resolve(), { timeout: 250 });
  else setTimeout(resolve, 0);
});

export function usePhotoColorIndex(photos: readonly BoardItem[], immediate: boolean) {
  const entries = useRef(new Map<string, Entry>());
  const [revision, refresh] = useState(0);
  useEffect(() => {
    let live = true;
    const cache = entries.current;
    const ids = new Set(photos.map(photo => photo.id));
    for (const id of cache.keys()) {
      if (!ids.has(id)) cache.delete(id);
    }
    const pending = photos.filter(photo => photo.source && !photo.colorPalette && !samePhoto(photo, cache.get(photo.id)));
    async function indexPhotos() {
      for (let start = 0; start < pending.length; start += 4) {
        if (!immediate || start > 0) await waitForBrowser();
        if (!live) return;
        const batch = await Promise.all(pending.slice(start, start + 4).map(async photo => {
          const source = photo.source!;
          const palette = await extractPhotoColors(source, photo.crop).catch(() => []);
          return { id: photo.id, entry: { source, crop: photo.crop, palette } };
        }));
        if (!live) return;
        for (const { id, entry } of batch) cache.set(id, entry);
        refresh(value => value + 1);
      }
    }
    void indexPhotos();
    return () => { live = false; };
  }, [photos, immediate]);

  return useMemo(() => new Map(photos.flatMap(photo => {
    const entry = entries.current.get(photo.id);
    const palette = photo.colorPalette ?? (samePhoto(photo, entry) ? entry?.palette : undefined);
    return palette ? [[photo.id, palette] as const] : [];
  })), [photos, revision]);
}
