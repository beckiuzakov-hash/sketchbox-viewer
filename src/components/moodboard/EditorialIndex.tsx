import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, FolderOpen, Plus, Settings, X } from 'lucide-react';
import { tactileTick } from './tactileAudio';
import { useCoverFlowMotion } from './useCoverFlowMotion';
import type { CSSProperties, PointerEvent, ReactNode } from 'react';

export interface CoverEntry {
  id: string;
  title: string;
  subtitle: string;
  image?: string;
}

const number = (n: number) => String(n).padStart(2, '0');

export function EditorialIndex({ entries, style, open, create, openFolder, current, appSettings, versionPill }: {
  entries: CoverEntry[];
  style: CSSProperties;
  open: (entry: CoverEntry) => void;
  create: () => void;
  openFolder: () => void;
  current: string | undefined;
  appSettings: ReactNode;
  versionPill: ReactNode;
}) {
  const initial = Math.max(0, entries.findIndex(e => e.id === current));
  const [selected, setSelected] = useState(initial);
  const { position, animation, animate, place } = useCoverFlowMotion(initial);
  const center = Math.min(selected, Math.max(0, entries.length - 1));
  const wheel = useRef({ value: 0, at: 0 });
  const drag = useRef<{ id: number; x: number; start: number; moved: boolean }>();
  const suppressClick = useRef(false);
  const skipClickTimer = useRef(0);
  const currentEntry = entries[center];
  const projectIndex = useRef<HTMLDialogElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  function showProjectIndex() {
    setSearch('');
    projectIndex.current?.showModal();
    searchInput.current?.focus();
  }
  const [search, setSearch] = useState('');
  const query = search.trim().toLocaleLowerCase('ru');
  const matches = entries.map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => entry.title.toLocaleLowerCase('ru').includes(query));

  function snap(index: number) {
    const target = Math.max(0, Math.min(entries.length - 1, index));
    if (target !== center) tactileTick();
    setSelected(target);
    animate(target);
  }

  useEffect(() => () => {
    window.clearTimeout(skipClickTimer.current);
  }, []);
  useEffect(() => {
    function keys(event: KeyboardEvent) {
      if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey ||
        (event.target instanceof Element && event.target.closest('input,textarea,select')) || document.querySelector('dialog[open]')) return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        snap(center + (event.key === 'ArrowLeft' ? -1 : 1));
      }
    }
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  });

  function pointerMove(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start || start.id !== event.pointerId || !(event.buttons & 1) && event.pointerType === 'mouse') return;
    const movement = event.clientX - start.x;
    if (Math.abs(movement) < 7 && !start.moved) return;
    if (!start.moved) { start.moved = true; event.currentTarget.setPointerCapture(event.pointerId); }
    const target = Math.max(-.18, Math.min(entries.length - .82, start.start - movement / Math.max(180, event.currentTarget.clientWidth * .24)));
    place(target);
  }
  function finish(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    drag.current = undefined;
    if (!start.moved) return;
    suppressClick.current = true;
    window.clearTimeout(skipClickTimer.current);
    skipClickTimer.current = window.setTimeout(() => { suppressClick.current = false; }, 180);
    snap(Math.round(animation.current.position + (start.x - event.clientX) / 1100));
  }

  return <div className="ed-index ed-paper" style={style}>
    <header className="ed-index-header">
      <strong className="ed-viewer-wordmark">SketchBox Viewer</strong>
      <nav aria-label="Навигация по проектам">
        <button type="button" onClick={openFolder}><FolderOpen size={15} /> Открыть папку</button>
        <button type="button" className="ed-index-create" aria-label="+ Проект" onClick={create}><Plus size={13} /> Проект</button>
        <button type="button" aria-haspopup="dialog" onClick={showProjectIndex}>Проекты</button>
        <button onClick={() => document.querySelector<HTMLInputElement>('.ed-scrubber input')?.focus()}>Архив</button>
        <div className="viewer-app-menu">
          {versionPill}
          <details className="ed-settings">
            <summary aria-label="Настройки приложения" title="Настройки приложения"><Settings size={17} /></summary>
            <div className="ed-settings-panel mood-background-panel">{appSettings}</div>
          </details>
        </div>
      </nav>
    </header>
    <main className="ed-index-main">
      <div className="ed-coverflow" aria-label="Карусель проектов" onWheel={event => {
        const now = performance.now();
        const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
        const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
        const accumulated = (now - wheel.current.at > 180 ? 0 : wheel.current.value) + delta * scale;
        wheel.current = { value: accumulated, at: now };
        if (Math.abs(accumulated) >= 42) {
          snap(center + Math.sign(accumulated));
          wheel.current.value = 0;
        }
      }} onPointerDown={event => {
        if (event.button === 0) drag.current = { id: event.pointerId, x: event.clientX, start: animation.current.position, moved: false };
      }} onPointerMove={pointerMove} onPointerUp={finish} onPointerCancel={finish}>
        <div className="ed-crosshair" aria-hidden="true" />
        {entries.map((entry, index) => {
          const distance = index - position;
          const d = entries.length > 2 && Math.abs(distance) > entries.length / 2
            ? distance - Math.sign(distance) * entries.length : distance;
          if (Math.abs(d) > 4.2) return null;
          const amount = Math.abs(d);
          const offset = Math.sign(d) * (amount < 1 ? amount * 48 : 48 + (amount - 1) * 36);
          return <button type="button" className="ed-cover" data-active={index === center} key={entry.id} aria-label={entry.title}
            aria-current={index === center ? 'true' : undefined}
            style={{ transform: `translate3d(${offset - 50}%, -50%, ${-62 * amount}px) rotateY(${Math.max(-17, Math.min(17, d * -9))}deg) scale(${Math.max(.69, 1 - amount * .088)})`,
              zIndex: Math.round(45 - amount * 8), opacity: Math.max(.2, 1 - amount * .23) }}
            onClick={() => {
              if (suppressClick.current) return;
              if (index === center) open(entry); else snap(index);
            }}>
            {entry.image ? <img src={entry.image} alt="" draggable={false} /> : <span className={'ed-cover-image ed-cover-image-' + (index % 4)} aria-hidden="true" />}
          </button>;
        })}
      </div>
      {currentEntry ? <div className="ed-cover-caption" aria-live="polite">
        <h1>{currentEntry.title}</h1><p>{currentEntry.subtitle}</p>
      </div> : <p className="ed-cover-caption">Нет доступных проектов</p>}
    </main>
    <footer className="ed-index-footer">
      <div className="ed-index-quick-actions">
        <button type="button" className="ed-project-jump" onClick={openFolder}><FolderOpen size={15} /> Открыть папку</button>
        <button type="button" aria-haspopup="dialog" className="ed-project-jump" onClick={showProjectIndex}>Проекты и доски</button>
      </div>
      <div className="ed-scrubber">
        <button aria-label="Предыдущий проект" disabled={center === 0} onClick={() => snap(center - 1)}><ArrowLeft size={16} /></button>
        <output>{number(entries.length ? center + 1 : 0)} / {number(entries.length)}</output>
        <input type="range" min={0} max={Math.max(0, entries.length - 1)} value={center} aria-label="Позиция в архиве"
          onChange={event => snap(Number(event.currentTarget.value))} />
        <button aria-label="Следующий проект" disabled={center >= entries.length - 1} onClick={() => snap(center + 1)}><ArrowRight size={16} /></button>
      </div>
      {currentEntry && <button className="ed-index-open" onClick={() => open(currentEntry)}>Открыть <ArrowRight size={15} /></button>}
    </footer>
    <dialog ref={projectIndex} className="ed-project-index" aria-labelledby="ed-project-index-title">
      <header>
        <h2 id="ed-project-index-title">Проекты</h2>
        <button type="button" aria-label="Закрыть список проектов" onClick={() => projectIndex.current?.close()}><X size={18} /></button>
      </header>
      <input ref={searchInput} type="search" aria-label="Поиск проектов" placeholder="Поиск по названию" value={search}
        onChange={event => setSearch(event.currentTarget.value)} />
      <ul>
        {matches.map(({ entry, index }) => <li key={entry.id}>
          <button type="button" aria-current={index === center ? 'true' : undefined} onClick={() => {
            snap(index);
            projectIndex.current?.close();
          }}>
            <span>{entry.title}</span><small>{entry.subtitle}</small><ArrowRight size={15} />
          </button>
        </li>)}
      </ul>
      {!matches.length && <p>Проекты не найдены</p>}
    </dialog>
  </div>;
}
