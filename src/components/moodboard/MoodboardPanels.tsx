import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { ArrowLeft, ArrowRight, Check, Maximize2, Trash2, X } from 'lucide-react';
import { useImageUrl } from './useImageUrl';
import { extractPhotoColors } from '../../services/colorMatcher';
import { desktopThumbnail } from '../../services/desktopThumbnail';
import { boardPalette } from '../../services/moodboard';
import type { BoardItem, CropRect, DesktopImage } from '../../types/moodboard';
import { tactileTick } from './tactileAudio';
import { keyLabel, type BoardKeys, type VisualPreferences } from './moodboardPreferences';
import { useCoverFlowMotion } from './useCoverFlowMotion';
import { FavoritePhotoButton } from './MoodboardFilters';
import { PurePhotoViewer } from './PurePhotoViewer';
import { useDesktopThumbnail } from './useDesktopThumbnail';
import { airDissolveDuration, continueAirDissolve, createAirDissolve, smoothstep } from './airDissolve';

export type BoardPreviewPhoto = { name: string; source?: string; load?: () => Promise<File>; prepare?: () => Promise<string>; itemId: string; origin?: string; desktopImage?: DesktopImage };

export function TrashConfirmation({ names, confirm, cancel }: {
  names: string[];
  confirm: () => void;
  cancel: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="ed-project-manage" aria-labelledby="ed-trash-title"
    onCancel={event => { event.preventDefault(); cancel(); }}
    onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
    <header><h2 id="ed-trash-title">Переместить в корзину?</h2></header>
    <form onSubmit={event => { event.preventDefault(); confirm(); }}>
      <p>{names.length === 1 ? '«' + names[0] + '»' : 'Количество выбранных файлов: ' + names.length}</p>
      <footer>
        <button type="button" autoFocus onClick={cancel}>Отмена</button>
        <button type="submit" className="ed-trash-action">В корзину</button>
      </footer>
    </form>
  </dialog>;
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

function useDecodedCover(source: string | undefined) {
  const [decoded, setDecoded] = useState<{ source: string; image: HTMLImageElement }>();
  useEffect(() => {
    setDecoded(undefined);
    if (!source) return;
    let active = true;
    const image = new Image();
    image.src = source;
    void image.decode().then(() => {
      if (active) setDecoded({ source, image });
    }).catch(() => {});
    return () => { active = false; };
  }, [source]);
  return decoded?.source === source ? decoded?.source : undefined;
}

function InspectCover({ photo, distance, active, settled, fadeDistance, choose }: {
  photo: BoardPreviewPhoto; distance: number; active: boolean; settled: boolean; fadeDistance: number; choose: () => void;
}) {
  const desktopImage = photo.prepare ? undefined : photo.desktopImage;
  const thumbnail = useDesktopThumbnail(desktopImage, 'cover');
  const { source: original, failed } = usePreviewSource(!desktopImage || settled ? photo : undefined);
  const base = useDecodedCover(desktopImage ? thumbnail : original);
  const full = useDecodedCover(desktopImage && settled ? original : undefined);
  const amount = Math.abs(distance);
  const opacity = Math.max(0, 1 - amount / fadeDistance);
  return <button type="button" className="ed-inspect-cover" data-active={active}
    aria-label={photo.name} aria-current={active ? 'true' : undefined} title={active ? 'Полный экран' : undefined}
    style={{
      transform: `translate3d(${distance * 72 - 50}%, -50%, ${-62 * amount}px) rotateY(${Math.max(-16, Math.min(16, -10 * distance))}deg) scale(${1 - Math.min(.3, amount * .13)})`,
      opacity,
      pointerEvents: opacity ? undefined : 'none',
      zIndex: Math.round(30 - amount * 10),
    }} tabIndex={opacity ? undefined : -1} aria-hidden={!opacity} onClick={choose}>
    {base && <img key={base} src={base} draggable={false} alt="" />}
    {full && <img className="ed-inspect-cover-full" src={full} draggable={false} alt="" />}
    {!base && !full && failed && active && <span>Не удалось открыть фото.</span>}
  </button>;
}

const wrapFrame = (frame: number, count: number) => ((frame % count) + count) % count;
const blurActiveElement = () => {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
};

function CoverFlowClose({ close, animated, limitDensity }: { close: () => void; animated: boolean; limitDensity: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const draw = useRef<ReturnType<typeof createAirDissolve>>();
  const motion = useRef({
    value: 0, target: 0, frame: 0, last: 0, press: undefined as number | undefined,
    source: 0, pointer: undefined as number | undefined, cancelled: false,
  });
  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  useLayoutEffect(() => {
    if (canvas.current) draw.current = createAirDissolve(canvas.current, limitDensity);
    draw.current?.(0, 0);
    const state = motion.current;
    return () => {
      cancelAnimationFrame(state.frame);
      state.frame = 0;
      state.last = state.value = state.target = 0;
      state.press = state.pointer = undefined;
      state.cancelled = false;
      draw.current = undefined;
    };
  }, [animated, limitDensity]);

  function tick(now: number) {
    const state = motion.current;
    state.frame = 0;
    const dt = state.last ? Math.min(50, now - state.last) : 16;
    state.last = now;
    if (state.press !== undefined) {
      const progress = (now - state.press) / airDissolveDuration;
      draw.current?.(state.source, progress);
      if (progress < 1) wake();
    } else {
      const speed = state.target > state.value ? 380 : 290;
      const delta = state.target - state.value;
      state.value += Math.sign(delta) * Math.min(Math.abs(delta), dt / speed);
      draw.current?.(smoothstep(0, 1, state.value), 0);
      if (state.value !== state.target) wake();
    }
    if (!state.frame) state.last = 0;
  }

  function wake() {
    if (!motion.current.frame) motion.current.frame = requestAnimationFrame(tick);
  }

  function hover(active: boolean) {
    const state = motion.current;
    state.target = active ? 1 : 0;
    if (!reducedMotion() && state.press === undefined && state.value !== state.target) wake();
  }

  function beginPress(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    const state = motion.current;
    state.pointer = event.pointerId;
    state.cancelled = false;
    if (reducedMotion()) return;
    state.source = smoothstep(0, 1, state.value);
    state.press = performance.now();
    wake();
  }

  function cancelPress() {
    const state = motion.current;
    if (state.pointer === undefined) return;
    state.cancelled = true;
    state.pointer = undefined;
    state.press = undefined;
    if (!reducedMotion()) wake();
  }

  function leave() {
    hover(false);
    cancelPress();
  }

  return <div className="ed-inspect-close-zone">
    <button type="button" className="ed-inspect-close" title="Вернуться к доске (Esc)"
      aria-label="Вернуться к доске (Esc)" aria-keyshortcuts="Escape"
      onPointerEnter={animated ? event => { if (event.pointerType !== 'touch') hover(true); } : undefined}
      onPointerLeave={animated ? leave : undefined} onPointerCancel={animated ? leave : undefined}
      onFocus={animated ? event => { if (event.currentTarget.matches(':focus-visible')) hover(true); } : undefined}
      onBlur={animated ? leave : undefined} onPointerDown={animated ? beginPress : undefined} onPointerUp={animated ? event => {
        if (motion.current.pointer !== event.pointerId) return;
        if (!event.currentTarget.contains(document.elementFromPoint(event.clientX, event.clientY))) leave();
        else motion.current.pointer = undefined;
      } : undefined} onClick={event => {
        const state = motion.current;
        if (event.detail && state.cancelled) return;
        if (animated && canvas.current && !reducedMotion()) {
          const source = state.press === undefined ? smoothstep(0, 1, state.value) : state.source;
          continueAirDissolve(canvas.current.getBoundingClientRect(), source, state.press ?? performance.now(), limitDensity);
        }
        close();
      }}>
      <canvas ref={canvas} aria-hidden="true" />
    </button>
  </div>;
}

export function BoardLightbox({ photos, index, setIndex, close, onPointerExit, crop, setA, inSetA, setName, discuss, shortcuts, visual, favorite, toggleFavorite, trashPhoto, removePhotoLabel }: {
  photos: BoardPreviewPhoto[]; index: number; setIndex: (value: number) => void; close: () => void;
  onPointerExit: () => void;
  trashPhoto?: () => void;
  removePhotoLabel: string;
  crop?: () => void; setA?: () => void; inSetA?: boolean; setName?: string; discuss?: () => void;
  shortcuts: BoardKeys;
  visual: VisualPreferences;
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
  const previousCount = useRef(photos.length);
  useLayoutEffect(() => {
    if (previousCount.current === photos.length) return;
    previousCount.current = photos.length;
    const direction = index === photos.length - 1 && animation.current.target !== index ? -1 : 1;
    if (!pure && !toolsOpen && photos.length > 1) {
      place(index - direction * .38);
      animate(index);
    } else {
      place(index);
      animation.current.target = index;
    }
  }, [animation, animate, index, photos.length, place, pure, toolsOpen]);
  const wheel = useRef({ delta: 0, time: 0 });
  const stagePress = useRef<{ id: number; x: number; y: number; time: number; backdrop: boolean; moved: boolean; drift: number }>();

  function returnToBoard() {
    blurActiveElement();
    close();
  }

  function startStagePress(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    stagePress.current = {
      id: event.pointerId, x: event.clientX, y: event.clientY, time: performance.now(),
      backdrop: event.target === event.currentTarget, moved: false, drift: 0,
    };
  }

  function trackStagePress(event: PointerEvent<HTMLDivElement>) {
    const press = stagePress.current;
    if (press?.id !== event.pointerId) return;
    press.drift = Math.max(press.drift, Math.abs(event.clientX - press.x));
    press.moved ||= press.drift > 10 || Math.abs(event.clientY - press.y) > 10;
  }

  function finishStagePress(event: PointerEvent<HTMLDivElement>) {
    const press = stagePress.current;
    if (event.pointerType !== 'touch' || press?.id !== event.pointerId) return;
    trackStagePress(event);
    if (press.drift > 35 || event.clientY - press.y <= 65 || performance.now() - press.time > 450) return;
    stagePress.current = undefined;
    event.preventDefault();
    event.stopPropagation();
    onPointerExit();
    returnToBoard();
  }

  const { source, failed } = usePreviewSource(toolsOpen || pure ? photo : undefined);
  const [detail, setDetail] = useState<{ source: string; size: string }>();
  const desktopImage = photo.prepare ? undefined : photo.desktopImage;
  const [palette, setPalette] = useState<{ source: string; colors: string[] }>();
  useEffect(() => {
    if (!source || !toolsOpen || pure) return;
    const request = new AbortController();
    async function readFolderPalette(image: DesktopImage, original: string) {
      const sample = await desktopThumbnail(image, request.signal, 'cover').catch(() => original);
      request.signal.throwIfAborted();
      return (await extractPhotoColors(sample)).map(color => color.hex);
    }
    const colorsPromise = desktopImage ? readFolderPalette(desktopImage, source) : boardPalette({ source });
    void colorsPromise.then(colors => {
      if (request.signal.aborted) return;
      const base = colors[0] ?? '#9b9083';
      const channels = [1, 3, 5].map(i => parseInt(base.slice(i, i + 2), 16));
      const additions = [-.24, .28, .50].map(weight => '#' + channels.map(channel =>
        Math.round(weight < 0 ? channel * (1 + weight) : channel * (1 - weight) + weight * 255).toString(16).padStart(2, '0')).join(''));
      setPalette({ source, colors: [...colors, ...additions].slice(0, 4) });
    }).catch(() => {});
    return () => request.abort();
  }, [source, toolsOpen, pure, desktopImage]);
  function goTo(frame: number) {
    const motion = animation.current;
    const next = wrapFrame(frame, photos.length);
    if (next === wrapFrame(motion.target, photos.length)) return;
    // With two photos, keep one card per photo without wrapping a visible card to the other side.
    const target = photos.length === 2 ? next : frame;
    tactileTick();
    if (toolsOpen || pure) {
      place(target);
      motion.target = target;
    } else animate(target);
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
      if (e.defaultPrevented || document.querySelector('dialog[open]')) return;
      if (e.code === 'Space' && e.target instanceof Element && e.target.closest('.ed-inspect-close')) return;
      const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
      const inspect = plain && (e.code === shortcuts.inspect || (shortcuts.inspect === 'Digit1' && e.code === 'Numpad1'));
      if (trashPhoto && plain && e.key === 'Delete') {
        e.preventDefault(); e.stopImmediatePropagation();
        if (!e.repeat) trashPhoto();
        return;
      }
      if ((plain && e.code === 'Space') || (pure && e.key === 'Escape')) {
        e.preventDefault(); e.stopImmediatePropagation();
        if (!e.repeat) togglePure();
        return;
      }
      if (inspect || ['Escape', 'ArrowLeft', 'ArrowRight'].includes(e.key)) { e.preventDefault(); e.stopImmediatePropagation(); }
      if (inspect || e.key === 'Escape') returnToBoard();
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
  const coverCount = Math.min(11, photos.length);
  const firstFrame = coverCount === 2 ? 0 : Math.round(position - (coverCount - 1) / 2);
  const fadeDistance = coverCount === 3 ? 1.5 : 1 / .62;
  const frames = Array.from({ length: coverCount }, (_, offset) => {
    const frame = firstFrame + offset;
    return { frame, photoIndex: wrapFrame(frame, photos.length) };
  }).sort((a, b) => a.photoIndex - b.photoIndex);
  const photoActions = <div className="ed-photo-actions">
    <button type="button" disabled={!trashPhoto} className="ed-link ed-viewer-trash ed-trash-action" aria-label={removePhotoLabel} title={removePhotoLabel}
      aria-keyshortcuts="Delete" onClick={trashPhoto}><Trash2 size={16} /></button>
    {toggleFavorite && <FavoritePhotoButton favorite={favorite} toggle={toggleFavorite} />}
    <button type="button" className="ed-link ed-fullscreen-link" onClick={togglePure} aria-keyshortcuts="Space">
      <Maximize2 size={13} /> Полный экран <kbd>· Space</kbd>
    </button>
  </div>;
  const transport = <footer className="ed-inspect-transport">
    <button className="ed-link" disabled={photos.length < 2} onClick={() => step(-1)} aria-label="Предыдущее фото"><ArrowLeft size={15} /> Пред</button>
    <input type="range" min={0} max={photos.length - 1} value={index} aria-label="Кадр в подборке"
      onChange={event => {
        const target = animation.current.target;
        const delta = Number(event.currentTarget.value) - wrapFrame(target, photos.length);
        goTo(target + delta);
      }} />
    <button className="ed-link" disabled={photos.length < 2} onClick={() => step(1)} aria-label="Следующее фото">След <ArrowRight size={15} /></button>
  </footer>;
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
    {pure ? <PurePhotoViewer key={photos.length} source={source} name={photo.name} failed={failed}
      canStep={photos.length > 1} step={step} trashPhoto={trashPhoto} favorite={favorite} toggleFavorite={toggleFavorite} removePhotoLabel={removePhotoLabel} close={() => {
        onPointerExit();
        togglePure();
      }} /> : <>
    <header><button className="ed-link" onClick={returnToBoard}><ArrowLeft size={15} /> Назад к доске <kbd>ESC</kbd></button>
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
        {discuss && <button className="ed-link" onClick={discuss}>Обсудить в чате <ArrowRight size={14} /></button>}
          {photoActions}
        </div>
      </aside>
    </div> : <div className="ed-inspect-magazine">
      <div className="ed-inspect-flow" aria-label="Карусель фотографий"
        onPointerDown={startStagePress} onPointerMove={trackStagePress} onPointerUp={finishStagePress}
        onPointerCancel={() => { stagePress.current = undefined; }}
        onClick={event => {
          const press = stagePress.current;
          stagePress.current = undefined;
          if (event.target !== event.currentTarget || !press?.backdrop || press.moved) return;
          const cards = event.currentTarget.querySelectorAll('.ed-inspect-cover:not([aria-hidden=true])');
          const inCardBand = Array.from(cards).some(card => {
            const { top, bottom } = card.getBoundingClientRect();
            return event.clientY >= top && event.clientY <= bottom;
          });
          if (!inCardBand) returnToBoard();
        }}>
        {frames.map(({ frame, photoIndex }) => <InspectCover key={photos[photoIndex].itemId} photo={photos[photoIndex]}
          distance={frame - position} active={frame === center} fadeDistance={fadeDistance}
          settled={frame === position && photoIndex === index} choose={() => {
            goTo(frame);
            if (frame === center) togglePure();
          }} />)}
      </div>
      <div className="ed-inspect-bottom">
        <div className="ed-inspect-stack">
          <div className="ed-inspect-caption">
            <p title={photo.name} aria-live="polite">{photo.name}</p>
            {photoActions}
          </div>
          {transport}
        </div>
        <CoverFlowClose close={returnToBoard} animated={visual.airDissolve} limitDensity={visual.rendering !== 'maximum'} />
      </div>
    </div>}
    {toolsOpen && transport}

    </>}
  </div>;
}
