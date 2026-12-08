import type { BoardItem, CropRect, MoodboardDocument, MoodboardPage } from '../types/moodboard';

export const FULL_CROP: CropRect = { x: 0, y: 0, w: 1, h: 1 };
export const newMoodboardPage = (id: string, name: string): MoodboardPage => ({ id, name, items: [], messages: [], arrows: [] });
export const EMPTY_MOODBOARD: MoodboardDocument = {
  sets: ['room'],
  boards: {
    room: newMoodboardPage('room', 'Общая'),
  },
};

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const string = (v: unknown): v is string => typeof v === 'string';
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const key = (v: unknown): v is string => string(v) && /^[a-z0-9_-]{1,96}$/i.test(v) && !['__proto__', 'constructor', 'prototype'].includes(v);
const hex = (v: unknown) => string(v) && /^#[a-f0-9]{6}$/i.test(v);
const photo = (v: unknown) => string(v) && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(v);
const validCrop = (v: unknown) => record(v) && [v.x, v.y, v.w, v.h].every(finite)
  && (v.x as number) >= 0 && (v.y as number) >= 0 && (v.w as number) >= .01 && (v.h as number) >= .01
  && (v.x as number) + (v.w as number) <= 1.00001 && (v.y as number) + (v.h as number) <= 1.00001;

export function readMoodboard(value: unknown): MoodboardDocument | undefined {
  if (value === undefined) return undefined;
  if (!record(value) || !record(value.boards) || !Array.isArray(value.sets) || !value.sets.length || !value.sets.every(key))
    throw new Error('Некорректная структура мудборда.');
  const boards = value.boards;
  const sets: string[] = value.sets;
  const owns = (id: string) => Object.prototype.hasOwnProperty.call(boards, id);
  const children = new Set<string>();
  const valid = sets.every(owns) && new Set(sets).size === sets.length && Object.entries(boards).every(([id, page]) => {
    if (!key(id) || !record(page) || page.id !== id || !string(page.name) ||
      !Array.isArray(page.items) || !Array.isArray(page.messages) || !Array.isArray(page.arrows)) return false;
    if (page.background !== undefined && (!record(page.background) ||
      !hex(page.background.color) || typeof page.background.dots !== 'boolean')) return false;
    const ids = new Set<string>();
    const photos = new Set<string>();
    if (!page.items.every((item: unknown) => {
      if (!record(item) || !key(item.id) || ids.has(item.id) || !string(item.text) ||
        !finite(item.x) || !finite(item.y) || !finite(item.width) || !finite(item.height) || item.width < 1 || item.height < 1 ||
        (item.locked !== undefined && typeof item.locked !== 'boolean') ||
        (item.author !== undefined && !string(item.author)) || (item.authorId !== undefined && !key(item.authorId)) ||
        (item.authorColor !== undefined && !hex(item.authorColor)) ||
        (item.sourceName !== undefined && (!string(item.sourceName) || item.sourceName.length > 180))) return false;
      ids.add(item.id);
      switch (item.kind) {
        case 'photo':
          photos.add(item.id);
          return photo(item.source) && (item.crop === undefined || validCrop(item.crop)) &&
            (item.favorite === undefined || typeof item.favorite === 'boolean') &&
            (item.addedAt === undefined || finite(item.addedAt) && item.addedAt >= 0 && item.addedAt <= 8.64e15) &&
            (item.photoAspect === undefined || finite(item.photoAspect) && item.photoAspect > 0) &&
            (item.colorPalette === undefined || Array.isArray(item.colorPalette) && item.colorPalette.length <= 5 &&
              item.colorPalette.every(swatch => record(swatch) && hex(swatch.hex) && Array.isArray(swatch.lab) &&
                swatch.lab.length === 3 && swatch.lab.every(finite) && finite(swatch.weight) && swatch.weight > 0 && swatch.weight <= 1)) &&
            (item.canvasPlaced === undefined || typeof item.canvasPlaced === 'boolean') &&
            (item.customCaption === undefined || typeof item.customCaption === 'boolean');
        case 'color': return hex(item.source);
        case 'link': return string(item.source) && safeBoardLink(item.source) !== undefined;
        case 'note': return true;
        case 'board':
          if (!key(item.childId) || !owns(item.childId) || sets.includes(item.childId) || children.has(item.childId)) return false;
          children.add(item.childId);
          return true;
        default: return false;
      }
    })) return false;
    return page.messages.every((m: unknown) => record(m) && key(m.id) && string(m.author) && hex(m.color) &&
      string(m.text) && finite(m.time) && (m.authorId === undefined || key(m.authorId)) &&
      (m.photoId === undefined || photos.has(String(m.photoId)))) &&
      page.arrows.every((a: unknown) => record(a) && key(a.from) && key(a.to) && ids.has(a.from) && ids.has(a.to));
  });
  if (!valid) throw new Error('Некорректная карточка или сообщение мудборда.');
  const document = value as unknown as MoodboardDocument;
  const visited = new Set<string>();
  const pending = [...document.sets];
  while (pending.length) {
    const id = pending.pop()!;
    if (visited.has(id)) throw new Error('Обнаружена циклическая ссылка между досками.');
    visited.add(id);
    for (const item of document.boards[id].items) if (item.childId && item.kind === 'board') pending.push(item.childId);
  }
  if (visited.size !== Object.keys(boards).length) throw new Error('В мудборде есть доски без родителя.');
  return document;
}

export function safeBoardLink(value: string) {
  try {
    const url = new URL(value);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch { /* An invalid link stays on the board as an unsaved draft. */ }
}

export async function boardPhoto(source: Blob | string, crop = FULL_CROP, maxSize = 1600, format = 'image/jpeg') {
  const image = new Image();
  const local = source instanceof Blob ? URL.createObjectURL(source) : source;
  image.src = local;
  try {
    await image.decode();
    const w = image.naturalWidth * crop.w, h = image.naturalHeight * crop.h;
    const scale = Math.min(1, maxSize / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d')!;
    if (format === 'image/jpeg') {
      ctx.fillStyle = '#FAF8F4';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(image, image.naturalWidth * crop.x, image.naturalHeight * crop.y, w, h, 0, 0, canvas.width, canvas.height);
    return { canvas, source: canvas.toDataURL(format, .84), ratio: w / h };
  } finally {
    if (source instanceof Blob) URL.revokeObjectURL(local);
  }
}

export async function uploadBoardPhoto(input: Blob | string, optimize: boolean) {
  if (optimize) return boardPhoto(input, FULL_CROP, 1600, 'image/webp');
  const src = typeof input === 'string' ? input : await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(input);
  });
  if (!photo(src)) return boardPhoto(input, FULL_CROP, Infinity, 'image/png');
  const image = new Image();
  image.src = src;
  await image.decode();
  return { source: src, ratio: image.naturalWidth / image.naturalHeight };
}

export async function boardPalette(item: Pick<BoardItem, 'source' | 'crop'>) {
  const { canvas } = await boardPhoto(item.source!, item.crop, 48);
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
  const buckets = new Map<number, { total: number[]; count: number }>();
  for (let i = 0; i < data.length; i += 4) {
    const rgb = [data[i], data[i + 1], data[i + 2]];
    const key = (rgb[0] >> 5) * 64 + (rgb[1] >> 5) * 8 + (rgb[2] >> 5);
    const bin = buckets.get(key) ?? { total: [0, 0, 0], count: 0 };
    rgb.forEach((value, i) => bin.total[i] += value);
    bin.count++;
    buckets.set(key, bin);
  }
  return [...buckets.values()].sort((a, b) => b.count - a.count).slice(0, 4).map(({total, count}) =>
    '#' + total.map(value => Math.round(value / count).toString(16).padStart(2, '0')).join(''));
}
