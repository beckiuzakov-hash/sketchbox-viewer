import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, FolderOpen, Maximize2, X } from 'lucide-react';
import { useImageUrl } from './useImageUrl';
import { boardPalette } from '../../services/moodboard';
import type { BoardItem, CropRect } from '../../types/moodboard';
import { tactileTick } from './tactileAudio';
import { keyLabel, type BoardKeys } from './moodboardPreferences';
import { useCoverFlowMotion } from './useCoverFlowMotion';
import { photoFilenameTitle } from './photoLayout';
import { FavoritePhotoButton } from './MoodboardFilters';
import { PurePhotoViewer } from './PurePhotoViewer';

const LOCAL_IMAGE = 'application/x-sketchbox-local-image';

interface LocalDirectory {
  name: string;
  values(): AsyncIterable<LocalDirectory | LocalFile>;
  kind: 'directory';
}
interface LocalFile {
  name: string;
  kind: 'file';
  getFile(): Promise<File>;
}
export function pickBoardDirectory() {
  const picker = (window as Window & { showDirectoryPicker?: () => Promise<LocalDirectory> }).showDirectoryPicker;
  return picker?.call(window);
}
export type BoardPreviewPhoto = { name: string; source?: string; load?: () => Promise<File>; prepare?: () => Promise<string>; itemId?: string; origin?: string };
const localFiles = new Map<string, File>();
export function droppedFolderFile(data: DataTransfer) {
  return localFiles.get(data.getData(LOCAL_IMAGE));
}

export function LocalFolders({ choose, inspect, close, opening }: {
  choose: (file: File) => void;
  inspect: (photos: BoardPreviewPhoto[], index: number) => void;
  close: () => void;
  opening?: Promise<LocalDirectory>;
}) {
  const [trail, setTrail] = useState<LocalDirectory[]>([]);
  const [entries, setEntries] = useState<(LocalDirectory | LocalFile)[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState('');
  const directory = trail[trail.length - 1];
  const picker = (window as Window & { showDirectoryPicker?: () => Promise<LocalDirectory> }).showDirectoryPicker;
  useEffect(() => {
    let active = true;
    void opening?.then(folder => { if (active) setTrail([folder]); }).catch(error => {
      if (active && !(error instanceof DOMException && error.name === 'AbortError')) setError('Не удалось открыть папку. Можно выбрать файлы.');
    });
    return () => { active = false; };
  }, [opening]);
  useEffect(() => {
    let active = true;
    setEntries([]);
    if (directory) void (async () => {
      const next: (LocalDirectory | LocalFile)[] = [];
      for await (const entry of directory.values()) {
        if (entry.kind === 'directory' || /\.(jpg|jpeg|png|webp|avif|gif|bmp)$/i.test(entry.name)) next.push(entry);
      }
      next.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
      if (active) setEntries(next);
    })().catch(() => { if (active) setError('Не удалось прочитать папку.'); });
    return () => { active = false; };
  }, [directory]);
  const open = async () => {
    try {
      setError('');
      const folder = await pickBoardDirectory();
      if (folder) setTrail([folder]);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setError('Не удалось открыть папку. Можно выбрать файлы.');
    }
  };
  const images = directory ? entries.filter((entry): entry is LocalFile => entry.kind === 'file') : files;
  return <aside className="mood-library">
    <header><h2>Локальные папки</h2><button title="Закрыть папки" onClick={close}><X size={17} /></button></header>
    <div className="mood-library-actions">
      {picker && <button onClick={() => void open()}><FolderOpen size={15} /> Открыть папку</button>}
      <label className="mood-button">Выбрать файлы<input type="file" accept="image/*" multiple className="sr-only"
        onChange={e => { setTrail([]); setFiles([...e.currentTarget.files ?? []]); }} /></label>
    </div>
    {error && <p role="alert">{error}</p>}
    {directory && <div className="mood-path">{trail.length > 1 && <button aria-label="Родительская папка" onClick={() => setTrail(trail.slice(0, -1))}><ArrowLeft size={15} /></button>}{trail.map(e => e.name).join(' / ')}</div>}
    <div className="mood-folders">{entries.flatMap(entry => entry.kind === 'directory' ? [<button key={entry.name} onClick={() => setTrail([...trail, entry])}><FolderOpen size={15} /> {entry.name}</button>] : [])}</div>
    <div className="mood-local-grid">
      {images.map((entry, i) => <LocalThumbnail key={i + entry.name} entry={entry} choose={choose}
        inspect={() => inspect(images.map(image => ({ name: photoFilenameTitle(image.name) || image.name,
          load: () => image instanceof File ? Promise.resolve(image) : image.getFile(),
        })), i)} />)}
    </div>
  </aside>;
}

function LocalThumbnail({ entry, choose, inspect }: { entry: LocalFile | File; choose: (file: File) => void; inspect: () => void }) {
  const [preview, setPreview] = useState<{ file: File; source: string }>();
  useEffect(() => {
    let live = true;
    let source: string | undefined;
    const load = entry instanceof File ? Promise.resolve(entry) : entry.getFile();
    void load.then(file => {
      if (!live) return;
      source = URL.createObjectURL(file);
      setPreview({ file, source });
    }).catch(() => {});
    return () => { live = false; if (source) URL.revokeObjectURL(source); };
  }, [entry]);
  return <button className="mood-local-thumb" title={entry.name} disabled={!preview}
    draggable={!!preview} onDragStart={event => {
      if (!preview) return;
      const id = crypto.randomUUID();
      event.dataTransfer.setData(LOCAL_IMAGE, id);
      event.dataTransfer.effectAllowed = 'copy';
      localFiles.set(id, preview.file);
      window.setTimeout(() => localFiles.delete(id), 60000);
    }}
    onDoubleClick={() => { if (preview) choose(preview.file); }}
    onKeyDown={event => { if (event.key === '1') { event.stopPropagation(); inspect(); } }}>
    {preview && <img src={preview.source} alt="" loading="lazy" decoding="async" />}
    <span>{entry.name}</span>
  </button>;
}

export function CropPhoto({ item, commit, close }: { item: BoardItem; commit: (crop: CropRect | undefined) => void; close: () => void }) {
  const [crop, setCrop] = useState(item.crop);
  const [start, setStart] = useState<{ x: number; y: number }>();
  return <div className="mood-modal-scrim" onClick={close}>
    <section role="dialog" aria-modal="true" aria-label="Обрезать фото" onClick={e => e.stopPropagation()} className="mood-crop">
      <header><h2>Обрезать фото</h2><button onClick={close} aria-label="Закрыть"><X size={18} /></button></header>
      <div className="mood-crop-target"
        onPointerDown={e => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const r = e.currentTarget.getBoundingClientRect();
          setStart({ x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height });
        }}
        onPointerMove={e => {
          if (!start) return;
          const r = e.currentTarget.getBoundingClientRect();
          const x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
          const y = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
          if (Math.abs(x - start.x) >= .01 && Math.abs(y - start.y) >= .01)
            setCrop({ x: Math.min(start.x, x), y: Math.min(start.y, y), w: Math.abs(x - start.x), h: Math.abs(y - start.y) });
        }}
        onPointerUp={() => setStart(undefined)} onPointerCancel={() => setStart(undefined)}>
        <img src={item.source} alt={item.text || 'Фото'} draggable={false} />
        {crop && <div style={{ left: crop.x * 100 + '%', top: crop.y * 100 + '%', width: crop.w * 100 + '%', height: crop.h * 100 + '%' }} />}
      </div>
      <footer><button onClick={() => setCrop(undefined)}>Сбросить рамку</button><button className="mood-primary" onClick={() => commit(crop)}>Применить</button></footer>
    </section>
  </div>;
}

function usePreviewSource(photo: BoardPreviewPhoto | undefined) {
  const [file, setFile] = useState<{ photo: BoardPreviewPhoto; blob: File }>();
  const [prepared, setPrepared] = useState<{ photo: BoardPreviewPhoto; source: string }>();
  const [failed, setFailed] = useState<BoardPreviewPhoto>();
  const url = useImageUrl(file && file.photo === photo ? file.blob : undefined);
  useEffect(() => {
    if (!photo) return;
    let active = true;
    void photo.load?.().then(blob => { if (active) setFile({ photo, blob }); })
      .catch(() => { if (active) setFailed(photo); });
    void photo.prepare?.().then(source => { if (active) setPrepared({ photo, source }); })
      .catch(() => { if (active) setFailed(photo); });
    return () => { active = false; };
  }, [photo]);
  return {
    source: photo?.source || (prepared && prepared.photo === photo ? prepared.source : undefined) || url,
    failed: !!photo && failed === photo,
  };
}

function InspectCover({ photo, distance, active, choose }: {
  photo: BoardPreviewPhoto; distance: number; active: boolean; choose: () => void;
}) {
  const { source, failed } = usePreviewSource(photo);
  const amount = Math.abs(distance);
  return <button type="button" className="ed-inspect-cover" data-active={active}
    aria-label={photo.name} aria-current={active ? 'true' : undefined} title={active ? 'Полный экран' : undefined}
    style={{
      transform: `translate3d(${distance * 72 - 50}%, -50%, ${-62 * amount}px) rotateY(${Math.max(-16, Math.min(16, -10 * distance))}deg) scale(${1 - Math.min(.3, amount * .13)})`,
      opacity: Math.max(0, 1 - amount * .62),
      zIndex: Math.round(30 - amount * 10),
    }} onClick={choose}>
    {source ? <img src={source} draggable={false} alt="" /> : failed && active ? <span>Не удалось открыть фото.</span> : null}
  </button>;
}

const wrapFrame = (frame: number, count: number) => ((frame % count) + count) % count;
const blurActiveElement = () => {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
};

export function BoardLightbox({ photos, index, setIndex, close, crop, setA, inSetA, setName, discuss, shortcuts, favorite, toggleFavorite }: {
  photos: BoardPreviewPhoto[]; index: number; setIndex: (value: number) => void; close: () => void;
  crop?: () => void; setA?: () => void; inSetA?: boolean; setName?: string; discuss?: () => void;
  shortcuts: BoardKeys;
  favorite?: boolean; toggleFavorite?: () => void;
}) {
  const photo = photos[index];
  const [toolsOpen, setToolsOpen] = useState(false);
  const [pure, setPure] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = host.current;
    blurActiveElement();
    return () => { if (element?.contains(document.activeElement)) blurActiveElement(); };
  }, []);
  const { position, animation, animate, place } = useCoverFlowMotion(index);
  const wheel = useRef({ delta: 0, time: 0 });
  const { source, failed } = usePreviewSource(toolsOpen || pure ? photo : undefined);
  const [detail, setDetail] = useState<{ source: string; size: string }>();
  const [palette, setPalette] = useState<{ source: string; colors: string[] }>();
  useEffect(() => {
    if (!source || !toolsOpen || pure) return;
    let active = true;
    void boardPalette({ source }).then(colors => {
      if (!active) return;
      const base = colors[0] ?? '#9b9083';
      const channels = [1, 3, 5].map(i => parseInt(base.slice(i, i + 2), 16));
      const additions = [-.24, .28, .50].map(weight => '#' + channels.map(channel =>
        Math.round(weight < 0 ? channel * (1 + weight) : channel * (1 - weight) + weight * 255).toString(16).padStart(2, '0')).join(''));
      setPalette({ source, colors: [...colors, ...additions].slice(0, 4) });
    }).catch(() => {});
    return () => { active = false; };
  }, [source, toolsOpen, pure]);
  function goTo(frame: number) {
    const motion = animation.current;
    const next = wrapFrame(frame, photos.length);
    if (next === wrapFrame(motion.target, photos.length)) return;
    tactileTick();
    if (toolsOpen || pure) {
      place(frame);
      motion.target = frame;
    } else animate(frame);
    setIndex(next);
  }
  function step(delta: number) {
    if (photos.length < 2) return;
    goTo(animation.current.target + delta);
  }
  function toggleTools() {
    place(animation.current.target);
    setToolsOpen(open => !open);
  }
  function togglePure() {
    blurActiveElement();
    place(animation.current.target);
    setToolsOpen(false);
    setPure(value => !value);
  }
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
      const inspect = plain && (e.code === shortcuts.inspect || (shortcuts.inspect === 'Digit1' && e.code === 'Numpad1'));
      if ((plain && e.code === 'Space') || (pure && e.key === 'Escape')) {
        e.preventDefault(); e.stopImmediatePropagation();
        if (!e.repeat) togglePure();
        return;
      }
      if (inspect || ['Escape', 'ArrowLeft', 'ArrowRight'].includes(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); }
      if (inspect || e.key === 'Escape') { blurActiveElement(); close(); }
      if (e.key === 'ArrowLeft') step(-1);
      if (e.key === 'ArrowRight') step(1);
      if (plain && e.code === shortcuts.favorite && toggleFavorite) {
        e.preventDefault(); e.stopImmediatePropagation();
        if (!e.repeat) toggleFavorite();
      }
      if (!pure && plain && e.code === shortcuts.tools) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) toggleTools();
      }
      if (!pure && e.code === shortcuts.crop && crop && plain) { e.preventDefault(); e.stopImmediatePropagation(); crop(); }
    };
    window.addEventListener('keydown', keys, true);
    return () => window.removeEventListener('keydown', keys, true);
  });
  const center = Math.round(position);
  const frames = photos.length === 1 ? [center] : [center - 1, center, center + 1];
  const photoActions = <div className="ed-photo-actions">
    {toggleFavorite && <FavoritePhotoButton favorite={favorite} toggle={toggleFavorite} />}
    <button type="button" className="ed-link ed-fullscreen-link" onClick={togglePure} aria-keyshortcuts="Space">
      <Maximize2 size={13} /> Полный экран <kbd>· Space</kbd>
    </button>
    {discuss && <button className="ed-link" onClick={discuss}>Обсудить в чате <ArrowRight size={14} /></button>}
  </div>;
  return <div ref={host} className="ed-inspect ed-paper" data-tools={toolsOpen} data-pure={pure} role="dialog" aria-modal="true" aria-label="Просмотр фото" onWheel={event => {
    if (pure || event.ctrlKey || event.metaKey || photos.length < 2) return;
    const spec = event.target instanceof Element ? event.target.closest('.ed-spec') : null;
    if (spec && spec.scrollHeight > spec.clientHeight + 1) return;
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (!delta) return;
    const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
    const now = performance.now();
    const previous = wheel.current;
    const accumulated = (now - previous.time > 180 || previous.delta * delta < 0 ? 0 : previous.delta) + delta * scale;
    wheel.current = { delta: Math.abs(accumulated) >= 42 ? 0 : accumulated, time: now };
    if (Math.abs(accumulated) >= 42) step(Math.sign(accumulated));
  }}>
    {pure ? <PurePhotoViewer key={index} source={source} name={photo.name} failed={failed}
      canStep={photos.length > 1} step={step} close={togglePure} /> : <>
    <header><button className="ed-link" onClick={() => { blurActiveElement(); close(); }}><ArrowLeft size={15} /> Назад к доске <kbd>ESC</kbd></button>
      <div className="ed-inspect-controls">
        <span>{String(index + 1).padStart(2, '0')} / {String(photos.length).padStart(2, '0')}</span>
        <button type="button" className="ed-link ed-inspect-tools" aria-expanded={toolsOpen} aria-controls={toolsOpen ? 'ed-photo-spec' : undefined}
          aria-keyshortcuts={keyLabel(shortcuts.tools)} onClick={toggleTools}>Инструменты <kbd>{keyLabel(shortcuts.tools)}</kbd></button>
      </div>
    </header>
    {toolsOpen ? <div className="ed-inspect-layout">
      <figure key={index}>{failed ? <p role="alert">Не удалось открыть фото.</p>
        : source && <img src={source} alt={photo.name} onLoad={event => {
          const { naturalWidth, naturalHeight } = event.currentTarget;
          setDetail({ source, size: `${naturalWidth} × ${naturalHeight} px` });
        }} />}
      </figure>
      <aside className="ed-spec" id="ed-photo-spec">
        <h2>{photo.name}</h2>
        <dl><dt>Источник</dt><dd>{photo.origin || (photo.load ? 'Локальная папка' : 'Мудборд')}</dd>
          <dt>Размер</dt><dd>{detail?.source === source ? detail?.size : '—'}</dd></dl>
        {!!palette?.colors.length && palette.source === source && <div className="ed-spec-palette" aria-label="Палитра кадра">
          {palette.colors.map((color, i) => <figure key={i}><i style={{ backgroundColor: color }} /><figcaption>{color.toUpperCase()}</figcaption></figure>)}
        </div>}
        <div className="ed-spec-actions">
          {crop && <button className="ed-link" onClick={crop}>Обрезать кадр <kbd>{keyLabel(shortcuts.crop)}</kbd></button>}
          {setName && (setA || inSetA) && <button className="ed-link" disabled={inSetA} onClick={setA}>
            {inSetA ? 'Добавлено' : 'В подборку'} · {setName} {inSetA && <Check size={15} />}
          </button>}
          {photoActions}
        </div>
      </aside>
    </div> : <div className="ed-inspect-magazine">
      <div className="ed-inspect-flow" aria-label="Карусель фотографий">
        {frames.map(frame => <InspectCover key={frame} photo={photos[wrapFrame(frame, photos.length)]}
          distance={frame - position} active={frame === center} choose={() => {
            goTo(frame);
            if (frame === center) togglePure();
          }} />)}
      </div>
      <div className="ed-inspect-caption">
        <p title={photo.name} aria-live="polite">{photo.name}</p>
        {photoActions}
      </div>
    </div>}
    <footer><button className="ed-link" disabled={photos.length < 2} onClick={() => step(-1)} aria-label="Предыдущее фото"><ArrowLeft size={15} /> Пред</button>
      <input type="range" min={0} max={photos.length - 1} value={index} aria-label="Кадр в подборке"
        onChange={event => {
          const target = animation.current.target;
          const delta = Number(event.currentTarget.value) - wrapFrame(target, photos.length);
          goTo(target + delta);
        }} />
      <button className="ed-link" disabled={photos.length < 2} onClick={() => step(1)} aria-label="Следующее фото">След <ArrowRight size={15} /></button></footer>
    </>}
  </div>;
}
