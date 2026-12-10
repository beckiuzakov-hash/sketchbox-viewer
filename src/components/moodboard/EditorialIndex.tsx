import { coverRect, defaultCover, maxCoverPatina, type CoverSettings } from '../../types/cover';
import type { BoardItem } from '../../types/moodboard';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, FolderOpen, LayoutGrid, MoreHorizontal, Pencil, Plus, X } from 'lucide-react';
import { getVersion } from '@tauri-apps/api/app';
import { isTauri } from '@tauri-apps/api/core';
import { coverThumbnail, getProjectCoverOptions, setProjectCover, useViewerStore } from '../../store/useViewerStore';
import { CoverPatina } from './CoverPatina';
import { HomeArrow } from './HomeArrow';
import { HomeLight } from './HomeLight';
import type { VisualPreferences } from './moodboardPreferences';
import { version as browserVersion } from '../../../package.json';
import { useCoverFlowMotion } from './useCoverFlowMotion';
import type { CSSProperties, MouseEvent, ReactNode, MutableRefObject } from 'react';

export interface CoverEntry {
  id: string;
  title: string;
  kind: 'folder' | 'project';
  count: number;
  createdAt?: number;
  updatedAt?: number;
  image?: string;
  fallbackImage?: string;
  settings?: CoverSettings;
  loadFolderPhotos?: (signal: AbortSignal) => Promise<{ photos: BoardItem[]; selected?: string; release?: () => void }>;
  saveFolderCover?: (photoId: string | undefined, settings: CoverSettings, browserImage?: string) => Promise<void>;
  reopen?: () => void;
}

function EntryType({ entry }: { entry: CoverEntry }) {
  const folder = entry.kind === 'folder';
  const Icon = folder ? FolderOpen : LayoutGrid;
  return <span className="ed-entry-type" data-kind={entry.kind}>
    <Icon size={13} strokeWidth={1.5} aria-hidden="true" />
    {folder ? 'Папка' : 'Проект'} · {entry.count.toLocaleString('ru')} {folder ? 'фото' : 'ассетов'}
  </span>;
}

function InlineProjectName({ entry, finish }: { entry: Pick<CoverEntry, 'id' | 'title'>; finish: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const settled = useRef(false);
  useLayoutEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  function end(value?: string) {
    if (settled.current) return;
    settled.current = true;
    const name = value?.trim();
    if (name && name !== entry.title) {
      const state = useViewerStore.getState();
      void state.renameProject(entry.id, name).catch(() => state.notify('Не удалось переименовать проект.'));
    }
    finish();
  }

  return <input ref={input} className="ed-project-name-input" aria-label="Название проекта" maxLength={80}
    defaultValue={entry.title} onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}
    onBlur={event => end(event.currentTarget.value)} onKeyDown={event => {
      if (event.nativeEvent.isComposing || !['Enter', 'Escape'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      end(event.key === 'Enter' ? event.currentTarget.value : undefined);
    }} />;
}

function CoverEditor({ entry, dismiss }: { entry: CoverEntry; dismiss: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [photos, setPhotos] = useState<BoardItem[]>();
  const [photoId, setPhotoId] = useState<string>();
  const [preview, setPreview] = useState<{ photo: BoardItem; source?: string }>();
  const [draft, setDraft] = useState(entry.settings ?? defaultCover);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [limit, setLimit] = useState(16);
  const heading = useId();
  const drag = useRef<{ id: number; x: number; y: number; startX: number; startY: number; overflowX: number; overflowY: number }>();
  useLayoutEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    const request = new AbortController();
    let release: (() => void) | undefined;
    const task = entry.kind === 'folder' ? entry.loadFolderPhotos?.(request.signal) : getProjectCoverOptions(entry.id);
    void task?.then(result => {
      release = 'release' in result ? result.release : undefined;
      if (request.signal.aborted) { release?.(); return; }
      setPhotos(result.photos);
      setPhotoId(result.photos.some(photo => photo.id === result.selected) ? result.selected : undefined);
    }).catch(() => { if (!request.signal.aborted) setError('Не удалось загрузить фотографии.'); });
    return () => { request.abort(); release?.(); };
  }, [entry]);
  const photo = photos?.find(item => item.id === photoId) ?? photos?.[0];
  useEffect(() => {
    if (!photo || entry.kind === 'folder') return;
    let active = true;
    void coverThumbnail(photo).then(source => { if (active) setPreview({ photo, source }); });
    return () => { active = false; };
  }, [photo, entry.kind]);

  const source = entry.kind === 'folder' ? photo?.source : preview?.photo === photo ? preview?.source : entry.image;
  const clamp = (value: number) => Math.max(0, Math.min(1, value));
  function update<K extends keyof CoverSettings>(key: K, value: CoverSettings[K]) {
    setDraft(current => ({ ...current, [key]: value }));
  }
  async function save() {
    setBusy(true);
    setError('');
    try {
      if (entry.kind === 'project') await setProjectCover(entry.id, photoId, draft);
      else if (entry.saveFolderCover) {
        const browserImage = photoId && photo?.source?.startsWith('blob:') ? await coverThumbnail(photo) : undefined;
        await entry.saveFolderCover(photoId, draft, browserImage);
      }
      dismiss();
    } catch {
      setError('Не удалось сохранить обложку.');
      setBusy(false);
    }
  }

  const sliders = [
    ['zoom', 'Масштаб', 1, 3, .01],
    ['patina', 'Патина', 0, maxCoverPatina, .01],
    ['grain', 'Зерно', 0, 1, .01],
    ['grainSize', 'Размер зерна', .65, 1.35, .05],
  ] as const;

  return <dialog ref={dialog} className="ed-project-manage ed-cover-editor" aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); if (!busy) dismiss(); }}
    onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()} onWheel={event => event.stopPropagation()}>
    <header><h2 id={heading}>Редактировать обложку</h2></header>
    <div className="ed-cover-editor-layout">
      <div className="ed-home-cover ed-cover-editor-preview"
        onPointerDown={event => {
          if (event.button !== 0 || busy) return;
          const img = event.currentTarget.querySelector('img');
          if (!img?.naturalWidth) return;
          const rect = coverRect(img.naturalWidth, img.naturalHeight, draft);
          const size = event.currentTarget.clientWidth;
          drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, startX: draft.x, startY: draft.y,
            overflowX: (1 - rect.w) * size, overflowY: (1 - rect.h) * size };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={event => {
          const start = drag.current;
          if (start?.id !== event.pointerId) return;
          setDraft(current => ({ ...current,
            x: start.overflowX ? clamp(start.startX + (event.clientX - start.x) / start.overflowX) : start.startX,
            y: start.overflowY ? clamp(start.startY + (event.clientY - start.y) / start.overflowY) : start.startY,
          }));
        }}
        onLostPointerCapture={() => { drag.current = undefined; }}>
        <CoverArtwork entry={entry} source={source} settings={draft} />
      </div>
      <fieldset disabled={busy} className="ed-cover-editor-controls">
        <legend>Оформление</legend>
        {sliders.map(([key, label, min, max, step]) => <label key={key}>{label}
          <input type="range" min={min} max={max} step={step} value={draft[key]} onChange={event => update(key, event.currentTarget.valueAsNumber)} />
        </label>)}
        <label>Цвет названия <select value={draft.titleColor} onChange={event => update('titleColor', event.currentTarget.value as CoverSettings['titleColor'])}>
          <option value="auto">Авто</option><option value="ivory">Слоновая кость</option><option value="graphite">Графит</option>
        </select></label>
        <label>Показывать название <input type="checkbox" checked={draft.showTitle} onChange={event => update('showTitle', event.currentTarget.checked)} /></label>
        <label>Показывать метаданные <input type="checkbox" checked={draft.showMetadata} onChange={event => update('showMetadata', event.currentTarget.checked)} /></label>
      </fieldset>
    </div>
    <div className="ed-cover-editor-choices" aria-label="Фотографии для обложки">
      {photos?.slice(0, limit).map(item => <button type="button" key={item.id} disabled={busy}
        aria-pressed={item.id === photo?.id} title={item.sourceName || item.text} onClick={() => {
          setPhotoId(item.id);
          setDraft(current => ({ ...current, x: .5, y: .5, zoom: 1 }));
        }}><img src={item.source} alt={item.sourceName || item.text || 'Фото'} loading="lazy" draggable={false} /></button>)}
      {photos && photos.length > limit && <button type="button" onClick={() => setLimit(value => value + 16)}>Ещё фото</button>}
    </div>
    {!photos && !error && <p role="status">Загружаем фотографии…</p>}
    {error && <p role="alert">{error}</p>}
    <footer>
      <button type="button" disabled={busy} onClick={() => { setDraft(defaultCover); setPhotoId(undefined); }}>Сбросить настройки</button>
      <button type="button" disabled={busy} onClick={dismiss}>Отмена</button>
      <button type="button" disabled={busy || !photos} onClick={() => void save()}>Сохранить</button>
    </footer>
  </dialog>;
}

function ProjectActions({ entry, rename, children, coverEntry }: {
  entry: Pick<CoverEntry, 'id' | 'title'>;
  coverEntry?: CoverEntry;
  rename: () => void;
  children: (actions: ReactNode, openMenu: (event: MouseEvent<HTMLElement>) => void) => ReactNode;
}) {
  const menu = useRef<HTMLDialogElement>(null);
  const confirmation = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [pickCover, setPickCover] = useState(false);

  function openMenu(event: MouseEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = event.type === 'contextmenu' && event.clientX ? event.clientX : bounds.left;
    const y = event.type === 'contextmenu' && event.clientY ? event.clientY : bounds.bottom + 4;
    const element = menu.current;
    if (!element || element.open) return;
    element.style.left = Math.max(8, Math.min(x, innerWidth - 244)) + 'px';
    element.style.top = Math.max(8, Math.min(y, innerHeight - 132)) + 'px';
    element.showModal();
  }

  async function remove() {
    if (busy) return;
    setBusy(true);
    setError(false);
    try {
      await useViewerStore.getState().deleteProject(entry.id);
      confirmation.current?.close();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  const trigger = <button type="button" className="ed-project-more" aria-haspopup="dialog"
    title="Действия проекта" aria-label={'Действия проекта «' + entry.title + '»'}
    onPointerDown={event => event.stopPropagation()} onClick={openMenu}>
    <MoreHorizontal size={18} aria-hidden="true" />
  </button>;

  return <>
    {children(trigger, openMenu)}
    <dialog ref={menu} className="ed-project-context" aria-label="Действия проекта"
      onPointerDown={event => event.stopPropagation()} onWheel={event => event.stopPropagation()}
      onClick={event => {
        event.stopPropagation();
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}>
      {coverEntry?.kind !== 'folder' && <button type="button" autoFocus onClick={() => { menu.current?.close(); rename(); }}>Переименовать</button>}
      {coverEntry && <button type="button" onClick={() => {
        menu.current?.close();
        setPickCover(true);
      }}>Редактировать обложку</button>}
      {coverEntry?.kind !== 'folder' && <button type="button" onClick={() => {
        menu.current?.close();
        setError(false);
        confirmation.current?.showModal();
      }}>Удалить проект</button>}
    </dialog>
    {pickCover && coverEntry && <CoverEditor entry={coverEntry} dismiss={() => setPickCover(false)} />}
    <dialog ref={confirmation} className="ed-project-manage" aria-labelledby={titleId}
      onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}
      onWheel={event => event.stopPropagation()} onCancel={event => { if (busy) event.preventDefault(); }}>
      <header><h2 id={titleId}>Удалить проект «{entry.title}»?</h2></header>
      <form onSubmit={event => { event.preventDefault(); void remove(); }}>
        <p>Фото на диске не удаляются.</p>
        {error && <p role="alert">Не удалось удалить проект.</p>}
        <footer>
          <button type="button" disabled={busy} autoFocus onClick={() => confirmation.current?.close()}>Отмена</button>
          <button type="submit" disabled={busy}>Удалить проект</button>
        </footer>
      </form>
    </dialog>
  </>;
}

export function ActiveProjectTitle({ entry }: { entry: Pick<CoverEntry, 'id' | 'title'> }) {
  const [editing, setEditing] = useState(false);
  return <ProjectActions entry={entry} rename={() => setEditing(true)}>
    {actions => <span className="ed-active-project">
      {editing ? <InlineProjectName entry={entry} finish={() => setEditing(false)} />
        : <button type="button" className="ed-active-project-title" title="Переименовать проект" onClick={() => setEditing(true)}>
          <span>{entry.title}</span><Pencil size={13} aria-hidden="true" />
        </button>}
      {actions}
    </span>}
  </ProjectActions>;
}

export function ProjectsMenu({ entries, current, open, create, archive }: {
  entries: CoverEntry[];
  current?: string;
  open: (entry: CoverEntry) => void;
  create: () => void;
  archive: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<string>();
  const query = search.trim().toLocaleLowerCase('ru');
  const matches = entries.filter(entry => entry.title.toLocaleLowerCase('ru').includes(query));
  function choose(action: () => void) {
    dialog.current?.close();
    action();
  }
  return <>
    <button type="button" aria-haspopup="dialog" onClick={() => {
      setSearch('');
      dialog.current?.showModal();
      searchInput.current?.focus();
    }}>Проекты</button>
    <dialog ref={dialog} className="ed-project-index" aria-labelledby="ed-project-index-title"
      onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
      <header>
        <h2 id="ed-project-index-title">Проекты</h2>
        <button type="button" aria-label="Закрыть список проектов" onClick={() => dialog.current?.close()}><X size={18} /></button>
      </header>
      <div className="ed-project-index-actions">
        <button type="button" aria-label="+ Проект" onClick={() => choose(create)}><Plus size={14} /> Проект</button>
        <button type="button" disabled={!entries.length} onClick={() => choose(archive)}>Архив</button>
      </div>
      <input ref={searchInput} type="search" aria-label="Поиск проектов" placeholder="Поиск по названию" value={search}
        onChange={event => setSearch(event.currentTarget.value)} />
      <ul>
        {matches.map(entry => <li key={entry.id}>
          <ProjectActions entry={entry} coverEntry={entry} rename={() => setEditing(entry.id)}>
            {(actions, openMenu) => <div className="ed-project-row" onContextMenu={openMenu}>
              {editing === entry.id ? <InlineProjectName entry={entry} finish={() => setEditing(undefined)} />
                : <button type="button" className="ed-project-row-open" aria-current={entry.id === current ? 'true' : undefined}
                  onClick={() => choose(() => open(entry))}>
                  <span>{entry.title}</span><EntryType entry={entry} /><ArrowRight size={15} />
                </button>}
              {actions}
            </div>}
          </ProjectActions>
        </li>)}
      </ul>
      {!matches.length && <p>Проекты не найдены</p>}
    </dialog>
  </>;
}

export function EditorialIndex({ projects, recentFolders, style, open, create, openFolder, current, settings, browseArchive, visual }: {
  projects: CoverEntry[];
  recentFolders: CoverEntry[];
  style: CSSProperties;
  open: (entry: CoverEntry) => void;
  create: () => void;
  openFolder: () => void;
  current?: string;
  settings: ReactNode;
  browseArchive: boolean;
  visual: VisualPreferences;
}) {
  const [mode, setMode] = useState<'projects' | 'folders'>(() => browseArchive || projects.length || !recentFolders.length
    ? 'projects' : 'folders');
  const travel = useRef(0);
  const [version, setVersion] = useState(() => isTauri() ? '' : browserVersion);
  useEffect(() => {
    if (isTauri()) {
      void getVersion().then(setVersion).catch(error => console.error('Could not read the application version.', error));
    }
  }, []);
  const wakeLight = useRef<(() => void)>();
  const entries = mode === 'projects' ? projects : recentFolders;
  return <div className="ed-index ed-charcoal" style={style}>
    {visual.rendering !== 'economy' && <HomeLight travel={travel} wakeOnTravel={wakeLight} visual={visual} />}
    <header className="ed-index-header">
      <div className="ed-home-wordmark"><strong>SketchBox Viewer</strong>{version && <><span aria-hidden="true">/</span><span>v{version}</span></>}</div>
      <nav aria-label="Действия на главной" onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
        {settings}
        <button type="button" onClick={openFolder} aria-label="Открыть папку">[Папка]</button>
        <button type="button" onClick={create} aria-label="Новый проект">[+ Проект]</button>
      </nav>
    </header>
    <HomeCarousel key={mode} travel={travel} wakeLight={wakeLight} animateArrows={visual.membrane}
      limitDensity={visual.rendering !== 'maximum'} entries={entries} current={mode === 'projects' ? current : undefined}
      open={entry => entry.reopen ? entry.reopen() : open(entry)}
      emptyLabel={mode === 'projects' ? 'Создать проект' : 'Открыть папку'}
      add={mode === 'projects' ? create : openFolder} />
    <footer className="ed-home-footer">
      <div className="ed-home-modes" role="group" aria-label="Тип карточек">
        <button type="button" aria-pressed={mode === 'projects'} onClick={() => setMode('projects')}>Проекты</button>
        <span aria-hidden="true">/</span>
        <button type="button" aria-pressed={mode === 'folders'} onClick={() => setMode('folders')}>Папки</button>
      </div>
      <nav className="ed-home-recents" aria-label="Недавние папки">
        {recentFolders.map(entry => <button key={entry.id} type="button" title={entry.title} onClick={entry.reopen}>
          <FolderOpen size={17} strokeWidth={1.35} aria-hidden="true" /><span>[{entry.title}]</span>
        </button>)}
      </nav>
      <span className="ed-home-total" title="Всего элементов в карусели" aria-label={'Всего элементов в карусели: ' + entries.length}>
        {entries.length.toLocaleString('ru')}
      </span>
    </footer>
  </div>;
}

const coverDate = new Intl.DateTimeFormat('ru-RU', { year: '2-digit', month: '2-digit', day: '2-digit' });

function CoverMetadata({ entry }: { entry: CoverEntry }) {
  if (entry.kind === 'folder') return <span className="ed-cover-metadata" aria-hidden="true">
    <span>{entry.count.toLocaleString('ru')} фото</span>
  </span>;
  return <span className="ed-cover-metadata" aria-hidden="true">
    <span>{entry.createdAt && Number.isFinite(entry.createdAt) ? 'CREATED / ' + coverDate.format(entry.createdAt) : ''}</span>
    <span>{entry.updatedAt && Number.isFinite(entry.updatedAt) ? 'UPDATED / ' + coverDate.format(entry.updatedAt) : ''}</span>
  </span>;
}

function EditorialCoverTitle({ title }: { title: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const text = ref.current;
    const cover = text?.closest<HTMLElement>('.ed-home-cover');
    if (!text || !cover) return;
    const measure = document.createElement('canvas').getContext('2d');
    const family = getComputedStyle(text).fontFamily;
    const words = title.toLocaleUpperCase().split(/\s+/);
    function fit() {
      const width = text!.clientWidth;
      if (!width) return;
      let lower = 4, upper = Math.min(width / .8, cover!.clientHeight) * .112;
      for (let pass = 0; pass < 9; pass++) {
        const size = (lower + upper) / 2;
        text!.style.fontSize = size + 'px';
        if (measure) measure.font = size + 'px ' + family;
        const wordFits = !measure || words.every(word => measure.measureText(word).width <= width);
        if (wordFits && text!.scrollHeight <= size * 2.08 + 2) lower = size;
        else upper = size;
      }
      text!.style.fontSize = lower + 'px';
    }
    const observer = new ResizeObserver(fit);
    observer.observe(cover);
    fit();
    return () => observer.disconnect();
  }, [title]);
  return <span ref={ref} className="ed-editorial-cover-title" aria-hidden="true">{title}</span>;
}

function CoverArtwork({ entry, source, settings, frame = 0 }: {
  entry: CoverEntry; source?: string; settings: CoverSettings; frame?: number;
}) {
  const [size, setSize] = useState<{ source: string; dimensions: { width: number; height: number } }>();
  const [failed, setFailed] = useState<string>();
  const displayed = source === failed ? entry.fallbackImage : source;
  const dimensions = size?.source === displayed ? size?.dimensions : undefined;
  const rect = dimensions ? coverRect(dimensions.width, dimensions.height, settings) : undefined;
  return <>
    {displayed && displayed !== failed ? <img key={displayed} src={displayed} alt="" draggable={false}
      style={rect ? { width: rect.w * 100 + '%', height: rect.h * 100 + '%', left: rect.x * 100 + '%', top: rect.y * 100 + '%' } : undefined}
      onLoad={event => {
        const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
        setSize({ source: displayed, dimensions: { width, height } });
      }}
      onError={() => setFailed(displayed)} />
      : entry.kind === 'folder' ? <FolderOpen size={48} strokeWidth={1} aria-hidden="true" />
      : <span className={'ed-home-cover-art ed-home-cover-art-' + frame % 4} aria-hidden="true" />}
    <CoverPatina id={entry.id} source={displayed} title={entry.title} settings={settings} dimensions={dimensions} />
    <span className="ed-cover-type-layer" data-ink={settings.titleColor}>
      {settings.showTitle && <EditorialCoverTitle title={entry.title} />}
      {settings.showMetadata && <CoverMetadata entry={entry} />}
    </span>
  </>;
}

const padNumber = (value: number) => String(value).padStart(2, '0');

function HomeCarousel({ travel, wakeLight, animateArrows, limitDensity, entries, current, open, emptyLabel, add }: {
  travel: MutableRefObject<number>;
  wakeLight: MutableRefObject<(() => void) | undefined>;
  animateArrows: boolean;
  limitDensity: boolean;
  entries: CoverEntry[];
  current?: string;
  open: (entry: CoverEntry) => void;
  emptyLabel: string;
  add: () => void;
}) {
  const initial = Math.max(0, entries.findIndex(entry => entry.id === current));
  const [index, setIndex] = useState(initial);
  const [editing, setEditing] = useState<string>();
  const { position, animation, animate, place } = useCoverFlowMotion(initial);
  useLayoutEffect(() => {
    travel.current = position;
    wakeLight.current?.();
  }, [position, travel, wakeLight]);
  const selected = Math.min(index, Math.max(0, entries.length - 1));
  const active = entries[selected];
  const previousCount = useRef(entries.length);
  const wheel = useRef({ delta: 0, time: 0 });
  useLayoutEffect(() => {
    if (index === selected && previousCount.current === entries.length) return;
    previousCount.current = entries.length;
    setIndex(selected);
    place(selected);
    animation.current.target = selected;
  }, [animation, entries.length, index, place, selected]);

  function goTo(next: number, immediate = false) {
    if (!entries.length) return;
    const target = (next % entries.length + entries.length) % entries.length;
    setIndex(target);
    if (immediate) {
      place(target);
      animation.current.target = target;
    } else {
      const currentFrame = animation.current.target;
      const currentIndex = (currentFrame % entries.length + entries.length) % entries.length;
      const delta = target - currentIndex;
      const distance = Math.abs(delta) > entries.length / 2 ? delta - Math.sign(delta) * entries.length : delta;
      animate(entries.length < 3 ? target : currentFrame + distance);
    }
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (!active || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
        (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable]')) ||
        document.querySelector('dialog[open], [data-board-settings][data-open=true]')) return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        goTo(selected + (event.key === 'ArrowRight' ? 1 : -1));
      } else if (event.key === 'Enter' && !(event.target instanceof Element && event.target.closest('button,a'))) {
        event.preventDefault();
        open(active);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return <main className="ed-home-carousel">
    <div className="ed-home-stage" aria-label="Карусель" onWheel={event => {
      if (entries.length < 2 || document.querySelector('dialog[open]')) return;
      const now = performance.now();
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
      wheel.current.delta = (now - wheel.current.time > 180 ? 0 : wheel.current.delta) + delta * scale;
      wheel.current.time = now;
      if (Math.abs(wheel.current.delta) >= 42) {
        goTo(selected + Math.sign(wheel.current.delta));
        wheel.current.delta = 0;
      }
    }}>
      {active ? <>
        {entries.map((entry, frame) => {
          const rawOffset = frame - position;
          const offset = entries.length > 2 ? rawOffset - Math.round(rawOffset / entries.length) * entries.length : rawOffset;
          const distance = Math.abs(offset);
          if (distance > 3.4) return null;
          const displacement = Math.sign(offset) * (Math.min(distance, 1) * 71 + Math.max(0, distance - 1) * 34);
          const centered = frame === selected;
          const cover = <button className="ed-home-cover" type="button" aria-label={entry.title} title={entry.title}
            aria-current={centered || undefined} onClick={() => centered ? open(entry) : goTo(frame)}>
            <CoverArtwork entry={entry} source={entry.image} settings={entry.settings ?? defaultCover} frame={frame} />
          </button>;
          return <div className="ed-home-card" key={entry.id} style={{
            transform: 'translate3d(' + (displacement - 50) + '%,-50%,' + (-distance * 12) + 'px) rotateY(' +
              Math.max(-12, Math.min(12, -offset * 2)) + 'deg) scale(' + Math.max(.60, 1 - distance * .20) + ')',
            zIndex: 20 - Math.round(distance * 4), opacity: Math.max(.1, 1 - distance * .13),
          }}>
            {<ProjectActions entry={entry} coverEntry={entry} rename={() => {
              goTo(frame, true);
              setEditing(entry.id);
            }}>{(actions, showMenu) => <div className="ed-home-project" onContextMenu={showMenu}>
              {cover}{actions}
            </div>}</ProjectActions>}
          </div>;
        })}
        <HomeArrow direction={-1} disabled={entries.length < 2} animated={animateArrows} limitDensity={limitDensity} navigate={() => goTo(selected - 1)} />
        <HomeArrow direction={1} disabled={entries.length < 2} animated={animateArrows} limitDensity={limitDensity} navigate={() => goTo(selected + 1)} />
      </> : <button type="button" className="ed-home-empty" onClick={add}><Plus size={18} />{emptyLabel}</button>}
    </div>
    <div className="ed-home-caption" aria-live="polite">
      {active && <>
        <div className="ed-home-caption-line">
          <span>{padNumber(selected + 1)} / {padNumber(entries.length)} ·</span>
          {editing === active.id ? <InlineProjectName entry={active} finish={() => setEditing(undefined)} />
            : <span className="ed-home-title" title={active.title}>{active.title}</span>}
        </div>
      </>}
    </div>
  </main>;
}
