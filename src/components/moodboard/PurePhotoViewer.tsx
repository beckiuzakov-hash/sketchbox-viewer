import { useEffect, useRef, useState, type PointerEvent, type SyntheticEvent } from 'react';
import { ArrowLeft, ArrowRight, Minus, Plus, Trash2 } from 'lucide-react';
import { FavoritePhotoButton } from './MoodboardFilters';
import { FullscreenEdgeNavigation } from './FullscreenEdgeNavigation';

type Point = { x: number; y: number };
type View = Point & { zoom: number };
const fit: View = { x: 0, y: 0, zoom: 1 };
const DRAG_THRESHOLD = 5;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

export function PurePhotoViewer({ source, name, failed, canStep, step, close, trashPhoto, removePhotoLabel, favorite, toggleFavorite }: {
  source?: string; name: string; failed: boolean; canStep: boolean; step: (delta: number) => void; close: () => void; trashPhoto?: () => void; removePhotoLabel: string;
  favorite?: boolean; toggleFavorite?: () => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const [view, setView] = useState(fit);
  const transform = useRef(fit);
  const hud = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const hideTimer = useRef(0);
  const pointers = useRef(new Map<number, Point>());
  const mousePress = useRef<{ origin: Point; moved: boolean; panning: boolean }>();
  const cleanClickCount = useRef(0);
  const touchStart = useRef<{ point: Point; time: number; zoom: number }>();
  const lastTap = useRef<{ point: Point; time: number }>();
  const hadPinch = useRef(false);
  const lastTouch = useRef(-Infinity);
  function showHud() {
    const controls = hud.current;
    if (!controls) return;
    if (controls.dataset.visible !== 'true') controls.dataset.visible = 'true';
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => { controls.dataset.visible = 'false'; }, 2000);
  }

  function apply(next: View) {
    const rect = viewport.current?.getBoundingClientRect();
    const photo = image.current;
    if (!rect || !photo?.naturalWidth) return;
    const ratio = Math.min(rect.width / photo.naturalWidth, rect.height / photo.naturalHeight);
    const maxX = Math.max(0, (photo.naturalWidth * ratio * next.zoom - rect.width) / 2);
    const maxY = Math.max(0, (photo.naturalHeight * ratio * next.zoom - rect.height) / 2);
    const bounded = { zoom: next.zoom, x: clamp(next.x, -maxX, maxX), y: clamp(next.y, -maxY, maxY) };
    transform.current = bounded;
    setView(bounded);
  }

  function zoomAt(nextZoom: number, from: Point, to = from) {
    const rect = viewport.current?.getBoundingClientRect();
    if (!rect) return;
    const current = transform.current;
    const zoom = clamp(nextZoom, 1, 6);
    const ratio = zoom / current.zoom;
    const centerX = rect.left + rect.width / 2, centerY = rect.top + rect.height / 2;
    apply({
      zoom,
      x: to.x - centerX - (from.x - centerX - current.x) * ratio,
      y: to.y - centerY - (from.y - centerY - current.y) * ratio,
    });
  }

  function toggleZoom(point: Point) {
    if (transform.current.zoom > 1) apply(fit);
    else zoomAt(2.5, point);
  }

  function nudge(multiplier: number) {
    const rect = viewport.current?.getBoundingClientRect();
    if (!rect) return;
    zoomAt(transform.current.zoom * multiplier, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  }

  function isBackdrop(point: Point) {
    const photo = image.current;
    if (!photo?.naturalWidth) return true;
    const rect = photo.getBoundingClientRect();
    const ratio = Math.min(rect.width / photo.naturalWidth, rect.height / photo.naturalHeight);
    const halfWidth = photo.naturalWidth * ratio / 2;
    const halfHeight = photo.naturalHeight * ratio / 2;
    return Math.abs(point.x - (rect.left + rect.width / 2)) > halfWidth ||
      Math.abs(point.y - (rect.top + rect.height / 2)) > halfHeight;
  }

  useEffect(() => {
    const element = viewport.current;
    if (!element) return;
    showHud();
    const observer = new ResizeObserver(() => apply(transform.current));
    observer.observe(element);
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      showHud();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1;
      zoomAt(transform.current.zoom * Math.exp(clamp(-event.deltaY * unit * .0023, -1.5, 1.5)),
        { x: event.clientX, y: event.clientY });
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => {
      observer.disconnect();
      element.removeEventListener('wheel', wheel);
      window.clearTimeout(hideTimer.current);
    };
  }, []);

  function start(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || pointers.current.size >= 2) return;
    const point = { x: event.clientX, y: event.clientY };
    if (event.pointerType === 'mouse') {
      mousePress.current = { origin: point, moved: false, panning: false };
    }
    if (event.pointerType === 'touch') {
      lastTouch.current = performance.now();
      if (!pointers.current.size) {
        hadPinch.current = false;
        touchStart.current = { point, time: lastTouch.current, zoom: transform.current.zoom };
      } else {
        hadPinch.current = true;
        lastTap.current = undefined;
      }
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, point);
    setDragging(true);
    showHud();
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    showHud();
    const previous = pointers.current.get(event.pointerId);
    if (!previous) return;
    const point = { x: event.clientX, y: event.clientY };
    pointers.current.set(event.pointerId, point);
    const press = event.pointerType === 'mouse' ? mousePress.current : undefined;
    if (press && distance(point, press.origin) >= DRAG_THRESHOLD) press.moved = true;
    const other = [...pointers.current.entries()].find(([id]) => id !== event.pointerId)?.[1];
    const current = transform.current;
    if (other) {
      const before = Math.max(1, distance(previous, other));
      zoomAt(current.zoom * distance(point, other) / before, midpoint(previous, other), midpoint(point, other));
    } else if (current.zoom > 1) {
      if (press && !press.panning && distance(point, press.origin) <= DRAG_THRESHOLD) return;
      const from = press && !press.panning ? press.origin : previous;
      if (press) press.panning = true;
      apply({ ...current, x: current.x + point.x - from.x, y: current.y + point.y - from.y });
    }
  }

  function exit(event: SyntheticEvent) {
    event.preventDefault();
    event.stopPropagation();
    close();
  }

  function finish(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    if (!pointers.current.delete(event.pointerId) || pointers.current.size) return;
    setDragging(false);
    if (event.pointerType === 'mouse') {
      const press = mousePress.current;
      mousePress.current = undefined;
      const point = { x: event.clientX, y: event.clientY };
      const clean = !!press && !cancelled && !press.moved &&
        distance(point, press.origin) < DRAG_THRESHOLD &&
        !document.elementFromPoint(point.x, point.y)?.closest('.ed-photo-hud');
      cleanClickCount.current = clean ? cleanClickCount.current + 1 : 0;
      if (clean && (transform.current.zoom <= 1.02 || isBackdrop(point))) {
        exit(event);
      }
      return;
    }
    const start = touchStart.current;
    touchStart.current = undefined;
    if (event.pointerType !== 'touch' || cancelled || !start || hadPinch.current) return;
    const time = performance.now();
    lastTouch.current = time;
    const point = { x: event.clientX, y: event.clientY };
    const dx = point.x - start.point.x, dy = point.y - start.point.y;
    const elapsed = Math.max(1, time - start.time);
    if (canStep && start.zoom <= 1.01 && transform.current.zoom <= 1.01 &&
      Math.abs(dx) >= 32 && Math.abs(dx) > Math.abs(dy) * 1.4 &&
      (Math.abs(dx) / elapsed >= .35 || Math.abs(dx) >= 55)) {
      lastTap.current = undefined;
      step(dx < 0 ? 1 : -1);
      return;
    }
    if (start.zoom <= 1.01 && transform.current.zoom <= 1.01 && time - start.time <= 350 && Math.abs(dx) <= 12) {
      const width = viewport.current?.clientWidth ?? 0;
      if (start.point.x <= width * .18 && canStep) { step(-1); return; }
      if (start.point.x >= width * .82 && canStep) { step(1); return; }
      if (start.point.x > width * .18 && start.point.x < width * .82) { exit(event); return; }
    }
    if (time - start.time > 350 || distance(point, start.point) > 12) { lastTap.current = undefined; return; }
    if (lastTap.current && time - lastTap.current.time <= 350 && distance(point, lastTap.current.point) < 32) {
      lastTap.current = undefined;
      toggleZoom(point);
    } else lastTap.current = { point, time };
  }

  return <div className="ed-pure-photo">
    <div ref={viewport} className="ed-photo-viewbox" data-zoomed={view.zoom > 1} data-dragging={dragging}
      onPointerDown={start} onPointerMove={move} onPointerUp={finish}
      onPointerCancel={event => finish(event, true)} onLostPointerCapture={event => finish(event, true)}
      onDoubleClick={() => {
        if (performance.now() - lastTouch.current <= 600) return;
        if (cleanClickCount.current >= 2 && transform.current.zoom > 1.02) apply(fit);
        cleanClickCount.current = 0;
      }}>
      {source ? <img ref={image} src={source} alt={name} draggable={false}
        style={{ transform: `translate3d(${view.x}px,${view.y}px,0) scale(${view.zoom})` }} />
        : failed && <p role="alert">Не удалось открыть фото.</p>}
      <FullscreenEdgeNavigation viewport={viewport} disabled={!canStep || view.zoom > 1.01} step={step} />
    </div>
    <div ref={hud} className="ed-photo-hud" data-visible="true" aria-label="Управление полноэкранным просмотром"
      onPointerMove={showHud} onFocus={showHud}>
      <button type="button" aria-label="Предыдущее фото" disabled={!canStep} onClick={() => step(-1)}><ArrowLeft size={16} /></button>
      <button type="button" aria-label="Уменьшить" disabled={view.zoom <= 1} onClick={() => nudge(1 / 1.25)}><Minus size={15} /></button>
      <output aria-label="Масштаб фото">{Math.round(view.zoom * 100)}%</output>
      <button type="button" aria-label="Увеличить" disabled={view.zoom >= 6 || !source} onClick={() => nudge(1.25)}><Plus size={15} /></button>
      <button type="button" disabled={view.zoom <= 1} onClick={() => apply(fit)}>Сброс</button>
      <button type="button" aria-label="Следующее фото" disabled={!canStep} onClick={() => step(1)}><ArrowRight size={16} /></button>
      {toggleFavorite && <FavoritePhotoButton favorite={favorite} toggle={toggleFavorite} />}
      <button type="button" disabled={!trashPhoto} className="ed-trash-action" aria-label={removePhotoLabel} title={removePhotoLabel}
        aria-keyshortcuts="Delete" onClick={trashPhoto}><Trash2 size={15} /></button>
      <button type="button" onClick={exit}>Закрыть <kbd>Esc</kbd></button>
    </div>
  </div>;
}
