import { forwardRef, memo, useCallback, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { BoardItem } from '../../types/moodboard';
import { gridCoverRatios, type GridCoverRatio, type GridLayoutMode } from './moodboardPreferences';

const gap = 12;
const scrollStep = 48;

type Slot = { item: BoardItem; index: number; top: number; height: number };
type PhotoMeasurement = Pick<BoardItem, 'source' | 'crop'> & { ratio: number };
type RenderItem = (item: BoardItem, onPhotoRatio?: (ratio: number) => void) => ReactNode;
export type MasonryHandle = { scrollToItem: (id: string) => void };

const VirtualTile = memo(function VirtualTile({ item, left, top, width, height, renderItem, measurePhoto }: {
  item: BoardItem; left: number; top: number; width: number; height: number; renderItem: RenderItem; measurePhoto: (item: BoardItem, ratio: number) => void;
}) {
  return <div className="ed-masonry-slot" style={{ left, top, width, height }}>{renderItem(item, item.kind === 'photo'
    ? ratio => measurePhoto(item, ratio) : undefined)}</div>;
});

function tileHeight(item: BoardItem, width: number, mode: GridLayoutMode, coverRatio: GridCoverRatio, measured?: PhotoMeasurement) {
  if (item.kind === 'photo') {
    if (mode === 'contain') return width / (4 / 3);
    if (mode === 'cover') return width / gridCoverRatios[coverRatio];
    const naturalRatio = item.photoAspect
      ? item.photoAspect * (item.crop ? item.crop.w / item.crop.h : 1)
      : 1;
    const ratio = measured && measured.source === item.source && measured.crop === item.crop ? measured.ratio : naturalRatio;
    return width / ratio;
  }
  if (item.kind === 'board') return Math.round(width * .7) + 32;
  return item.kind === 'note' ? 144 : 64;
}

function firstVisible(slots: Slot[], top: number) {
  let low = 0;
  let high = slots.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const slot = slots[middle];
    if (slot.top + slot.height <= top) low = middle + 1;
    else high = middle;
  }
  return low;
}

export const VirtualMasonry = forwardRef<MasonryHandle, {
  items: readonly BoardItem[];
  columns: number;
  mode: GridLayoutMode;
  coverRatio: GridCoverRatio;
  renderItem: RenderItem;
}>(function VirtualMasonry({ items, columns, mode, coverRatio, renderItem }, ref) {
  const host = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ top: 0, height: 0, width: 0 });

  const [measurements, setMeasurements] = useState(() => new Map<string, PhotoMeasurement>());
  const pending = useRef(new Map<string, PhotoMeasurement>());
  const measureFrame = useRef(0);
  const measurePhoto = useCallback((item: BoardItem, ratio: number) => {
    pending.current.set(item.id, { source: item.source, crop: item.crop, ratio });
    if (measureFrame.current) return;
    measureFrame.current = requestAnimationFrame(() => {
      measureFrame.current = 0;
      const batch = new Map(pending.current);
      pending.current.clear();
      setMeasurements(previous => {
        const next = new Map(previous);
        let changed = false;
        for (const [id, measurement] of batch) {
          const old = previous.get(id);
          if (old?.ratio === measurement.ratio && old.source === measurement.source && old.crop === measurement.crop) continue;
          next.set(id, measurement);
          changed = true;
        }
        return changed ? next : previous;
      });
    });
  }, []);

  useLayoutEffect(() => () => cancelAnimationFrame(measureFrame.current), []);

  useLayoutEffect(() => {
    const grid = host.current;
    const scroll = grid?.closest('.ed-masonry-scroll');
    if (!grid || !scroll) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const next = {
        top: Math.floor((scroll.scrollTop - grid.offsetTop) / scrollStep) * scrollStep,
        height: scroll.clientHeight,
        width: grid.clientWidth,
      };
      setViewport(previous => previous.top === next.top && previous.height === next.height && previous.width === next.width
        ? previous : next);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    const observer = new ResizeObserver(schedule);
    observer.observe(scroll);
    observer.observe(grid);
    if (grid.previousElementSibling) observer.observe(grid.previousElementSibling);
    scroll.addEventListener('scroll', schedule, { passive: true });
    measure();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      scroll.removeEventListener('scroll', schedule);
    };
  }, []);

  const layoutMeasurements = mode === 'masonry' ? measurements : undefined;
  const layout = useMemo(() => {
    if (!viewport.width) return undefined;
    const width = Math.max(1, (viewport.width - gap * (columns - 1)) / columns);
    const lanes = Array.from({ length: columns }, () => ({ bottom: 0, slots: [] as Slot[] }));
    const byId = new Map<string, Slot>();
    for (const [index, item] of items.entries()) {
      const lane = lanes.reduce((shortest, candidate) => candidate.bottom < shortest.bottom ? candidate : shortest);
      const height = tileHeight(item, width, mode, coverRatio, layoutMeasurements?.get(item.id));
      const slot = { item, index, top: lane.bottom, height };
      lane.slots.push(slot);
      byId.set(item.id, slot);
      lane.bottom += height + gap;
    }
    return { width, lanes, byId, height: Math.max(0, ...lanes.map(lane => lane.bottom - gap)) };
  }, [viewport.width, columns, items, mode, coverRatio, layoutMeasurements]);

  const previousLayout = useRef(layout);
  useLayoutEffect(() => {
    const previous = previousLayout.current;
    previousLayout.current = layout;
    const grid = host.current;
    const scroll = grid?.closest('.ed-masonry-scroll');
    if (!grid || !scroll || !previous || !layout) return;
    const top = scroll.scrollTop - grid.offsetTop;
    if (top <= 0) return;
    // Keep the top visible photo in place as newly decoded images rebalance the columns.
    const anchor = previous.lanes.map(({ slots }) => slots[firstVisible(slots, top)])
      .filter((slot): slot is Slot => !!slot)
      .reduce<Slot | undefined>((best, slot) => !best || Math.abs(slot.top - top) < Math.abs(best.top - top) ? slot : best, undefined);
    const next = anchor && layout.byId.get(anchor.item.id);
    if (anchor && next && next.top !== anchor.top) {
      scroll.scrollTop += next.top - anchor.top;
      setViewport(previousView => ({
        ...previousView,
        top: Math.floor((scroll.scrollTop - grid.offsetTop) / scrollStep) * scrollStep,
      }));
    }
  }, [layout]);

  useImperativeHandle(ref, () => ({
    scrollToItem(id) {
      const grid = host.current;
      const scroll = grid?.closest('.ed-masonry-scroll');
      if (!grid || !scroll || !layout) return;
      const slot = layout.byId.get(id);
      if (!slot) return;
      const top = grid.offsetTop + slot.top;
      const bottom = top + slot.height;
      if (top < scroll.scrollTop || slot.height > scroll.clientHeight) scroll.scrollTop = top;
      else if (bottom > scroll.scrollTop + scroll.clientHeight) scroll.scrollTop = bottom - scroll.clientHeight;
    },
  }), [layout]);

  const visible = [];
  if (layout && viewport.height) {
    const buffer = viewport.height * .75;
    const top = viewport.top - buffer;
    const bottom = viewport.top + scrollStep + viewport.height + buffer;
    for (const [column, { slots }] of layout.lanes.entries()) {
      for (let index = firstVisible(slots, top); index < slots.length && slots[index].top < bottom; index++) {
        visible.push({ ...slots[index], left: column * (layout.width + gap) });
      }
    }
    visible.sort((a, b) => a.index - b.index);
  }

  return <div ref={host} className="ed-masonry" data-grid-layout={mode} style={{ height: layout?.height ?? 0 }}>
    {layout && visible.map(slot => <VirtualTile key={slot.item.id} item={slot.item} top={slot.top}
      left={slot.left} width={layout.width} height={slot.height} renderItem={renderItem} measurePhoto={measurePhoto} />)}
  </div>;
});
