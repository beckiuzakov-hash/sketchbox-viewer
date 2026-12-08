import { useEffect, useMemo, useRef, useState } from 'react';
import { extractPhotoColors } from '../../services/colorMatcher';
import { desktopThumbnail } from '../../services/desktopThumbnail';
import type { BoardItem, PhotoColor } from '../../types/moodboard';

type Entry = { source: string; crop: BoardItem['crop']; palette: PhotoColor[] };
const samePhoto = (photo: BoardItem, entry?: Entry) => !!entry && entry.source === photo.source && entry.crop === photo.crop;
const waitForBrowser = () => new Promise<void>(resolve => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resolve(), { timeout: 250 });
  else setTimeout(resolve, 16);
});

export function usePhotoColorIndex(photos: readonly BoardItem[], enabled: boolean) {
  const entries = useRef(new Map<string, Entry>());
  const [revision, refresh] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const request = new AbortController();
    const cache = entries.current;
    const ids = new Set(photos.map(photo => photo.id));
    for (const id of cache.keys()) {
      if (!ids.has(id)) cache.delete(id);
    }
    const pending = photos.filter(photo => photo.source && !photo.colorPalette && !samePhoto(photo, cache.get(photo.id)));
    async function indexPhotos() {
      const batchSize = 4;
      let lastRefresh = 0;
      for (let start = 0; start < pending.length; start += batchSize) {
        await waitForBrowser();
        if (request.signal.aborted) return;
        const batch = await Promise.all(pending.slice(start, start + batchSize).map(async photo => {
          const source = photo.source!;
          const palette = await (async () => {
            const sample = photo.desktopImage
              ? await desktopThumbnail(photo.desktopImage, request.signal, 'color') : source;
            request.signal.throwIfAborted();
            return extractPhotoColors(sample, photo.crop);
          })().catch(() => []);
          return { id: photo.id, entry: { source, crop: photo.crop, palette } };
        }));
        if (request.signal.aborted) return;
        for (const { id, entry } of batch) cache.set(id, entry);
        const now = performance.now();
        if (!lastRefresh || now - lastRefresh >= 100 || start + batchSize >= pending.length) {
          lastRefresh = now;
          refresh(value => value + 1);
        }
      }
    }
    void indexPhotos();
    return () => request.abort();
  }, [photos, enabled]);

  return useMemo(() => {
    const palettes = new Map<string, PhotoColor[]>();
    let total = 0;
    let done = 0;
    for (const photo of photos) {
      const entry = entries.current.get(photo.id);
      const palette = photo.colorPalette ?? (samePhoto(photo, entry) ? entry?.palette : undefined);
      if (palette) palettes.set(photo.id, palette);
      if (photo.source) {
        total++;
        if (palette) done++;
      }
    }
    return { palettes, progress: enabled && done < total ? { done, total } : undefined };
  }, [photos, revision, enabled]);
}
