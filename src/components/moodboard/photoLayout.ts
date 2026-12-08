import type { BoardItem } from '../../types/moodboard';

const GAP = 12;
const WIDTH = 220;
type Point = { x: number; y: number };

export function photoCaption(item: BoardItem) {
  if (item.kind !== 'photo' || item.customCaption) return item.text;
  if (item.sourceName && item.text === item.sourceName.slice(0, 120)) return '';
  if (!item.sourceName && /[_ -][a-f0-9]{8,}(?:[_ -]\d+[kK])?(?:\.\w+)?$/i.test(item.text)) return '';
  return item.text;
}

export function photoFilenameTitle(name: string) {
  return name.replace(/\.(?:jpe?g|png|webp|avif|gif|bmp|heic|tiff?)$/i, '')
    .replace(/[_ -]\d+[kK]$/i, '').replace(/[_ -][a-f0-9]{8,}$/i, '')
    .replace(/[_]+/g, ' ').trim();
}

export function photoTitle(item: BoardItem, index: number) {
  return photoCaption(item) || photoFilenameTitle(item.sourceName ?? '') || 'Референс #' + String(index + 1).padStart(2, '0');
}

function overlaps(a: BoardItem, b: BoardItem) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** Old uploads had a 245px width and were offset by 28px in a batch. */
export function unplacedPhotos(items: BoardItem[]) {
  const photos = items.filter(item => item.kind === 'photo');
  return photos.filter(item => !item.locked && !item.canvasPlaced &&
    ((item.x === 0 && item.y === 0) || (item.width === 245 && photos.some(other => other !== item && overlaps(item, other)))));
}

export async function readPhotoAspect(item: BoardItem) {
  if (item.photoAspect) return item.photoAspect;
  try {
    const image = new Image();
    image.src = item.source!;
    await image.decode();
    return image.naturalWidth / image.naturalHeight;
  } catch { return item.width / item.height; }
}

export function packBoardPhotos(items: BoardItem[], ids: ReadonlySet<string>, anchor: Point, preferredColumns: number) {
  const packed = new Map<string, BoardItem>();
  const obstacles = items.filter(item => !ids.has(item.id)).sort((a, b) => a.y - b.y);
  const columns = Math.max(1, preferredColumns);
  for (const item of items) {
    if (!ids.has(item.id)) continue;
    const crop = item.crop;
    const ratio = (item.photoAspect ?? item.width / item.height) * (crop ? crop.w / crop.h : 1);
    const height = Math.max(1, Math.min(WIDTH * 100, WIDTH / ratio));
    const slots = Array.from({ length: columns }, (_, col) => {
      const x = anchor.x + col * (WIDTH + GAP);
      let y = anchor.y;
      for (const obstacle of obstacles) {
        if (x + WIDTH + GAP <= obstacle.x || obstacle.x + obstacle.width + GAP <= x) continue;
        if (y + height + GAP <= obstacle.y) break;
        y = Math.max(y, obstacle.y + obstacle.height + GAP);
      }
      return { x, y };
    });
    const slot = slots.reduce((best, next) => next.y < best.y ? next : best);
    const positioned = { ...item, ...slot, width: WIDTH, height, canvasPlaced: true };
    packed.set(item.id, positioned);
    const insert = obstacles.findIndex(obstacle => obstacle.y > slot.y);
    if (insert < 0) obstacles.push(positioned);
    else obstacles.splice(insert, 0, positioned);
  }
  return items.map(item => packed.get(item.id) ?? item);
}
