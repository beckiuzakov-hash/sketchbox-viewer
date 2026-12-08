import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { tactileTick } from './tactileAudio';

export type PhotoFilters = { favorite?: boolean; author?: string; color?: string; date?: string };
export function FavoritePhotoButton({ favorite, toggle }: { favorite?: boolean; toggle: () => void }) {
  const label = favorite ? 'Убрать из избранного' : 'В избранное';
  return <button type="button" className="mood-favorite" aria-pressed={!!favorite} aria-label={label} title={label}
    onClick={event => { event.stopPropagation(); toggle(); }}>{favorite ? '♥' : '♡'}</button>;
}
export const photoAuthor = (photo: { authorId?: string; author?: string }) => photo.authorId ?? photo.author;
export function photoDay(time: number) {
  const date = new Date(time);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-');
}
const interiorColors = [
  ['#f3eee6', 'Тёплый белый'], ['#d6c1a5', 'Тёплый бежевый'], ['#ad8460', 'Тёплый дуб'],
  ['#b46551', 'Терракота'], ['#713643', 'Бордовый'], ['#50382e', 'Орех'],
  ['#a0a58d', 'Шалфей'], ['#657d8d', 'Серо-голубой'], ['#333432', 'Графит'],
] as const;

export function MoodboardFilterMenu({ filters, set, authors, swatches, showDates, onColorPanelChange }: {
  filters: PhotoFilters; set: (value: PhotoFilters) => void;
  authors: { id: string; name: string }[]; swatches: string[]; showDates: () => void;
  onColorPanelChange: (open: boolean) => void;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const colors = useRef<HTMLDetailsElement>(null);
  function syncColorPanel() {
    onColorPanelChange(!!menu.current?.open && !!colors.current?.open);
  }
  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (menu.current?.open && event.target instanceof Node && !menu.current.contains(event.target)) menu.current.open = false;
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);
  const count = [filters.author, filters.color, filters.date].filter(Boolean).length;
  const dots = (colors: readonly (readonly [string, string])[]) => colors.map(([color, label]) => (
    <button type="button" className="mood-filter-dot" key={color} aria-label={label} title={label}
      aria-pressed={filters.color?.toLowerCase() === color.toLowerCase()} style={{ backgroundColor: color }}
      onClick={() => set({ ...filters, color })} />
  ));
  return <div className="mood-filters">
    <details ref={menu} onToggle={syncColorPanel}>
      <summary>Фильтр</summary>
      <div className="mood-filter-menu">
        <details>
          <summary>Участники</summary>
          <div className="mood-filter-options" role="group" aria-label="Фильтр по автору">
            <button type="button" aria-pressed={!filters.author} onClick={() => set({ ...filters, author: undefined })}>Все участники</button>
            {authors.map(author => <button type="button" key={author.id} aria-pressed={filters.author === author.id}
              onClick={() => set({ ...filters, author: author.id })}>{author.name}</button>)}
          </div>
        </details>
        <details ref={colors} onToggle={syncColorPanel}>
          <summary>Цвета</summary>
          <div className="mood-color-filters" role="group" aria-label="Фильтр по цвету">
            <div className="mood-filter-swatches" aria-label="Интерьерные цвета">
              {dots(interiorColors)}
              <label className="mood-custom-filter" title="Свой цвет">
                <input type="color" aria-label="Свой цвет" value={filters.color ?? '#ad8460'}
                  onChange={event => set({ ...filters, color: event.currentTarget.value })} />
              </label>
            </div>
            {!!swatches.length && <>
              <span>Цвета доски</span>
              <div className="mood-filter-swatches" aria-label="Цвета доски">{dots(swatches.map(color => [color, color.toUpperCase()]))}</div>
            </>}
            {filters.color && <button type="button" onClick={() => set({ ...filters, color: undefined })}>Сбросить цвет</button>}
          </div>
        </details>
        <button type="button" onClick={() => { if (menu.current) menu.current.open = false; showDates(); }}>По дате</button>
      </div>
    </details>
    {!!count && <button type="button" className="mood-filter-reset" aria-label="Сбросить фильтры"
      onClick={() => set({ favorite: filters.favorite })}>{count}<X size={12} /></button>}
  </div>;
}

const DATE_ROW = 34;
const dateLabel = new Intl.DateTimeFormat('ru', { day: '2-digit', month: 'short' });
const fullDateLabel = new Intl.DateTimeFormat('ru', { dateStyle: 'long' });

export function MoodboardDateWheel({ dates, chosen, set, close }: {
  dates: string[]; chosen?: string; set: (date?: string) => void; close: () => void;
}) {
  const rows = ['', ...dates];
  const panel = useRef<HTMLDivElement>(null);
  const selectedIndex = Math.max(0, rows.indexOf(chosen ?? ''));
  const current = useRef(-1);
  const hoverTimer = useRef(0);
  const drag = useRef<{ y: number; scroll: number; moved: boolean }>();
  const [dragging, setDragging] = useState(false);
  const cancelHover = () => window.clearTimeout(hoverTimer.current);
  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);
  useLayoutEffect(() => {
    if (!panel.current || current.current === selectedIndex) return;
    current.current = selectedIndex;
    panel.current.scrollTop = selectedIndex * DATE_ROW;
  }, [selectedIndex]);
  const scrollTo = (index: number) => {
    cancelHover();
    panel.current?.scrollTo({ top: index * DATE_ROW, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  };
  return <section className="mood-date-wheel" aria-label="Фильтр по дате" onWheel={e => { cancelHover(); e.stopPropagation(); }} onPointerDown={e => {
    cancelHover(); e.stopPropagation();
  }}>
    <button type="button" className="mood-date-close" aria-label="Закрыть выбор даты" onClick={close}><X size={14} /></button>
    <div className="mood-date-scroll" data-dragging={dragging} ref={panel} onScroll={e => {
      const index = Math.max(0, Math.min(rows.length - 1, Math.round(e.currentTarget.scrollTop / DATE_ROW)));
      if (index === current.current) return;
      current.current = index; tactileTick(); set(rows[index] || undefined);
    }} onPointerDown={e => {
      if (e.pointerType === 'mouse' && e.button === 0) drag.current = { y: e.clientY, scroll: e.currentTarget.scrollTop, moved: false };
    }} onPointerMove={e => {
      const start = drag.current;
      if (!start || !(e.buttons & 1) || (!start.moved && Math.abs(start.y - e.clientY) < 4)) return;
      if (!start.moved) {
        start.moved = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDragging(true);
      }
      e.currentTarget.scrollTop = start.scroll + start.y - e.clientY;
    }} onPointerUp={() => {
      if (drag.current?.moved) scrollTo(current.current);
      drag.current = undefined; setDragging(false);
    }} onPointerCancel={() => { drag.current = undefined; setDragging(false); }}>
      {rows.map((date, i) => {
        const value = new Date(date + 'T12:00:00');
        return <button key={date} type="button" aria-pressed={(chosen ?? '') === date}
          aria-label={date ? fullDateLabel.format(value) : 'Все даты'}
          onPointerEnter={event => {
            if (event.pointerType === 'mouse' && !event.buttons && i !== current.current)
              hoverTimer.current = window.setTimeout(() => scrollTo(i), 220);
          }} onPointerLeave={cancelHover} onClick={() => scrollTo(i)}>
          <span>{date ? dateLabel.format(value).replace('.', '') : 'Все'}</span>
        </button>;
      })}
    </div>
  </section>;
}
