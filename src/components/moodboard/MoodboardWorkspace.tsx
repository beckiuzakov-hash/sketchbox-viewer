import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent, ReactNode } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, ChevronRight, Frame, ImagePlus, Link2, Palette, Plus, StickyNote, Users, X, LayoutGrid, Trash2 } from 'lucide-react';
import { setProjectCover, useViewerStore } from '../../store/useViewerStore';
import { boardPalette, boardPhoto, EMPTY_MOODBOARD, newMoodboardPage, safeBoardLink, uploadBoardPhoto } from '../../services/moodboard';
import type { BoardItem, MoodboardDocument, MoodboardPage } from '../../types/moodboard';
import type { ClipTarget } from '../../services/clipping';
import type { FolderSession } from '../../services/folderSession';
import { BoardLightbox, CropPhoto, TrashConfirmation, type BoardPreviewPhoto } from './MoodboardPanels';
import { MoodboardSettings, DEFAULT_BOARD_BACKGROUND, isDarkBoard } from './BoardBackgroundControl';
import { keyLabel, useMoodboardPreferences } from './moodboardPreferences';
import { FavoritePhotoButton, MoodboardDateWheel, MoodboardFilterMenu, photoAuthor, photoDay, type PhotoFilters } from './MoodboardFilters';
import { usePhotoColorIndex } from './usePhotoColorIndex';
import { VirtualMasonry, type MasonryHandle } from './VirtualMasonry';
import { useDesktopThumbnail } from './useDesktopThumbnail';
import { COLOR_MATCH_THRESHOLD, extractPhotoColors, hexToLab, photoColorScore, representativeColors } from '../../services/colorMatcher';
import { avatarColor, boardThreads, MoodAvatar, useMoodboardRoster, useSeenMessages } from './MoodboardActivity';
import { ActiveProjectTitle, EditorialIndex, ProjectsMenu, type CoverEntry } from './EditorialIndex';
import { editorialTextures } from './stippleNoise';
import { useTactileAudio } from './tactileAudio';
import { packBoardPhotos, photoCaption, photoTitle, readPhotoAspect, unplacedPhotos } from './photoLayout';
import './moodboard.css';
import './editorialMoodboard.css';

type Point = { x: number; y: number };
type Gesture = { id: number; start: Point; mode: 'pan' | 'move' | 'resize'; ids: string[] };
type Preview = { photos: BoardPreviewPhoto[]; index: number };
type BoardSnapshot = { doc: MoodboardDocument; path: string[] };
const uid = () => crypto.randomUUID();
const defaultColumns = () => window.innerWidth <= 780 ? 2 : window.innerWidth <= 1100 ? 3 : 4;
const textTarget = (target: EventTarget | null) => target instanceof HTMLElement &&
  !!target.closest('input:not([type=checkbox],[type=range],[type=radio],[type=color]),textarea,select,[contenteditable]');

function photoPreview(collection: BoardItem[], index: number): Preview {
  return { index, photos: collection.map((item, i) => ({
    name: photoTitle(item, i), itemId: item.id, origin: item.sourceName, desktopImage: item.desktopImage,
    source: item.crop ? undefined : item.source,
    prepare: item.crop ? async () => (await boardPhoto(item.source!, item.crop)).source : undefined,
  })) };
}

export function MoodboardWorkspace({ folder, recentFolders, openFolder, closeFolder, appSettings, onClipTargetChange, trashFolderPhotos }: {
  folder?: FolderSession;
  recentFolders: CoverEntry[];
  openFolder: () => void;
  closeFolder: () => void;
  appSettings: ReactNode;
  trashFolderPhotos: (sessionId: string, paths: string[]) => Promise<string[]>;
  onClipTargetChange: (target: ClipTarget | undefined) => void;
}) {
  const projects = useViewerStore(s => s.projects);
  const project = useViewerStore(s => s.projects.find(item => item.id === s.activeId));
  const projectData = useViewerStore(s => s.moodboard) ?? EMPTY_MOODBOARD;
  const [folderFavorites, setFolderFavorites] = useState<Set<string>>(() => new Set());
  const [savingFolder, setSavingFolder] = useState(false);
  const data = useMemo(() => {
    if (!folder) return projectData;
    const { sets, boards } = folder.document;
    return { sets, boards: Object.fromEntries(sets.map(id => [id, {
      ...boards[id], items: boards[id].items.map(item => folderFavorites.has(item.id) ? { ...item, favorite: true } : item),
    }])) };
  }, [folder, folderFavorites, projectData]);
  const readOnly = !!folder || !project;
  const profile = useViewerStore(s => s.profile);
  const [indexOpen, setIndexOpen] = useState(() => !folder && (!project || new URLSearchParams(location.search).get('mood') !== 'board'));
  const [browseArchive, setBrowseArchive] = useState(false);
  const [masonry, setMasonry] = useState(() => !!folder || new URLSearchParams(location.search).get('layout') !== 'free');
  const [columns, setColumns] = useState<2 | 3 | 4>();
  const [responsiveColumns, setResponsiveColumns] = useState(defaultColumns);
  useEffect(() => {
    const resize = () => setResponsiveColumns(defaultColumns());
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  const coverOpening = useRef(false);
  const textures = useMemo(() => editorialTextures() as CSSProperties & ReturnType<typeof editorialTextures>, []);
  const audio = useTactileAudio();
  const [preferences, savePreferences] = useMoodboardPreferences();
  const { keys, swapSelection } = preferences;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const gridColumns = columns ?? responsiveColumns;
  function changeLayout(next: boolean) {
    if (!folder) {
      const url = new URL(location.href);
      if (next) url.searchParams.delete('layout'); else url.searchParams.set('layout', 'free');
      history.replaceState(history.state, '', url);
    }
    setMasonry(next);
    if (next) setTargetSet('');
  }
  const [requestedPath, setPath] = useState(() => {
    if (folder) return [data.sets[0]];
    const target = new URLSearchParams(location.search).get('board');
    return data.sets.flatMap(root => boardThreads(data, root)).find(thread => thread.id === target)?.path ?? [data.sets[0]];
  });
  const path = requestedPath.every(id => Object.prototype.hasOwnProperty.call(data.boards, id)) ? requestedPath : [data.sets[0]];
  const pathRef = useRef(path);
  const rangeAnchor = useRef<string>();
  const gripDragged = useRef(false);
  const marqueeStart = useRef<Point>();
  const [marquee, setMarquee] = useState<{ left: number; top: number; width: number; height: number }>();
  const [groupName, setGroupName] = useState<string>();
  pathRef.current = path;
  const historyRef = useRef<{ current?: MoodboardDocument; past: BoardSnapshot[]; future: BoardSnapshot[] }>({ past: [], future: [] });
  const repairedBoards = useRef(new Set<string>());
  const page = data.boards[path[path.length - 1]];
  const background = page.background ?? DEFAULT_BOARD_BACKGROUND;
  const settingsDrawer = <MoodboardSettings home={indexOpen} background={background} readOnly={false} audio={audio}
    preferences={preferences} save={savePreferences} appSettings={appSettings} grainTile={textures['--charcoal-grain']} open={settingsOpen}
    onOpenChange={setSettingsOpen} change={next => editPage(board => ({ ...board, background: next }))} />;
  const boardId = page.id;
  const clipTargetId = folder ? boardId : project && 'project:' + project.id;
  const clipTargetName = folder ? (boardId === folder.document.sets[0] ? folder.name : page.name) : page.name;
  useLayoutEffect(() => {
    onClipTargetChange(!indexOpen && clipTargetId ? { id: clipTargetId, name: clipTargetName, boardId } : undefined);
    return () => onClipTargetChange(undefined);
  }, [boardId, clipTargetId, clipTargetName, indexOpen, onClipTargetChange]);

  const [selected, setSelected] = useState<string[]>([]);
  const [chat, setChat] = useState(() => !!folder || !window.matchMedia('(max-width: 780px)').matches);
  const [chatView, setChatView] = useState<'chat' | 'people'>('chat');
  const [chatFilter, setChatFilter] = useState<string>();
  const [filters, setFilters] = useState<PhotoFilters>({});
  const [colorPanelOpen, setColorPanelOpen] = useState(false);
  const [dateWheel, setDateWheel] = useState(false);
  const [draft, setDraft] = useState('');
  const [draftPhotoId, setDraftPhotoId] = useState<string>();
  const chatComposer = useRef<HTMLTextAreaElement>(null);
  const [caption, setCaption] = useState('');
  const [error, setError] = useState('');
  const [cropId, setCropId] = useState<string>();
  const [preview, setPreview] = useState<Preview | undefined>(() => {
    if (!folder?.initialPhotoId) return undefined;
    const index = page.items.findIndex(item => item.id === folder.initialPhotoId);
    return index < 0 ? undefined : photoPreview(page.items, index);
  });
  const [trashRequest, setTrashRequest] = useState<BoardItem[]>();
  const [trashMenu, setTrashMenu] = useState<{ item: BoardItem; x: number; y: number }>();
  const trashMenuRef = useRef<HTMLDivElement>(null);
  const trashPending = useRef(false);
  const [trashBusy, setTrashBusy] = useState(false);
  const [trashToast, setTrashToast] = useState('');
  const trashToastTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(trashToastTimer.current), []);
  useEffect(() => {
    if (!trashMenu) return;
    const outside = (event: globalThis.PointerEvent) => {
      if (!(event.target instanceof Node) || !trashMenuRef.current?.contains(event.target)) setTrashMenu(undefined);
    };
    const dismiss = () => setTrashMenu(undefined);
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); dismiss(); }
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('blur', dismiss);
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('blur', dismiss);
      window.removeEventListener('keydown', escape, true);
    };
  }, [trashMenu]);
  const [targetSet, setTargetSet] = useState('');
  const [offset, setOffset] = useState<Point>({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [drag, setDrag] = useState<Point>();
  const surface = useRef<HTMLDivElement>(null);
  const masonryGrid = useRef<MasonryHandle>(null);
  const suppressPhotoClicksUntil = useRef(0);
  const toolbarRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    const body = toolbar?.closest<HTMLElement>('.mood-body');
    if (!toolbar || !body) return;
    const sync = () => body.style.setProperty('--ed-toolbar-height', toolbar.offsetHeight + 'px');
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(toolbar);
    return () => observer.disconnect();
  }, [indexOpen]);
  const upload = useRef<HTMLInputElement>(null);
  const chatUpload = useRef<HTMLInputElement>(null);
  const gesture = useRef<Gesture>();
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const photos = useMemo(() => page.items.filter(item => item.kind === 'photo'), [page.items]);
  const indexedPhotos = useMemo(() => [...photos, ...page.items.flatMap(item =>
    item.childId ? (data.boards[item.childId]?.items ?? []).filter(child => child.kind === 'photo') : [],
  )], [photos, page.items, data.boards]);
  const { palettes, progress } = usePhotoColorIndex(indexedPhotos, !indexOpen && (colorPanelOpen || !!filters.color));
  const scores = useMemo(() => {
    if (!filters.color) return new Map<string, number>();
    const target = hexToLab(filters.color);
    return new Map(indexedPhotos.map(photo => [photo.id, photoColorScore(target, palettes.get(photo.id) ?? [])]));
  }, [filters.color, indexedPhotos, palettes]);
  const boardSwatches = useMemo(() => [...new Set([
    ...representativeColors(photos.flatMap(photo => palettes.get(photo.id) ?? [])),
    ...page.items.flatMap(item => item.kind === 'color' && item.source ? [item.source] : []),
  ])], [palettes, photos, page.items]);
  const messageDates = useMemo(() => new Map(page.messages.filter(message => message.photoId)
    .map(message => [message.photoId, message.time])), [page.messages]);
  const dayFor = useCallback((photo: BoardItem) => {
    const time = photo.addedAt ?? messageDates.get(photo.id);
    return time === undefined ? undefined : photoDay(time);
  }, [messageDates]);
  const dates = useMemo(() => dateWheel
    ? [...new Set(photos.map(dayFor).filter((day): day is string => !!day))].sort().reverse() : [], [dateWheel, photos, dayFor]);
  const isVisible = useCallback((item: BoardItem) => item.kind !== 'photo' || (
    (!filters.favorite || !!item.favorite) && (!filters.author || photoAuthor(item) === filters.author) &&
    (!filters.date || dayFor(item) === filters.date) &&
    (!filters.color || (scores.get(item.id) ?? Infinity) <= COLOR_MATCH_THRESHOLD)
  ), [dayFor, filters, scores]);
  const visibleItems = useMemo(() => page.items.filter(isVisible), [page.items, isVisible]);
  const visiblePhotos = useMemo(() => {
    const result = visibleItems.filter(item => item.kind === 'photo');
    if (filters.color && masonry) result.sort((a, b) => scores.get(a.id)! - scores.get(b.id)!);
    return result;
  }, [visibleItems, filters.color, masonry, scores]);
  const galleryItems = useMemo(() => filters.color
    ? [...visiblePhotos, ...visibleItems.filter(item => item.kind !== 'photo' && item.kind !== 'color')]
    : visibleItems.filter(item => item.kind !== 'color'), [filters.color, visibleItems, visiblePhotos]);
  const selectedIds = useMemo(() => new Set(selected), [selected]);
  const selection = useMemo(() => visibleItems.filter(item => selectedIds.has(item.id)), [visibleItems, selectedIds]);
  const one = selection.length === 1 ? selection[0] : undefined;
  const draftPhoto = photos.find(photo => photo.id === draftPhotoId);
  const cropItem = photos.find(item => item.id === cropId);
  const { name: author, id: authorId } = profile;
  const color = avatarColor(author);
  const people = useMoodboardRoster({ id: authorId, name: author, color }, data);
  const filterAuthors = new Map(people.map(person => [person.id, person.name]));
  for (const photo of photos) {
    const id = photoAuthor(photo);
    if (id && !filterAuthors.has(id)) filterAuthors.set(id, photo.author ?? id);
  }
  const online = new Set([authorId]);
  const person = people.find(member => member.id === chatFilter);
  const messages = page.messages.filter(message => !person ||
    (message.authorId ? message.authorId === person.id : message.author === person.name));
  const seen = useSeenMessages(project?.id, authorId, boardId, page.messages.reduce((last, message) => Math.max(last, message.time), 0),
    !indexOpen && chat && chatView === 'chat' && !person);
  const canCrop = !readOnly && one?.kind === 'photo' && !one.locked;
  const canPack = !readOnly && !masonry;
  const entries = useMemo(() => {
    const cover = projectData.boards[projectData.sets[0]]?.items.find(item => item.kind === 'photo')?.source;
    return projects.map((entry): CoverEntry => ({
      id: entry.id, title: entry.name, image: entry.thumbnailDataUrl || (entry.id === project?.id ? cover : undefined),
      kind: 'project', settings: entry.coverSettings, createdAt: entry.createdAt, updatedAt: entry.updatedAt, count: entry.assetCount ?? entry.photoCount,
    }));
  }, [projectData, project?.id, projects]);
  const inspectItem = photos.find(item => item.id === preview?.photos[preview.index]?.itemId);
  const inspectSet = data.boards['set-a'] ?? data.boards[data.sets[1]];
  const inSetA = Boolean(inspectItem && (boardId === inspectSet?.id || inspectSet?.items.some(item => item.kind === 'photo' &&
    item.source === inspectItem.source && JSON.stringify(item.crop) === JSON.stringify(inspectItem.crop))));

  function updateBoardUrl(next?: string, projectId?: string) {
    const url = new URL(location.href);
    if (next) {
      url.searchParams.set('mood', 'board');
      url.searchParams.set('board', next);
    } else { url.searchParams.delete('mood'); url.searchParams.delete('board'); }
    if (projectId) url.searchParams.set('projectId', projectId);
    history.replaceState(history.state, '', url);
  }
  async function openCover(entry: CoverEntry) {
    if (coverOpening.current) return;
    if (entry.id === project?.id) {
      if (folder) {
        updateBoardUrl(projectData.sets[0], entry.id);
        closeFolder();
      } else {
        navigate([data.sets[0]]);
        setIndexOpen(false);
      }
      return;
    }
    coverOpening.current = true;
    const previous = location.href;
    try {
      updateBoardUrl('room', entry.id);
      await useViewerStore.getState().openProject(entry.id);
      if (folder) closeFolder();
    } catch {
      history.replaceState(history.state, '', previous);
      useViewerStore.getState().notify('Не удалось открыть проект.');
    } finally { coverOpening.current = false; }
  }

  async function createCoverProject() {
    if (coverOpening.current) return;
    const name = window.prompt('Название проекта')?.trim();
    if (!name) return;
    coverOpening.current = true;
    const previous = location.href;
    try {
      updateBoardUrl('room');
      await useViewerStore.getState().createProject(name);
      const state = useViewerStore.getState();
      updateBoardUrl(state.moodboard?.sets[0], state.activeId ?? undefined);
      if (folder) closeFolder();
    } catch {
      history.replaceState(history.state, '', previous);
      useViewerStore.getState().notify('Не удалось создать проект.');
    } finally { coverOpening.current = false; }
  }

  function mayEdit() {
    const state = useViewerStore.getState();
    return active.current && state.activeId === project?.id && !readOnly;
  }
  function historyFor(doc: MoodboardDocument) {
    const history = historyRef.current;
    // Replacement project snapshots start a new local history.
    if (history.current !== doc) {
      history.current = doc;
      history.past = [];
      history.future = [];
    }
    return history;
  }
  function edit(updater: (doc: MoodboardDocument) => MoodboardDocument) {
    if (!mayEdit()) return;
    const doc = useViewerStore.getState().moodboard ?? EMPTY_MOODBOARD;
    const next = updater(doc);
    if (next === doc) return;
    const history = historyFor(doc);
    history.past.push({ doc, path: pathRef.current });
    if (history.past.length > 100) history.past.shift();
    history.future = [];
    history.current = next;
    useViewerStore.setState({ moodboard: next });
  }
  function restoreHistory(redo: boolean) {
    if (!mayEdit()) return;
    const doc = useViewerStore.getState().moodboard ?? EMPTY_MOODBOARD;
    const history = historyFor(doc);
    const snapshot = (redo ? history.future : history.past).pop();
    if (!snapshot) return;
    (redo ? history.past : history.future).push({ doc, path: pathRef.current });
    history.current = snapshot.doc;
    useViewerStore.setState({ moodboard: snapshot.doc });
    setPreview(undefined); setCropId(undefined); setTargetSet('');
    const next = snapshot.path.every(id => snapshot.doc.boards[id]) ? snapshot.path : [snapshot.doc.sets[0]];
    if (next.join('/') !== pathRef.current.join('/')) navigate(next);
    else select([]);
  }
  function editPage(updater: (page: MoodboardPage) => MoodboardPage) {
    edit(doc => {
      const previous = doc.boards[boardId];
      if (!previous) return doc;
      const next = updater(previous);
      return next === previous ? doc : { ...doc, boards: { ...doc.boards, [boardId]: next } };
    });
  }
  function updateItem(itemId: string, patch: Partial<BoardItem>) {
    editPage(board => ({ ...board, items: board.items.map(item => item.id === itemId ? { ...item, ...patch } : item) }));
  }
  function boardPoint(clientX: number, clientY: number) {
    const rect = surface.current!.querySelector('.ed-board-content')!.getBoundingClientRect();
    return { x: (clientX - rect.left - offset.x) / zoom, y: (clientY - rect.top - offset.y) / zoom };
  }
  function insertionPoint() {
    const rect = surface.current!.querySelector('.ed-board-content')!.getBoundingClientRect();
    return boardPoint(rect.left + rect.width * .30, rect.top + rect.height * .29);
  }
  function select(ids: string[], text = '') { setSelected(ids); setCaption(text); }
  function applyFilters(next: PhotoFilters) {
    setFilters(next);
    rangeAnchor.current = undefined;
    select([]);
  }
  function canvasColumns(count: number) {
    const width = (surface.current?.clientWidth ?? 950) / zoom;
    return Math.max(1, Math.min(4, Math.ceil(Math.sqrt(count)), Math.floor((width - 36) / 232)));
  }
  function layoutOrigin(items: BoardItem[], fallback: Point) {
    const images = items.filter(item => item.kind === 'photo');
    return images.length ? { x: Math.min(...images.map(item => item.x)), y: Math.min(...images.map(item => item.y)) } : fallback;
  }
  function appendPhotos(items: BoardItem[], added: BoardItem[], point: Point) {
    const count = items.filter(item => item.kind === 'photo').length + added.length;
    return packBoardPhotos([...items, ...added], new Set(added.map(item => item.id)), layoutOrigin(items, point), canvasColumns(count));
  }
  useEffect(() => {
    if (indexOpen || masonry || readOnly || repairedBoards.current.has(boardId)) return;
    const candidates = unplacedPhotos(page.items);
    if (!candidates.length) return;
    let active = true;
    void Promise.all(candidates.map(async item => [item.id, await readPhotoAspect(item)] as const)).then(measurements => {
      if (!active) return;
      const ratios = new Map(measurements);
      editPage(board => {
        const pending = unplacedPhotos(board.items).filter(item => ratios.has(item.id));
        if (!pending.length) return board;
        repairedBoards.current.add(boardId);
        const items = board.items.map(item => ratios.has(item.id) ? { ...item, photoAspect: ratios.get(item.id) } : item);
        return { ...board, items: packBoardPhotos(items, new Set(pending.map(item => item.id)),
          layoutOrigin(pending, { x: 32, y: 40 }), canvasColumns(pending.length)) };
      });
    });
    return () => { active = false; };
  }, [boardId, indexOpen, masonry, page.items, readOnly]);
  function navigate(next: string[]) {
    rangeAnchor.current = undefined;
    setPath(next); select([]); setOffset({ x: 0, y: 0 }); setZoom(1); setDraft(''); setDraftPhotoId(undefined); setError(''); setTargetSet('');
    setChatView('chat'); setChatFilter(undefined); applyFilters({}); setDateWheel(false);
    if (surface.current) surface.current.querySelector('.ed-masonry-scroll')?.scrollTo(0, 0);
    setPreview(undefined);
    if (!folder) updateBoardUrl(next[next.length - 1]);
  }
  function createItem(kind: Exclude<BoardItem['kind'], 'photo'>) {
    let source: string | undefined;
    let text = kind === 'note' ? 'Новая заметка' : '';
    if (kind === 'board') {
      text = window.prompt('Название доски', 'Новая доска')?.trim().slice(0, 80) ?? '';
      if (!text) return;
    }
    if (kind === 'link') {
      const value = window.prompt('Адрес ссылки');
      source = value ? safeBoardLink(value) : undefined;
      if (!source) { if (value) setError('Введите корректную ссылку http или https.'); return; }
      text = new URL(source).hostname;
    }
    if (kind === 'color') { source = '#B89878'; text = source; }
    const item: BoardItem = { id: uid(), kind, ...insertionPoint(), width: 216, height: 146, text, source, childId: kind === 'board' ? uid() : undefined, author, authorId, authorColor: color };
    edit(doc => ({ ...doc, boards: { ...doc.boards,
      [boardId]: { ...doc.boards[boardId], items: [...doc.boards[boardId].items, item] },
      ...(item.childId && { [item.childId]: newMoodboardPage(item.childId, item.text) }),
    } }));
    select([item.id], text);
  }
  function addPhotos(sources: { source: Blob | string; name: string }[], point: Point, inChat = false) {
    if (readOnly || !sources.length) return;
    const message = inChat ? draftPhoto ? '' : draft : undefined;
    if (inChat && !draftPhoto) setDraft('');
    const addedAt = Date.now();
    void Promise.all(sources.map(async (file): Promise<BoardItem> => {
      const { source, ratio } = await uploadBoardPhoto(file.source, preferences.optimize);
      const colorPalette = await extractPhotoColors(source).catch(() => undefined);
      return { id: uid(), kind: 'photo', x: point.x, y: point.y, width: 220,
        height: 220 / ratio, source, sourceName: file.name.slice(0, 180), photoAspect: ratio,
        text: '', author, authorId, authorColor: color, addedAt, colorPalette };
    })).then(items => {
      editPage(board => ({ ...board, items: appendPhotos(board.items, items, masonry ? { x: 34, y: 40 } : point), messages: message === undefined ? board.messages : [
        ...board.messages, ...items.map((item, i) => ({ id: uid(), author, authorId, color, text: i === 0 ? message : '', time: Date.now(), photoId: item.id })),
      ] }));
      select(items.map(i => i.id), items[0]?.text);
    }).catch(() => { if (message) setDraft(current => current || message); setError('Не удалось прочитать фото.'); });
  }
  function filesToBoard(files: File[], point: Point, inChat = false) {
    addPhotos(files.filter(f => !f.type || f.type.startsWith('image/')).map(file => ({ source: file, name: file.name.replace(/\.[^.]+$/, '') })), point, inChat);
  }
  function focus(item: BoardItem) {
    const rect = surface.current!.querySelector('.ed-board-content')!.getBoundingClientRect();
    setOffset({ x: rect.width / 2 - (item.x + item.width / 2) * zoom, y: rect.height / 2 - (item.y + item.height / 2) * zoom });
    select([item.id], photoCaption(item));
    if (masonry) requestAnimationFrame(() => masonryGrid.current?.scrollToItem(item.id));
  }
  async function viewPhoto(photo = selection.find(item => item.kind === 'photo') ?? visiblePhotos[0]) {
    if (!photo) return;
    const collection = isVisible(photo) ? visiblePhotos : photos;
    setPreview(photoPreview(collection, Math.max(0, collection.findIndex(item => item.id === photo.id))));
  }

  function pointerDown(event: PointerEvent, item?: BoardItem, resize = false) {
    if (event.button !== 0 && event.button !== 1) return;
    if (!resize && event.target instanceof Element && event.target.closest('input,button,textarea,select,a,form,summary,[data-board-background],.mood-filters')) return;
    if (item) event.stopPropagation();
    if (item && event.button === 0) {
      const next = event.shiftKey ? selected.includes(item.id) ? selected.filter(i => i !== item.id) : [...selected, item.id]
        : selected.includes(item.id) ? selected : [item.id];
      select(next, photoCaption(item));
      if (readOnly || item.locked || !next.includes(item.id)) return;
      const ids = resize ? [item.id] : page.items.filter(i => next.includes(i.id) && !i.locked).map(i => i.id);
      gesture.current = { id: event.pointerId, start: { x: event.clientX, y: event.clientY }, mode: resize ? 'resize' : 'move', ids };
    } else {
      if (!event.shiftKey) select([]);
      gesture.current = { id: event.pointerId, start: { x: event.clientX, y: event.clientY }, mode: 'pan', ids: [] };
    }
  }
  function delta(event: PointerEvent, operation: Gesture): Point {
    return { x: (event.clientX - operation.start.x) / zoom, y: (event.clientY - operation.start.y) / zoom };
  }
  function pointerMove(event: PointerEvent) {
    const operation = gesture.current;
    if (!operation || operation.id !== event.pointerId) return;
    const d = delta(event, operation);
    if (!drag && Math.hypot(d.x, d.y) * zoom < 4) return;
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.setPointerCapture(event.pointerId);
    setDrag(d);
  }
  function transformed(item: BoardItem, operation: Gesture | undefined, d?: Point) {
    if (!d || !operation?.ids.includes(item.id) || item.locked) return item;
    if (operation.mode === 'resize') return { ...item, width: Math.max(90, item.width + d.x), height: Math.max(65, item.height + d.y) };
    return { ...item, x: item.x + d.x, y: item.y + d.y };
  }
  function finish(event: PointerEvent, canceled = false) {
    const operation = gesture.current;
    if (!operation || operation.id !== event.pointerId) return;
    if (drag && !canceled) {
      const d = delta(event, operation);
      if (operation.mode === 'pan') setOffset({ x: offset.x + d.x * zoom, y: offset.y + d.y * zoom });
      else editPage(board => ({ ...board, items: board.items.map(item => {
        const next = transformed(item, operation, d);
        return next !== item && item.kind === 'photo' ? { ...next, canvasPlaced: true } : next;
      }) }));
    }
    gesture.current = undefined;
    setDrag(undefined);
  }
  function pack() {
    if (readOnly) return;
    const selectedPhotos = selection.filter(item => item.kind === 'photo');
    const picked = (selectedPhotos.length >= 2 ? selectedPhotos : visiblePhotos).filter(item => !item.locked);
    if (!picked.length) return;
    if (masonry) {
      const selectedIds = new Set(picked.map(item => item.id));
      editPage(board => {
        const first = board.items.findIndex(item => selectedIds.has(item.id));
        return { ...board, items: [...board.items.slice(0, first), ...picked,
          ...board.items.slice(first).filter(item => !selectedIds.has(item.id))] };
      });
      return;
    }
    void Promise.all(picked.map(async item => [item.id, await readPhotoAspect(item)] as const)).then(measurements => {
      const ratios = new Map(measurements);
      editPage(board => {
        const targets = board.items.filter(item => !item.locked && ratios.has(item.id));
        const items = board.items.map(item => ratios.has(item.id) ? { ...item, photoAspect: ratios.get(item.id) } : item);
        return { ...board, items: packBoardPhotos(items, new Set(targets.map(item => item.id)),
          layoutOrigin(targets, { x: 34, y: 40 }), canvasColumns(targets.length)) };
      });
    });
  }
  function changeDepth(front: boolean) {
    editPage(board => {
      const picked = board.items.filter(i => selected.includes(i.id));
      const rest = board.items.filter(i => !selected.includes(i.id));
      return { ...board, items: front ? [...rest, ...picked] : [...picked, ...rest] };
    });
  }
  function transfer(move: boolean) {
    const ids = new Set(selection.filter(i => i.kind === 'photo' && (!move || !i.locked)).map(i => i.id));
    if (!ids.size || targetSet === boardId) return;
    edit(doc => {
      const target = doc.boards[targetSet], origin = doc.boards[boardId];
      if (!target || !origin) return doc;
      const copies = origin.items.filter(i => ids.has(i.id)).map(i => ({ ...i, id: uid() }));
      return { ...doc, boards: { ...doc.boards, [targetSet]: { ...target, items: appendPhotos(target.items, copies, { x: 34, y: 40 }) },
        ...(move && { [boardId]: withoutItems(origin, ids) }) } };
    });
    if (move) select([]);
    setTargetSet('');
  }
  function finishRemoval(ids: Set<string>, message: string) {
    if (!ids.size) return;

    window.clearTimeout(trashToastTimer.current);
    setTrashToast(message);
    trashToastTimer.current = window.setTimeout(() => setTrashToast(''), 1600);
    setSelected(previous => previous.filter(id => !ids.has(id)));
    setPreview(previous => {
      if (!previous) return previous;
      const photos = previous.photos.filter(photo => !ids.has(photo.itemId));
      if (photos.length === previous.photos.length) return previous;
      if (!photos.length) return undefined;
      const next = previous.photos.slice(previous.index).find(photo => !ids.has(photo.itemId))
        ?? previous.photos.slice(0, previous.index).reverse().find(photo => !ids.has(photo.itemId));
      return { photos, index: photos.findIndex(photo => photo === next) };
    });
  }
  async function trashPhotos(items: BoardItem[]) {
    if (!folder?.rootPath || trashPending.current) return;
    const paths = items.flatMap(item => item.desktopImage ? [item.desktopImage.path] : []);
    if (!paths.length) return;
    trashPending.current = true;
    setTrashBusy(true);
    setTrashRequest(undefined);
    const notify = useViewerStore.getState().notify;
    try {
      const removed = new Set(await trashFolderPhotos(folder.id, paths));
      const ids = new Set(items.filter(item => item.desktopImage && removed.has(item.desktopImage.path)).map(item => item.id));
      finishRemoval(ids, 'Перемещено в корзину');
      if (ids.size) setFolderFavorites(previous => new Set([...previous].filter(id => !ids.has(id))));
      if (removed.size < paths.length) notify(removed.size ? 'Некоторые файлы не удалось переместить в корзину.' : 'Не удалось переместить фото в корзину.');
    } catch {
      notify('Не удалось переместить фото в корзину.');
    } finally {
      setTrashBusy(false);
      trashPending.current = false;
    }
  }
  function canRemovePhoto(item: BoardItem) {
    return item.kind === 'photo' && (folder ? Boolean(folder.rootPath && item.desktopImage) : !readOnly && !item.locked);
  }
  const removePhotoLabel = folder ? 'В корзину' : 'Удалить из проекта';
  function requestTrash(items: BoardItem[]) {
    if (trashPending.current) return;
    setTrashMenu(undefined);
    if (!folder) {
      if (!mayEdit()) return;
      const ids = new Set(items.filter(canRemovePhoto).map(item => item.id));
      if (!ids.size) return;
      editPage(board => withoutItems(board, ids));
      finishRemoval(ids, 'Удалено из проекта');
      return;
    }
    if (!folder.rootPath) return;
    const diskPhotos = items.filter(item => item.kind === 'photo' && item.desktopImage);
    if (!diskPhotos.length) return;
    if (diskPhotos.length === 1 && !preferences.confirmSingleTrash) void trashPhotos(diskPhotos);
    else setTrashRequest(diskPhotos);
  }

  function deleteSelected() {
    const ids = new Set(selection.filter(i => !i.locked).map(i => i.id));
    if (selection.some(i => ids.has(i.id) && i.childId) && !window.confirm('Удалить выбранные доски вместе с карточками и чатом?')) return;
    edit(doc => {
      const board = doc.boards[boardId];
      const boards = { ...doc.boards, [boardId]: withoutItems(board, ids) };
      const pending = board.items.flatMap(i => ids.has(i.id) && i.childId ? [i.childId] : []);
      while (pending.length) {
        const child = pending.pop()!;
        pending.push(...boards[child].items.flatMap(i => i.childId ? [i.childId] : []));
        delete boards[child];
      }
      return { ...doc, boards };
    });
    select([]);
  }
  function extract() {
    if (one?.kind !== 'photo') return;
    void boardPalette(one).then(colors => editPage(board => ({
      ...board, items: [...board.items, ...colors.map((source, i): BoardItem => ({
        id: uid(), kind: 'color', source, text: source, x: one.x + i * 93, y: one.y + one.height + 42, width: 88, height: 78, author, authorId, authorColor: color,
      }))],
    }))).catch(() => setError('Не удалось извлечь палитру.'));
  }
  function rename() {
    if (!one || caption === photoCaption(one)) return;
    if (!one.childId) { updateItem(one.id, { text: caption.trim(), ...(one.kind === 'photo' && { customCaption: true }) }); return; }
    if (!caption.trim()) { setCaption(one.text); return; }
    edit(doc => ({ ...doc, boards: { ...doc.boards,
      [boardId]: { ...doc.boards[boardId], items: doc.boards[boardId].items.map(i => i.id === one.id ? { ...i, text: caption.trim() } : i) },
      [one.childId!]: { ...doc.boards[one.childId!], name: caption.trim() },
    } }));
  }
  useEffect(() => {
    if (indexOpen) return;
    const handle = (e: KeyboardEvent) => {
      if (e.defaultPrevented || textTarget(e.target) || document.querySelector('dialog[open], [data-board-settings][data-open=true]')) return;
      const undoKey = e.code === keys.undo;
      const redoKey = e.code === keys.redo;
      if (!readOnly && !cropItem && !e.altKey && (e.ctrlKey || e.metaKey) && (undoKey || redoKey)) {
        e.preventDefault();
        restoreHistory(redoKey || e.shiftKey);
        return;
      }
      if (preview) return;
      if (e.key === 'Escape' && cropItem) { setCropId(undefined); return; }
      if (cropItem) return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (e.code === keys.chat && !e.shiftKey && (keys.chat !== 'Tab' || e.target === document.body || e.target === surface.current)) {
        e.preventDefault();
        setChat(open => !open);
        return;
      }
      const photoId = surface.current?.querySelector('.mood-photo:hover')?.id ??
        (e.target instanceof Element ? e.target.closest('.mood-photo:focus-within')?.id : undefined);
      const targetPhoto = photos.find(photo => 'mood-item-' + photo.id === photoId);
      if (e.code === keys.inspect || (keys.inspect === 'Digit1' && e.code === 'Numpad1') || ((masonry || folder) && targetPhoto && e.code === 'Space')) { e.preventDefault(); void viewPhoto(targetPhoto); }
      if (e.code === keys.favorite && (!readOnly || folder) && (targetPhoto || one?.kind === 'photo')) {
        e.preventDefault(); toggleFavorite((targetPhoto ?? one)!.id); return;
      }
      if (e.code === keys.crop && canCrop) { e.preventDefault(); setCropId(one.id); }
      if (e.code === keys.pack && canPack) { e.preventDefault(); pack(); }
      if (e.key === 'Escape') { select([]); setTargetSet(''); }
      if (e.key === 'Delete') {
        if ((selection.length ? selection.every(canRemovePhoto) : targetPhoto && canRemovePhoto(targetPhoto))) {
          e.preventDefault();
          requestTrash(selection.length ? selection : targetPhoto ? [targetPhoto] : []);
        } else if (!readOnly && selection.length) {
          e.preventDefault();
          deleteSelected();
        }
      }
    };
    const paste = (e: ClipboardEvent) => {
      if (readOnly || preview || cropItem || document.querySelector('dialog[open], [data-board-settings][data-open=true]')) return;
      const files = [...e.clipboardData?.files ?? []].filter(file => file.type.startsWith('image/'));
      if (!files.length) return;
      e.preventDefault();
      filesToBoard(files, insertionPoint(), e.target instanceof HTMLElement && !!e.target.closest('.mood-chat'));
    };
    window.addEventListener('keydown', handle);
    window.addEventListener('paste', paste);
    return () => { window.removeEventListener('keydown', handle); window.removeEventListener('paste', paste); };
  });

  const moving = folder
    ? visibleItems.map((item, index) => ({ ...item, x: 34 + index % gridColumns * 232,
      y: 40 + Math.floor(index / gridColumns) * 177 }))
    : visibleItems.map(item => transformed(item, gesture.current, drag));
  const itemMap = new Map(moving.map(item => [item.id, item]));
  const pan = gesture.current?.mode === 'pan' && drag ? drag : { x: 0, y: 0 };
  if (indexOpen) return <EditorialIndex projects={entries} recentFolders={recentFolders} style={textures} browseArchive={browseArchive} visual={preferences.visual}
    open={entry => void openCover(entry)} create={() => void createCoverProject()} openFolder={openFolder} current={project?.id}
    settings={settingsDrawer} />;

  const threads = data.sets.flatMap(root => boardThreads(data, root));
  const selectedPhotos = selection.filter(item => item.kind === 'photo' && !item.locked);
  const subBoards = boardThreads(data, path[0]).filter(thread => thread.depth && thread.id !== boardId);
  function groupPhotos(name?: string, destination?: string) {
    const ids = new Set(selectedPhotos.map(item => item.id));
    const targetId = destination ?? uid();
    edit(doc => {
      const origin = doc.boards[boardId];
      const target = destination ? doc.boards[destination] : newMoodboardPage(targetId, name!);
      if (!origin || !target || targetId === boardId) return doc;
      const photos = origin.items.filter(item => ids.has(item.id) && !item.locked);
      if (!photos.length) return doc;
      const moved = new Set(photos.map(item => item.id));
      const next = withoutItems(origin, moved);
      if (!destination) next.items.push({ id: uid(), kind: 'board', childId: targetId, text: name!, x: photos[0].x, y: photos[0].y, width: 216, height: 146 });
      return { ...doc, boards: { ...doc.boards, [boardId]: next, [targetId]: {
        ...target, items: appendPhotos(target.items, photos, { x: 34, y: 40 }),
        arrows: [...target.arrows, ...origin.arrows.filter(arrow => moved.has(arrow.from) && moved.has(arrow.to))],
      } } };
    });
    setGroupName(undefined);
    select([]);
  }
  const repeatedTitles = new Map<string, number>();
  const dropPrompt = page.items.length === 0 && <div className="ed-drop-prompt">
    <p>{folder ? 'В этой папке нет изображений.' : readOnly ? 'На доске пока нет фотографий.' : 'Перетащите фото сюда, вставьте Ctrl+V или откройте локальную папку'}</p>
    {!readOnly && <div>
      <button type="button" onClick={() => upload.current?.click()}>+ Загрузить фото</button><span aria-hidden="true">·</span>
      <button type="button" onClick={openFolder}>Открыть папку</button>
    </div>}
  </div>;
  const copyInspectToSet = () => {
    if (!inspectItem || !inspectSet || inSetA) return;
    const copy = { ...inspectItem, id: uid() };
    edit(doc => {
      const target = doc.boards[inspectSet.id];
      return target ? { ...doc, boards: { ...doc.boards, [target.id]: { ...target, items: appendPhotos(target.items, [copy], { x: 34, y: 40 }) } } } : doc;
    });
  };
  const selectedToSave = new Set([...folderFavorites, ...selected]);
  async function saveFolderPhotos() {
    if (!folder || savingFolder || !selectedToSave.size) return;
    const name = window.prompt('Название проекта', folder.name)?.trim();
    if (!name) return;
    setSavingFolder(true);
    try {
      const chosen = data.sets.flatMap(id => data.boards[id].items).filter(item => selectedToSave.has(item.id));
      const items = await Promise.all(chosen.map(async item => {
        const file = await fetch(item.source!).then(response => response.blob());
        const { source, ratio } = await uploadBoardPhoto(file, preferences.optimize);
        return { ...item, source, width: 220, height: 220 / ratio, photoAspect: ratio, canvasPlaced: true };
      }));
      const doc = structuredClone(EMPTY_MOODBOARD);
      const root = doc.boards[doc.sets[0]];
      root.items = packBoardPhotos(items, selectedToSave, { x: 34, y: 40 }, 4);
      await useViewerStore.getState().createProject(name, doc);
      if (active.current) {
        updateBoardUrl(root.id, useViewerStore.getState().activeId ?? undefined);
        closeFolder();
      }
      useViewerStore.getState().notify('Фото сохранены в проект.');
    } catch {
      useViewerStore.getState().notify('Не удалось сохранить выбранные фото.');
    } finally {
      setSavingFolder(false);
    }
  }

  function toggleFavorite(id: string) {
    if (folder) {
      setFolderFavorites(previous => {
        const next = new Set(previous);
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
      });
      return;
    }
    editPage(board => ({ ...board, items: board.items.map(item => item.id === id && item.kind === 'photo'
      ? { ...item, favorite: !item.favorite } : item) }));
  }

  const renderTile = (item: BoardItem, onPhotoRatio?: (ratio: number) => void) => <BoardTile key={item.id} item={item} onPhotoRatio={onPhotoRatio} board={item.childId ? data.boards[item.childId] : undefined}
    isVisible={isVisible} favorite={() => toggleFavorite(item.id)}
    selected={selectedIds.has(item.id)} readOnly={readOnly} folderPhoto={!!folder} start={pointerDown}
    grid={masonry} swapSelection={swapSelection} select={(toggle, range) => {
      const first = visiblePhotos.findIndex(photo => photo.id === rangeAnchor.current);
      const last = visiblePhotos.indexOf(item);
      const next = range && first >= 0 && last >= 0 ? visiblePhotos.slice(Math.min(first, last), Math.max(first, last) + 1).map(photo => photo.id)
        : toggle ? selected.includes(item.id) ? selected.filter(id => id !== item.id) : [...selected, item.id] : [item.id];
      if (!range || first < 0) rangeAnchor.current = item.id;
      select(next, photoCaption(item));
    }}
    showAuthor={item.authorId ? item.authorId !== authorId : !!item.author && item.author !== author}
    open={() => item.childId && navigate([...path, item.childId])} show={() => void viewPhoto(item)}
    removePhotoLabel={removePhotoLabel}
    trashPhoto={canRemovePhoto(item) && !trashBusy ? () => requestTrash([item]) : undefined}
    openTrashMenu={(canRemovePhoto(item) && !trashBusy) || (!readOnly && item.kind === 'photo') ? (x, y) =>
      setTrashMenu({ item, x: Math.max(4, Math.min(x, window.innerWidth - (folder ? 152 : 240))), y: Math.max(4, Math.min(y, window.innerHeight - (folder ? 52 : 90))) }) : undefined}
    onColor={source => updateItem(item.id, { source, text: source })} />;
  const tiles = (items: BoardItem[]) => items.map(item => renderTile(item));

  return <div className="mood-workspace ed-board" data-folder={!!folder} style={textures}
    onClickCapture={event => {
      if (event.detail > 0 && performance.now() < suppressPhotoClicksUntil.current) {
        event.preventDefault();
        event.stopPropagation();
      }
    }}>
    <header className="mood-header">
      <nav className="mood-breadcrumbs" aria-label="Путь к доске">
        <button onClick={() => { updateBoardUrl(); if (folder) closeFolder(); else { setBrowseArchive(false); setIndexOpen(true); } }} title="На главный экран" aria-label="На главный экран">
          <ArrowLeft size={16} />{(folder || !project) && <span>{folder?.name ?? 'Проект'}</span>}
        </button>
        {!folder && project && <ActiveProjectTitle key={project.id} entry={{ id: project.id, title: project.name }} />}
        {path.map((id, i) => <span key={id}><ChevronRight size={13} /><button aria-current={i === path.length - 1 ? 'page' : undefined}
          onClick={() => navigate(path.slice(0, i + 1))}>{data.boards[id].name}</button></span>)}
      </nav>
      <div className="ed-view-switch" role="group" aria-label="Режим доски">
        <button type="button" aria-pressed={masonry} onClick={() => changeLayout(true)}>Сетка</button>
        <button type="button" aria-pressed={!masonry} onClick={() => changeLayout(false)}>Холст</button>
      </div>
      <div className="mood-header-actions">
        <button type="button" className="ed-header-action" onClick={openFolder}>Открыть папку</button>
        <ProjectsMenu entries={entries} current={project?.id} open={entry => void openCover(entry)}
          create={() => void createCoverProject()} archive={() => {
            updateBoardUrl();
            setBrowseArchive(true);
            setIndexOpen(true);
          }} />
        {settingsDrawer}
        {!folder && <button type="button" className="ed-header-action" title="Имя автора" onClick={() => {
          const name = window.prompt('Имя автора для новых заметок и фото', author);
          if (name) useViewerStore.getState().setProfileName(name);
        }}><MoodAvatar name={author} color={color} /> {author}</button>}
      </div>
    </header>
    <div className="mood-body">
      <button type="button" className="ed-chat-tab" data-open={chat} title={`${folder ? "Папки" : "Чат"} · ${keyLabel(keys.chat)}`} aria-label={folder ? (chat ? "Свернуть папки" : "Показать папки") : chat ? 'Свернуть чат' : 'Открыть чат'}
        aria-expanded={chat} aria-keyshortcuts={keyLabel(keys.chat)}
        onPointerDown={e => {
          const x = e.clientX, pointerId = e.pointerId;
          gripDragged.current = false;
          function move(event: globalThis.PointerEvent) {
            if (event.pointerId !== pointerId) return;
            const delta = event.clientX - x;
            if (Math.abs(delta) >= 16) { gripDragged.current = true; setChat(delta > 0); }
          }
          function finish(event: globalThis.PointerEvent) {
            if (event.pointerId !== pointerId) return;
            if (event.type === 'pointerup') move(event);
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', finish);
            window.removeEventListener('pointercancel', finish);
          }
          window.addEventListener('pointermove', move);
          window.addEventListener('pointerup', finish);
          window.addEventListener('pointercancel', finish);
        }}
        onClick={() => { if (!gripDragged.current) setChat(open => !open); gripDragged.current = false; }}>
        {chat ? <ArrowLeft size={12} /> : <ArrowRight size={12} />}
      </button>
      {chat && folder && <div className="mood-chat-column">
        <aside className="mood-chat ed-charcoal">
          <div className="ed-room-index-heading">
            <h2>Папки</h2>
            <button type="button" onClick={openFolder}>+ Папка</button>
          </div>
          <nav className="ed-room-index" aria-label="Папки на диске">
            {folder.folders.map(({ id, depth }, index) => <button key={id} type="button"
              aria-current={id === boardId ? 'page' : undefined}
              data-nested={depth > 1} style={{ '--ed-depth': Math.min(5, depth - 1) } as CSSProperties}
              onClick={() => navigate([id])}>
              <span>{String(index + 1).padStart(2, '0')}</span>{data.boards[id].name}
            </button>)}
          </nav>
        </aside>
      </div>}
      {chat && !folder && <div className="mood-chat-column">
      <aside className="mood-chat ed-charcoal">
        <div className="ed-room-index-heading">
          <h2>Доски</h2>
          {!readOnly && <button type="button" aria-label="Добавить доску" title="Добавить доску"
            onClick={() => createItem('board')}><Plus size={16} /></button>}
        </div>
        <nav className="ed-room-index" aria-label="Доски проекта">
          {threads.map((thread, i) => {
            const titleKey = thread.title.trim().toLocaleLowerCase('ru');
            const occurrence = (repeatedTitles.get(titleKey) ?? 0) + 1;
            repeatedTitles.set(titleKey, occurrence);
            const unread = data.boards[thread.id].messages.filter(message => message.time > (seen[thread.id] ?? 0) &&
              (message.authorId ? message.authorId !== authorId : message.author !== author)).length;
            return <button key={thread.id} type="button" aria-current={thread.id === boardId ? 'page' : undefined}
              data-nested={thread.depth > 0} style={{ '--ed-depth': Math.min(thread.depth, 5) } as CSSProperties}
              onClick={() => navigate(thread.path)}>
              <span>{String(i + 1).padStart(2, '0')}</span>{thread.title}{occurrence > 1 ? ` (${occurrence})` : ''}
              {!!unread && <small aria-label={`Непрочитанные: ${unread}`}>{unread}</small>}
            </button>;
          })}
        </nav>
        <header><h2>Заметки команды</h2><div className="ed-chat-actions">
          <button type="button" aria-label="Участники" title="Участники" aria-pressed={chatView === 'people'}
            onClick={() => setChatView(chatView === 'people' ? 'chat' : 'people')}><Users size={15} /></button>
        </div></header>
        <div className="mood-thread">
          <button onClick={() => navigate([path[0]])}>{path.length > 1 ? '← Общий чат' : 'Общий чат'}</button>
          {path.length > 1 && <strong>Доска: {page.name}</strong>}
        </div>
        {chatView === 'people' && <div className="mood-chat-list" aria-label="Фильтр по участникам">
          <button type="button" onClick={() => { setChatFilter(undefined); applyFilters({ ...filters, author: undefined }); setChatView('chat'); }}>Все участники</button>
          {people.map(member => <button key={member.id} type="button" onClick={() => {
            setChatFilter(member.id); applyFilters({ ...filters, author: member.id }); setChatView('chat');
          }}>
            <MoodAvatar {...member} online={online.has(member.id)} showStatus /><span>{member.name}</span>
          </button>)}
        </div>}
        {chatView === 'chat' && <div className="mood-messages">
          {person && <div className="mood-member-filter"><span>{person.name}</span><button aria-label="Снять фильтр" onClick={() => {
            setChatFilter(undefined); applyFilters({ ...filters, author: undefined });
          }}><X size={14} /></button></div>}
          {messages.map(m => {
            const photo = photos.find(i => i.id === m.photoId);
            return <article key={m.id}><MoodAvatar name={m.author} color={m.color} /><div className="mood-message-content">
              <div className="mood-message-meta"><button type="button" className="mood-author-filter" onClick={() => applyFilters({
                ...filters, author: photoAuthor(m) === filters.author ? undefined : photoAuthor(m),
              })}>{m.author}</button>
              <time>{new Date(m.time).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })}</time></div>
              {m.text && <p>{m.text}</p>}
              {photo && <button type="button" className="mood-message-photo" aria-label="Открыть фото из чата" onClick={() => void viewPhoto(photo)}>
                <BoardImage item={photo} lazy />
              </button>}</div>
            </article>;
          })}
          {!messages.length && <p className="mood-muted">{person ? 'В этой ветке пока нет сообщений участника.' : 'Здесь будут сообщения этой доски.'}</p>}
        </div>}
        {!readOnly && chatView === 'chat' && <form onSubmit={e => {
          e.preventDefault();
          const caption = draft.trim();
          if (!caption && !draftPhoto) return;
          editPage(board => ({ ...board, messages: [...board.messages, {
            id: uid(), author, authorId, color, text: caption, time: Date.now(), photoId: draftPhoto?.id,
          }] }));
          setDraft('');
          setDraftPhotoId(undefined);
        }}>
          {draftPhoto && <div className="mood-draft-photo" aria-label="Прикреплённое фото">
            <BoardImage item={draftPhoto} />
            <span>Фото к сообщению</span>
            <button type="button" aria-label="Убрать фото из сообщения" onClick={() => {
              setDraftPhotoId(undefined);
              chatComposer.current?.focus();
            }}><X size={15} /></button>
          </div>}
          <textarea ref={chatComposer} aria-label="Сообщение" placeholder="Сообщение команде" maxLength={3000} rows={2} value={draft} onChange={e => setDraft(e.target.value)} />
          <div><button type="button" title="Прикрепить фото к сообщению" onClick={() => chatUpload.current?.click()}><ImagePlus size={16} /></button>
            <button className="mood-primary" disabled={!draft.trim() && !draftPhoto}>Отправить</button></div>
        </form>}
      </aside></div>}
      <main className="mood-canvas ed-paper" ref={surface} tabIndex={0} aria-label="Холст мудборда" data-masonry={masonry}
        style={{ '--mood-board-color': background.color } as CSSProperties}
        data-custom-background={!!page.background} data-dots={background.dots} data-dark={isDarkBoard(background.color)}
        onPointerDown={masonry ? undefined : e => pointerDown(e)} onPointerMove={masonry ? undefined : pointerMove}
        onPointerUp={masonry ? undefined : e => finish(e)} onPointerCancel={masonry ? undefined : e => finish(e, true)}
        onWheel={masonry ? undefined : e => {
          if (textTarget(e.target) || (e.target instanceof Element && e.target.closest('[data-board-background],.mood-filters,.mood-date-wheel')) || gesture.current) return;
          const next = Math.max(.22, Math.min(3, zoom * Math.exp(-e.deltaY * .0012)));
          const pos = boardPoint(e.clientX, e.clientY);
          setOffset({ x: offset.x + pos.x * (zoom - next), y: offset.y + pos.y * (zoom - next) });
          setZoom(next);
        }}>
        <header className="ed-workspace-header" ref={toolbarRef}>
          <div className="ed-grid-heading">
            <div className="ed-board-heading">
              {path.length > 1 && <button type="button" className="ed-board-back" onClick={() => navigate(path.slice(0, -1))}>
                <ArrowLeft size={15} /> Назад
              </button>}
              <h1 className="ed-grid-title">{page.name} <small>· {page.items.length}</small></h1>
            </div>
            <div className="ed-board-tools" role="group" aria-label="Источники">
              {!readOnly && <>
                <button type="button" onClick={() => upload.current?.click()}>+ Фото</button>
                <button type="button" onClick={() => createItem('board')}>+ Доска</button>
              </>}
              <button type="button" onClick={openFolder}>Открыть папку</button>
              {folder && <button type="button" disabled={!selectedToSave.size || savingFolder}
                onClick={() => void saveFolderPhotos()}>{savingFolder ? 'Сохраняем…' : 'Сохранить в проект'}</button>}
            </div>
            <div className="ed-grid-options">
              <button type="button" className="ed-favorites-filter" aria-pressed={!!filters.favorite}
                onClick={() => applyFilters({ ...filters, favorite: !filters.favorite })}>
                <span aria-hidden="true">{filters.favorite ? '♥' : '♡'}</span> Избранное
                {filters.favorite && <span>{photos.filter(photo => photo.favorite).length}</span>}
              </button>
              <MoodboardFilterMenu filters={filters} set={next => {
                if (!next.author) setChatFilter(undefined);
                applyFilters(next);
              }} authors={[...filterAuthors].map(([id, name]) => ({ id, name }))}
                swatches={boardSwatches} showDates={() => setDateWheel(open => !open)} onColorPanelChange={setColorPanelOpen} />
              {masonry ? <div className="ed-columns" role="group" aria-label="Колонки сетки">
                {([2, 3, 4] as const).map(count => <button key={count} type="button" aria-label={`${count} колонки`}
                  aria-pressed={gridColumns === count} onClick={() => setColumns(count)}>{count}</button>)}
              </div> : <button className="mood-zoom" onClick={() => { setZoom(1); setOffset({ x: 0, y: 0 }); }} title="Сбросить масштаб и положение">{Math.round(zoom * 100)}%</button>}
            </div>
          </div>
        </header>
        <div className="ed-board-content">
        <div className="mood-canvas-toolbar" hidden={!selection.length}
          onClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}
          onMouseDown={e => e.stopPropagation()} onChange={e => e.stopPropagation()}>
          {selection.length > 0 && selection.every(canRemovePhoto) && <>
            <button type="button" className="ed-trash-action" disabled={trashBusy} onClick={() => requestTrash(selectedPhotos)}>{removePhotoLabel} · {selectedPhotos.length}</button>
            <button type="button" onClick={() => select([])}>Снять выделение</button>
          </>}
          {!readOnly && selection.length > 0 && <>
            {!!selectedPhotos.length && <>
              <button onClick={() => setGroupName('')}>Объединить в доску</button>
              <select aria-label="В существующую доску" value="" disabled={!subBoards.length}
                onChange={e => { if (e.currentTarget.value) groupPhotos(undefined, e.currentTarget.value); }}>
                <option value="">В существующую доску</option>
                {subBoards.map(board => <option key={board.id} value={board.id}>{board.path.map(id => data.boards[id].name).slice(1).join(' / ')}</option>)}
              </select>
              {groupName !== undefined && <form onSubmit={e => { e.preventDefault(); if (groupName.trim()) groupPhotos(groupName.trim()); }}>
                <input autoFocus placeholder="Название доски" aria-label="Название новой доски" maxLength={80} value={groupName} onChange={e => setGroupName(e.target.value)} />
                <button>Создать</button><button type="button" onClick={() => setGroupName(undefined)}>Отмена</button>
              </form>}
            </>}
            {!masonry && <>
              {one?.kind === 'photo' && <button onClick={extract}>Извлечь цвета</button>}
              <button onClick={() => {
                const lock = selection.some(i => !i.locked);
                editPage(board => ({ ...board, items: board.items.map(i => selected.includes(i.id) ? { ...i, locked: lock } : i) }));
              }}>{selection.some(i => !i.locked) ? 'Закрепить' : 'Открепить'}</button>
              <button onClick={() => changeDepth(true)}>На передний план</button><button onClick={() => changeDepth(false)}>На задний план</button>
              {selection.length === 2 && <button onClick={() => editPage(board => ({ ...board, arrows: [...board.arrows, { from: selected[0], to: selected[1] }] }))}>Соединить стрелкой</button>}
              {selection.some(i => i.kind === 'photo') && data.sets.some(id => id !== boardId) &&
                <button onClick={() => setTargetSet(targetSet ? '' : data.sets.find(id => id !== boardId && id !== data.sets[0]) ?? data.sets[0])}>В комплект</button>}
            </>}
            {!selection.every(canRemovePhoto) && <>
              <button disabled={selection.every(i => i.locked)} onClick={deleteSelected}>Удалить</button>
              <button onClick={() => { setGroupName(undefined); select([]); }}>Снять выделение</button>
            </>}
          </>}
          {!masonry && !!targetSet && selection.length > 0 && <div className="mood-transfer">
            <select aria-label="Целевой комплект" value={targetSet} onChange={e => setTargetSet(e.target.value)}>
              {data.sets.filter(i => i !== boardId).map(i => <option value={i} key={i}>{data.boards[i].name}</option>)}
            </select><button onClick={() => transfer(false)}>Копировать</button><button onClick={() => transfer(true)}>Переместить</button>
          </div>}
        </div>
        {error && <div role="alert" className="mood-alert">{error} <button onClick={() => setError('')} aria-label="Скрыть ошибку"><X size={14} /></button></div>}
        {masonry && <div className="ed-masonry-scroll"
          onPointerDown={e => {
            if (e.button !== 0 || e.pointerType === 'touch' || (readOnly && !folder) || (e.target instanceof Element && e.target.closest('article,button,input,a'))) return;
            marqueeStart.current = { x: e.clientX, y: e.clientY };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={e => {
            const origin = marqueeStart.current;
            if (!origin || Math.hypot(e.clientX - origin.x, e.clientY - origin.y) < 4) return;
            setMarquee({ left: Math.min(origin.x, e.clientX), top: Math.min(origin.y, e.clientY),
              width: Math.abs(e.clientX - origin.x), height: Math.abs(e.clientY - origin.y) });
          }}
          onPointerUp={e => {
            const origin = marqueeStart.current;
            if (!origin) return;
            marqueeStart.current = undefined;
            const left = Math.min(origin.x, e.clientX), right = Math.max(origin.x, e.clientX);
            const top = Math.min(origin.y, e.clientY), bottom = Math.max(origin.y, e.clientY);
            const ids = right - left + bottom - top < 4 ? [] : [...e.currentTarget.querySelectorAll('.mood-photo')].filter(node => {
              const rect = node.getBoundingClientRect();
              return rect.left < right && rect.right > left && rect.top < bottom && rect.bottom > top;
            }).map(node => node.id.slice('mood-item-'.length));
            rangeAnchor.current = ids[ids.length - 1];
            select(ids);
            setMarquee(undefined);
          }}
          onPointerCancel={() => { marqueeStart.current = undefined; setMarquee(undefined); }}>
          {marquee && <div className="ed-marquee" style={marquee} />}
          {dropPrompt}
          {page.items.some(item => item.kind === 'color') && <div className="ed-palette-strip" aria-label="Цвета доски">
            {tiles(page.items.filter(item => item.kind === 'color'))}
          </div>}
          <VirtualMasonry ref={masonryGrid} items={galleryItems} columns={gridColumns} mode={preferences.gridLayoutMode}
            coverRatio={preferences.gridCoverRatio} renderItem={renderTile} />
        </div>}
        {dateWheel && <MoodboardDateWheel dates={dates} chosen={filters.date} set={date => applyFilters({ ...filters, date })}
          close={() => setDateWheel(false)} />}
        {progress ? <p className="mood-filter-empty" role="status">Анализируем цвета фото · {progress.done} / {progress.total}</p>
          : !!photos.length && !visiblePhotos.length && <p className="mood-filter-empty">Нет фото по выбранным фильтрам</p>}
        {!masonry && dropPrompt && <div className="ed-canvas-drop">{dropPrompt}</div>}
        {!masonry && <div className="mood-world" style={{ transform: `translate(${offset.x + pan.x * zoom}px,${offset.y + pan.y * zoom}px) scale(${zoom})` }}>
          <svg className="mood-arrows" aria-hidden><defs><marker id="mood-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10Z" fill="currentColor" /></marker></defs>
            {page.arrows.map(({ from, to }, i) => {
              const a = itemMap.get(from), b = itemMap.get(to);
              if (!a || !b) return null;
              const dx = b.x + b.width / 2 - a.x - a.width / 2, dy = b.y + b.height / 2 - a.y - a.height / 2;
              const distance = (item: BoardItem) => 1 / Math.max(Math.abs(dx) / (item.width / 2), Math.abs(dy) / (item.height / 2), .001);
              return <line key={i} x1={a.x + a.width / 2 + dx * distance(a)} y1={a.y + a.height / 2 + dy * distance(a)}
                x2={b.x + b.width / 2 - dx * distance(b)} y2={b.y + b.height / 2 - dy * distance(b)} stroke="currentColor" markerEnd="url(#mood-arrow)" />;
            })}
          </svg>
          {tiles(moving)}
        </div>}
        {!readOnly && one && <form className="mood-caption" onSubmit={e => { e.preventDefault(); e.currentTarget.querySelector<HTMLElement>('input,textarea')?.blur(); }}>
          <label>{one.kind === 'note' ? 'Заметка' : one.kind === 'board' ? 'Название доски' : 'Подпись'}
            {one.kind === 'note'
              ? <textarea key={one.id} value={caption} rows={2} maxLength={3000} onChange={e => setCaption(e.target.value)} onBlur={rename} />
              : <input key={one.id} value={caption} maxLength={120} onChange={e => setCaption(e.target.value)} onBlur={rename}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }} />}</label>
        </form>}
        </div>
      </main>
      {!masonry && !readOnly && <nav className="mood-rail" aria-label="Инструменты холста">
        <div className="mood-rail-group" role="group" aria-label="Создание">
          <Rail label="Заметка" icon={StickyNote} action={() => createItem('note')} />
          <Rail label="Ссылка" icon={Link2} action={() => createItem('link')} />
          <Rail label="Цвет" icon={Palette} action={() => createItem('color')} />
        </div>
        <div className="mood-rail-group" role="group" aria-label="Редактирование">
          <Rail label="Кроп" shortcut={keyLabel(keys.crop)} icon={Frame} disabled={!canCrop} action={() => setCropId(one?.id)} />
          <Rail label="Выровнять" shortcut={keyLabel(keys.pack)} icon={LayoutGrid} disabled={!canPack} action={pack} />
        </div>
      </nav>}
    </div>
    <input ref={upload} type="file" accept="image/*" multiple hidden onChange={e => { filesToBoard([...e.target.files ?? []], insertionPoint()); e.target.value = ''; }} />
    <input ref={chatUpload} type="file" accept="image/*" multiple hidden onChange={e => { filesToBoard([...e.target.files ?? []], insertionPoint(), true); e.target.value = ''; }} />
    {cropItem && <CropPhoto key={cropItem.id} item={cropItem} close={() => setCropId(undefined)} commit={crop => {
      updateItem(cropItem.id, { crop, colorPalette: undefined }); setCropId(undefined);
    }} />}
    {trashMenu && <div ref={trashMenuRef} className="ed-trash-menu" style={{ left: trashMenu.x, top: trashMenu.y }}
      onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}>
      {!folder && project && <button type="button" autoFocus onClick={() => {
        const id = trashMenu.item.id;
        setTrashMenu(undefined);
        void setProjectCover(project.id, id).catch(() => useViewerStore.getState().notify('Не удалось установить обложку.'));
      }}>Сделать обложкой проекта</button>}
      {canRemovePhoto(trashMenu.item) && <button type="button" className="ed-trash-action" autoFocus={!!folder}
        onClick={() => requestTrash([trashMenu.item])}><Trash2 size={15} /> {removePhotoLabel}</button>}
    </div>}
    <p className="ed-trash-toast" role="status">{trashToast}</p>
    {trashRequest && <TrashConfirmation names={trashRequest.map(item => item.sourceName || photoCaption(item) || 'Фото')}
      confirm={() => void trashPhotos(trashRequest)} cancel={() => setTrashRequest(undefined)} />}
    {preview && <BoardLightbox {...preview} shortcuts={keys} visual={preferences.visual} setIndex={index => setPreview(current => current && index < current.photos.length ? { ...current, index } : current)}
      removePhotoLabel={removePhotoLabel}
      trashPhoto={inspectItem && canRemovePhoto(inspectItem) && !trashBusy ? () => requestTrash([inspectItem]) : undefined}
      onPointerExit={() => { suppressPhotoClicksUntil.current = performance.now() + 300; }}
      close={() => {
        const photoId = preview.photos[preview.index]?.itemId;
        if (masonry && photoId) masonryGrid.current?.scrollToItem(photoId);
        setPreview(undefined);
      }}
      favorite={inspectItem?.favorite} toggleFavorite={(!readOnly || folder) && inspectItem ? () => toggleFavorite(inspectItem.id) : undefined}
      crop={!readOnly && inspectItem && !inspectItem.locked ? () => { setPreview(undefined); setCropId(inspectItem.id); } : undefined}
      inSetA={inSetA}
      setName={inspectSet?.name}
      setA={!readOnly && inspectItem && inspectSet ? copyInspectToSet : undefined}
      discuss={!folder && inspectItem ? () => {
        setPreview(undefined); setChat(true); setChatView('chat'); setChatFilter(undefined); focus(inspectItem);
        if (!readOnly) {
          setDraftPhotoId(inspectItem.id);
          requestAnimationFrame(() => chatComposer.current?.focus());
        }
      } : undefined} />}
  </div>;
}

function withoutItems(board: MoodboardPage, ids: Set<string>): MoodboardPage {
  return { ...board, items: board.items.filter(i => !ids.has(i.id)),
    arrows: board.arrows.filter(a => !ids.has(a.from) && !ids.has(a.to)),
    messages: board.messages.map(m => m.photoId && ids.has(m.photoId) ? { ...m, photoId: undefined } : m)
      .filter(m => m.photoId || m.text.trim()) };
}
function Rail({ label, icon: Icon, action, disabled, shortcut }: {
  label: string; icon: typeof Plus; action: () => void; disabled?: boolean; shortcut?: string;
}) {
  return <button aria-label={label} title={shortcut ? label + ' (' + shortcut + ')' : label} aria-keyshortcuts={shortcut}
    onClick={action} disabled={disabled}><Icon size={18} strokeWidth={1.65} /></button>;
}
function BoardTile({ item, board, selected, readOnly, folderPhoto, start, open, show, onColor, showAuthor, grid, swapSelection, select, favorite, isVisible, onPhotoRatio, trashPhoto, openTrashMenu, removePhotoLabel }: {
  item: BoardItem; board?: MoodboardPage; selected: boolean; readOnly: boolean; showAuthor: boolean;
  folderPhoto: boolean; grid: boolean; swapSelection: boolean; select: (toggle: boolean, range?: boolean) => void;
  onPhotoRatio?: (ratio: number) => void;
  trashPhoto?: () => void;
  removePhotoLabel: string;
  openTrashMenu?: (x: number, y: number) => void;
  favorite: () => void; isVisible: (item: BoardItem) => boolean;
  start: (e: PointerEvent, item: BoardItem, resize?: boolean) => void; open: () => void; show: () => void; onColor: (value: string) => void;
}) {
  const boardPhotos = board?.items.filter(i => i.kind === 'photo') ?? [];
  const covers = boardPhotos.filter(isVisible).slice(0, grid ? 4 : 1);
  const boardCount = boardPhotos.length
    ? boardPhotos.length + ' фото'
    : String(board?.items.length ?? 0);
  const caption = photoCaption(item);
  return <article id={'mood-item-' + item.id} className={'mood-tile mood-' + item.kind} data-selected={selected} data-locked={!!item.locked}
    style={grid ? undefined : { left: item.x, top: item.y, width: item.width, height: item.height }} tabIndex={grid || folderPhoto ? 0 : undefined}
    aria-label={caption || 'Фото'} onPointerDown={grid ? undefined : e => start(e, item)}
    onClick={grid || folderPhoto ? e => {
      if (e.target instanceof Element && e.target.closest('button,input,a')) return;
      if (item.kind === 'photo' && !e.shiftKey && !e.ctrlKey && !e.metaKey) show();
      else if (item.kind === 'board' && !e.shiftKey && !e.ctrlKey && !e.metaKey) open();
      else select(e.ctrlKey || e.metaKey || e.shiftKey, swapSelection ? e.ctrlKey || e.metaKey : e.shiftKey);
    } : undefined}
    onKeyDown={grid || folderPhoto ? e => {
      if (e.target !== e.currentTarget) return;
      if (e.key === 'Enter') { if (item.kind === 'board') open(); else if (item.kind === 'photo') show(); }
      if (e.code === 'Space' && (item.kind !== 'photo' || e.shiftKey)) { e.preventDefault(); select(e.shiftKey); }
    } : undefined}
    onContextMenu={openTrashMenu ? event => {
      event.preventDefault();
      event.stopPropagation();
      openTrashMenu(event.clientX, event.clientY);
    } : undefined}
    onDoubleClick={() => item.kind === 'board' ? open() : !grid && !folderPhoto && item.kind === 'photo' && show()}>
    {item.kind === 'photo' && <><div className="mood-photo-frame" data-cropped={!!item.crop}><BoardImage item={item} lazy={grid || folderPhoto} onPhotoRatio={onPhotoRatio} /></div>
      {(!readOnly || folderPhoto) && <FavoritePhotoButton favorite={item.favorite} toggle={favorite} />}
      <button type="button" disabled={!trashPhoto} className="ed-card-trash ed-trash-action"
        aria-label={folderPhoto ? 'Удалить в корзину' : removePhotoLabel} title={removePhotoLabel}
        onPointerDown={event => event.stopPropagation()} onClick={event => {
          event.stopPropagation();
          trashPhoto?.();
        }}><Trash2 size={14} /></button>
      {grid && (!readOnly || folderPhoto) && <input type="checkbox" className="ed-photo-check" checked={selected}
        aria-label="Выбрать фото" onChange={() => select(true)} />}
      {caption && <div className="mood-photo-caption" title={caption}>{caption}</div>}</>}
    {item.kind === 'note' && <p>{item.text}</p>}
    {item.kind === 'link' && <><Link2 size={17} /><a href={safeBoardLink(item.source ?? '')} target="_blank" rel="noreferrer">{item.text || item.source} ↗</a></>}
    {item.kind === 'color' && <><div className="mood-color-fill" style={{ background: item.source }} />{!readOnly && <input type="color" aria-label="Цвет карточки" value={item.source}
      onChange={e => onColor(e.target.value)} />}<span>{item.source?.toUpperCase()}</span></>}
    {item.kind === 'board' && <><div className="mood-board-cover" data-count={covers.length} aria-hidden="true">
      {covers.length ? covers.map(cover => <div key={cover.id}><BoardImage item={cover} lazy={grid} /></div>) : <BookOpen size={30} strokeWidth={1.15} />}
      </div>
      <div className="mood-board-title"><span>{board?.name ?? item.text} · {boardCount}</span><button title="Открыть доску" aria-label="Открыть доску" onClick={open}>↗</button></div></>}
    {item.locked && <span className="mood-tile-lock" aria-label="Закреплено">🔒</span>}
    {showAuthor && item.author && <div className="mood-tile-avatar"><MoodAvatar name={item.author} color={item.authorColor} /></div>}
    {selected && !item.locked && !readOnly && !grid && <button className="mood-resize" aria-label="Изменить размер" onPointerDown={e => start(e, item, true)} />}
  </article>;
}

function BoardImage({ item, lazy, onPhotoRatio }: { item: BoardItem; lazy?: boolean; onPhotoRatio?: (ratio: number) => void }) {
  const { crop, source } = item;
  const desktopImage = lazy ? item.desktopImage : undefined;
  const thumbnail = useDesktopThumbnail(desktopImage, 'grid');
  const [preview, setPreview] = useState<string>();
  useEffect(() => {
    let live = true;
    if (crop && source) void boardPhoto(source, crop, lazy ? 320 : 768).then(result => {
      if (live) setPreview(result.source);
    }).catch(() => { if (live) setPreview(undefined); });
    return () => { live = false; };
  }, [crop, source, lazy]);
  const url = desktopImage ? thumbnail : (crop && preview) || source;
  return url ? <img onLoad={onPhotoRatio && (!crop || url === preview) ? event => {
    const { naturalWidth, naturalHeight } = event.currentTarget;
    if (naturalWidth && naturalHeight) onPhotoRatio(naturalWidth / naturalHeight);
  } : undefined} draggable={false} loading={lazy ? 'lazy' : undefined} decoding="async" src={url} alt={photoCaption(item) || 'Фото'} /> : null;
}
