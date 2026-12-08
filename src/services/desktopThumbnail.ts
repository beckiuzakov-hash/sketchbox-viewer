import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import type { DesktopImage } from '../types/moodboard';

type ThumbnailJob = {
  image: DesktopImage;
  key: string;
  signal: AbortSignal;
  resolve: (url: string) => void;
  reject: (error: unknown) => void;
};

const urls = new Map<string, string>();
const inFlight = new Map<string, Promise<string>>();
const queues: ThumbnailJob[][] = [[], [], []];
const limit = 4;

function pump() {
  while (inFlight.size < limit) {
    const job = queues.find(queue => queue.length)?.shift();
    if (!job) return;
    if (job.signal.aborted) {
      job.reject(job.signal.reason);
      continue;
    }
    const cached = urls.get(job.key);
    if (cached) {
      job.resolve(cached);
      continue;
    }
    const existing = inFlight.get(job.key);
    if (existing) {
      void existing.then(job.resolve, job.reject);
      continue;
    }
    const pending = invoke<string>('get_thumbnail', { ...job.image }).then(path => {
      const url = convertFileSrc(path);
      urls.set(job.key, url);
      if (urls.size > 2048) urls.delete(urls.keys().next().value!);
      return url;
    });
    inFlight.set(job.key, pending);
    void pending.then(job.resolve, job.reject).finally(() => {
      inFlight.delete(job.key);
      pump();
    });
  }
}

export function desktopThumbnail(image: DesktopImage, signal: AbortSignal, priority: 'cover' | 'grid' | 'color') {
  if (signal.aborted) return Promise.reject(signal.reason);
  const key = JSON.stringify([image.path, image.modified]);
  const cached = urls.get(key);
  if (cached) {
    urls.delete(key);
    urls.set(key, cached);
    return Promise.resolve(cached);
  }
  const pending = inFlight.get(key);
  if (pending) return pending;
  return new Promise<string>((resolve, reject) => {
    queues[priority === 'cover' ? 0 : priority === 'grid' ? 1 : 2].push({ image, key, signal, resolve, reject });
    pump();
  });
}
