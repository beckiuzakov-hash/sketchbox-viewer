import { forwardRef, memo, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { BoardItem } from '../../types/moodboard';

const gap = 8;
const scrollStep = 48;

type Slot = { item: BoardItem; index: number; top: number; height: number };
type RenderItem = (item: BoardItem) => ReactNode;
export type MasonryHandle = { scrollToItem: (id: string) => void };

const VirtualTile = memo(function VirtualTile({ item, left, top, width, height, renderItem }: {
  item: BoardItem; left: number; top: number; width: number; height: number; renderItem: RenderItem;
}) {
  return <div className="ed-masonry-slot" style={{ left, top, width, height }}>{renderItem(item)}</div>;
});

function tileHeight(item: BoardItem, width: number) {
  if (item.kind === 'photo') {
    const ratio = (item.photoAspect || 4 / 3) * (item.crop ? item.crop.w / item.crop.h : 1);
    return Math.round(Math.max(132, Math.min(width * 1.6, width / ratio))) + 24;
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
  renderItem: RenderItem;
}>(function VirtualMasonry({ items, columns, renderItem }, ref) {
  const host = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ top: 0, height: 0, width: 0 });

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

  const layout = useMemo(() => {
    if (!viewport.width) return undefined;
    const width = Math.max(1, (viewport.width - gap * (columns - 1)) / columns);
    const lanes = Array.from({ length: columns }, () => ({ bottom: 0, slots: [] as Slot[] }));
    for (const [index, item] of items.entries()) {
      const lane = lanes.reduce((shortest, candidate) => candidate.bottom < shortest.bottom ? candidate : shortest);
      const height = tileHeight(item, width);
      lane.slots.push({ item, index, top: lane.bottom, height });
      lane.bottom += height + gap;
    }
    return { width, lanes, height: Math.max(0, ...lanes.map(lane => lane.bottom - gap)) };
  }, [viewport.width, columns, items]);

  useImperativeHandle(ref, () => ({
    scrollToItem(id) {
      const grid = host.current;
      const scroll = grid?.closest('.ed-masonry-scroll');
      if (!grid || !scroll || !layout) return;
      const slot = layout.lanes.map(lane => lane.slots.find(candidate => candidate.item.id === id)).find(Boolean);
      if (!slot) return;
      const top = grid.offsetTop + slot.top;
      const bottom = top + slot.height;
      if (top < scroll.scrollTop) scroll.scrollTop = top;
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

  return <div ref={host} className="ed-masonry" style={{ height: layout?.height ?? 0 }}>
    {layout && visible.map(slot => <VirtualTile key={slot.item.id} item={slot.item} top={slot.top}
      left={slot.left} width={layout.width} height={slot.height} renderItem={renderItem} />)}
  </div>;
});
