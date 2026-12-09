import { useEffect, useRef, useState } from 'react';
import { coverRect, maxCoverPatina, type CoverSettings } from '../../types/cover';

const cache = new Map<string, HTMLCanvasElement>();
let cacheBytes = 0;
const ivory = '#F2F0EC';
const graphite = '#181817';

function patina(id: string, size: number, grainSize: number) {
  const key = id + ':' + size + ':' + grainSize;
  const cached = cache.get(key);
  if (cached) {
    cache.delete(key);
    cache.set(key, cached);
    return cached;
  }
  let seed = 2166136261;
  for (const char of id) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const field = document.createElement('canvas');
  field.width = field.height = 64;
  const fieldCtx = field.getContext('2d')!;
  const pixels = fieldCtx.createImageData(64, 64);
  const grid = Array.from({ length: 25 }, random);
  const ease = (x: number) => x * x * (3 - 2 * x);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const u = x / 16, v = y / 16;
      const i = Math.floor(v) * 5 + Math.floor(u);
      const fx = ease(u % 1), fy = ease(v % 1);
      const top = grid[i] + (grid[i + 1] - grid[i]) * fx;
      const bottom = grid[i + 5] + (grid[i + 6] - grid[i + 5]) * fx;
      pixels.data[(y * 64 + x) * 4 + 3] = maxCoverPatina * (3 + 25 * (top + (bottom - top) * fy));
    }
  }
  fieldCtx.putImageData(pixels, 0, 0);
  if (!grainSize) ctx.drawImage(field, 0, 0, size, size);

  const tile = document.createElement('canvas');
  tile.width = tile.height = 191;
  const tileCtx = tile.getContext('2d')!;
  const grain = tileCtx.createImageData(tile.width, tile.height);
  for (let i = 0; i < grain.data.length; i += 4) {
    const tone = random() + random() - 1;
    grain.data[i] = grain.data[i + 1] = grain.data[i + 2] = tone < 0 ? 0 : 255;
    grain.data[i + 3] = Math.abs(tone) * 24;
  }
  tileCtx.putImageData(grain, 0, 0);
  const pattern = ctx.createPattern(tile, 'repeat');
  if (pattern && grainSize) {
    pattern.setTransform(new DOMMatrix().scale(grainSize));
    ctx.fillStyle = pattern;
    ctx.fillRect(0, 0, size, size);
  }
  cache.set(key, canvas);
  cacheBytes += size * size * 4;
  while (cacheBytes > 32 * 1024 * 1024 || cache.size > 8) {
    const oldest = cache.keys().next().value!;
    const layer = cache.get(oldest)!;
    cacheBytes -= layer.width * layer.height * 4;
    cache.delete(oldest);
    layer.width = layer.height = 0;
  }
  return canvas;
}

function regionInk(data: Uint8ClampedArray, left: number, top: number, right: number, bottom: number) {
  const scores: number[][] = [[], []];
  const linear = (n: number) => n < 10.32 ? n / 3294.6 : ((n / 255 + .055) / 1.055) ** 2.4;
  const contrast = (first: number, second: number) =>
    (Math.max(first, second) + .05) / (Math.min(first, second) + .05);
  for (let y = Math.max(0, top); y < Math.min(64, bottom); y++) {
    for (let x = left; x < right; x++) {
      const index = (y * 64 + x) * 4;
      const luminance = linear(data[index]) * .2126 + linear(data[index + 1]) * .7152 + linear(data[index + 2]) * .0722;
      scores[0].push(contrast(.872, luminance));
      scores[1].push(contrast(.009, luminance));
    }
  }
  const quality = (values: number[]) => {
    values.sort((a, b) => a - b);
    return .65 * values[Math.floor(values.length * .22)] + .35 * values[Math.floor(values.length * .5)];
  };
  return quality(scores[0]) >= quality(scores[1]) ? ivory : graphite;
}

const inkCache = new Map<string, readonly [string, string, string]>();

export function CoverPatina({ id, source, title, settings, dimensions }: {
  id: string; source?: string; title: string; settings: CoverSettings; dimensions?: { width: number; height: number };
}) {
  const tone = useRef<HTMLCanvasElement>(null);
  const grain = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvases = [tone.current, grain.current];
    const cover = tone.current?.parentElement;
    if (!cover) return;
    let job = 0;
    const draw = () => {
      job = 0;
      const width = cover.clientWidth;
      if (!width) return;
      const size = Math.min(1536, Math.max(384, Math.ceil(width * Math.min(devicePixelRatio || 1, 2) / 128) * 128));
      canvases.forEach((canvas, i) => {
        if (!canvas) return;
        const layer = patina(id, size, i ? settings.grainSize : 0);
        canvas.width = canvas.height = size;
        canvas.getContext('2d')?.drawImage(layer, 0, 0);
      });
    };
    const schedule = () => { if (!job) job = window.requestIdleCallback(draw, { timeout: 180 }); };
    const observer = new ResizeObserver(schedule);
    observer.observe(cover);
    schedule();
    return () => { window.cancelIdleCallback(job); observer.disconnect(); };
  }, [id, settings.grainSize]);

  const [probe, setProbe] = useState<{ source: string; image: HTMLImageElement }>();
  useEffect(() => {
    if (!source) return;
    const image = new Image();
    // Asset images can display without CORS, but reading their pixels requires an anonymous request.
    if (/^(?:asset:|https?:\/\/asset\.localhost\/)/.test(source)) image.crossOrigin = 'anonymous';
    image.onload = () => setProbe({ source, image });
    image.onerror = () => {
      const cover = tone.current?.parentElement;
      ['title', 'left', 'right'].forEach(part => cover?.style.removeProperty('--cover-' + part + '-ink'));
    };
    image.src = source;
    return () => { image.onload = image.onerror = null; };
  }, [source]);

  useEffect(() => {
    const cover = tone.current?.parentElement;
    if (!source || !cover || !dimensions || probe?.source !== source) return;
    const image = probe.image;
    let active = true;
    let timer = 0;
    const sampleInk = () => {
      if (!active || !image.naturalWidth || !cover.clientWidth) return;
      const titleHeight = cover.querySelector('.ed-editorial-cover-title')?.clientHeight ?? 0;
      const half = Math.max(3, Math.ceil(titleHeight / cover.clientWidth * 32));
      const key = JSON.stringify([id, source.slice(0, 64), source.length, source.slice(-64), title, half,
        settings.x, settings.y, settings.zoom, settings.patina, settings.grain, settings.grainSize]);
      let inks = inkCache.get(key);
      if (!inks) {
        try {
          const sample = document.createElement('canvas');
          sample.width = sample.height = 64;
          const ctx = sample.getContext('2d', { willReadFrequently: true });
          if (!ctx) return;
          const rect = coverRect(image.naturalWidth, image.naturalHeight, settings);
          ctx.fillStyle = '#252523';
          ctx.fillRect(0, 0, 64, 64);
          ctx.drawImage(image, rect.x * 64, rect.y * 64, rect.w * 64, rect.h * 64);
          ctx.globalAlpha = settings.patina / maxCoverPatina;
          ctx.drawImage(patina(id, 384, 0), 0, 0, 64, 64);
          ctx.globalAlpha = settings.grain;
          ctx.drawImage(patina(id, 384, settings.grainSize), 0, 0, 64, 64);
          const { data } = ctx.getImageData(0, 0, 64, 64);
          inks = [regionInk(data, 7, 32 - half, 57, 32 + half), regionInk(data, 3, 56, 27, 62), regionInk(data, 37, 56, 61, 62)];
          inkCache.set(key, inks);
          if (inkCache.size > 96) inkCache.delete(inkCache.keys().next().value!);
        } catch { return; }
      }
      ['title', 'left', 'right'].forEach((part, index) => cover.style.setProperty('--cover-' + part + '-ink', inks![index]));
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = window.setTimeout(sampleInk, 140);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(cover);
    const heading = cover.querySelector('.ed-editorial-cover-title');
    if (heading) observer.observe(heading);
    return () => {
      active = false;
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [id, source, title, dimensions, settings, probe]);

  return <>
    <canvas className="ed-cover-patina" ref={tone} style={{ opacity: settings.patina / maxCoverPatina }} aria-hidden="true" />
    <canvas className="ed-cover-patina" ref={grain} style={{ opacity: settings.grain }} aria-hidden="true" />
  </>;
}
