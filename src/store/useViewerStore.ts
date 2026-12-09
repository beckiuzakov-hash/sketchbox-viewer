import type { CoverSettings } from '../types/cover';
import { openDB, type DBSchema } from 'idb';
import { create } from 'zustand';
import { packBoardPhotos } from '../components/moodboard/photoLayout';
import { boardPhoto, EMPTY_MOODBOARD, readMoodboard } from '../services/moodboard';
import type { BoardItem, MoodboardDocument } from '../types/moodboard';

type ProjectSummary = { id: string; name: string; createdAt?: number; updatedAt: number; photoCount: number; assetCount?: number; coverPhotoId?: string; coverSettings?: CoverSettings; thumbnailDataUrl?: string };
type Profile = { id: string; name: string };
type SaveStatus = 'saved' | 'saving' | 'error';
interface ViewerDatabase extends DBSchema {
  projects: { key: string; value: ProjectSummary };
  documents: { key: string; value: MoodboardDocument };
}
interface ViewerState {
  ready: boolean;
  activeId: string | null;
  projects: ProjectSummary[];
  moodboard: MoodboardDocument;
  profile: Profile;
  saveStatus: SaveStatus;
  notice: string;
  notify: (notice: string) => void;
  setProfileName: (name: string) => void;
  openProject: (id: string) => Promise<void>;
  renameProject: (id: string, name: string) => Promise<void>;
  deleteProject: (id: string) => Promise<void>;
  createProject: (name: string, initialDocument?: MoodboardDocument) => Promise<void>;
}

function readPreference<T>(name: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(name) ?? 'null') ?? fallback; }
  catch { return fallback; }
}
function savePreference(name: string, value: unknown) {
  try { localStorage.setItem(name, JSON.stringify(value)); } catch { /* Preferences stay in memory. */ }
}

const ACTIVE_KEY = 'sketchbox.viewer.active';
const PROFILE_KEY = 'sketchbox.viewer.profile';
const PROFILES_KEY = 'sketchbox.viewer.profiles';
const defaultProfile = { id: 'local', name: 'Вы' };
const database = openDB<ViewerDatabase>('sketchbox-viewer', 1, {
  upgrade(db) {
    db.createObjectStore('projects', { keyPath: 'id' });
    db.createObjectStore('documents');
  },
});
let queue: Promise<unknown> = Promise.resolve();
let scheduled: ReturnType<typeof setTimeout> | undefined;
let savedDocument: MoodboardDocument | undefined;
let lastCover: BoardItem | undefined;
let initialize: Promise<void> | undefined;

function serial<T>(action: () => Promise<T>) {
  const next = queue.then(action);
  queue = next.catch(() => {});
  return next;
}
const eligibleCover = (item: BoardItem) => item.kind === 'photo' && Boolean(item.source);
const coverPhotos = (doc: MoodboardDocument) =>
  Object.values(doc.boards).flatMap(board => board.items.filter(eligibleCover));
function coverPhoto(doc: MoodboardDocument, id?: string) {
  return (id ? coverPhotos(doc).find(item => item.id === id) : undefined)
    ?? doc.boards[doc.sets[0]]?.items.find(eligibleCover)
    ?? coverPhotos(doc)[0];
}

export async function coverThumbnail(photo?: BoardItem) {
  return photo?.source ? boardPhoto(photo.source, photo.crop, 1024)
    .then(result => result.source).catch(() => undefined) : undefined;
}

async function projectDocument(id: string) {
  const state = useViewerStore.getState();
  return state.activeId === id ? state.moodboard : readMoodboard(await (await database).get('documents', id));
}

export async function getProjectCoverOptions(id: string) {
  const doc = await projectDocument(id);
  return {
    photos: doc ? coverPhotos(doc) : [],
    selected: useViewerStore.getState().projects.find(project => project.id === id)?.coverPhotoId,
  };
}

export function setProjectCover(id: string, photoId?: string, settings?: CoverSettings) {
  return serial(async () => {
    const summary = useViewerStore.getState().projects.find(project => project.id === id);
    const doc = summary && await projectDocument(id);
    if (!summary || !doc) throw new Error('Проект не найден.');
    const photo = coverPhoto(doc, photoId);
    if (photoId && photo?.id !== photoId) throw new Error('Фото не найдено.');
    const thumbnailDataUrl = await coverThumbnail(photo);
    if (photoId && !thumbnailDataUrl) throw new Error('Не удалось прочитать фото.');
    const updated = { ...summary, coverPhotoId: photoId, thumbnailDataUrl, coverSettings: settings ?? summary.coverSettings };
    await (await database).put('projects', updated);
    if (useViewerStore.getState().activeId === id) lastCover = photo;
    useViewerStore.setState(state => ({ projects: state.projects.map(project => project.id === id ? updated : project) }));
  });
}

const countAssets = (doc: MoodboardDocument) => Object.values(doc.boards).reduce((count, board) => count + board.items.length, 0);
function ordered(projects: ProjectSummary[]) { return [...projects].sort((a, b) => b.updatedAt - a.updatedAt); }

async function writeProject(summary: ProjectSummary, document: MoodboardDocument) {
  const db = await database;
  const transaction = db.transaction(['projects', 'documents'], 'readwrite');
  await Promise.all([
    transaction.objectStore('projects').put(summary),
    transaction.objectStore('documents').put(document, summary.id),
    transaction.done,
  ]);
}

export function importProjectClip(projectId: string, boardId: string | null, photo: BoardItem) {
  return serial(async () => {
    const state = useViewerStore.getState();
    const summary = state.projects.find(project => project.id === projectId);
    if (!summary) throw new Error('Проект не найден.');
    const active = state.activeId === projectId;
    const doc = active ? state.moodboard : readMoodboard(await (await database).get('documents', projectId));
    if (!doc) throw new Error('Проект не найден.');
    const board = (boardId && doc.boards[boardId]) || doc.boards[doc.sets[0]];
    if (board.items.some(item => item.id === photo.id)) return;
    const items = packBoardPhotos([...board.items, photo], new Set([photo.id]), { x: 34, y: 40 }, 4);
    const next = { ...doc, boards: { ...doc.boards, [board.id]: { ...board, items } } };
    if (active) {
      useViewerStore.setState({ moodboard: next });
      await saveActive();
    } else {
      const updated = { ...summary, updatedAt: Date.now(), photoCount: summary.photoCount + 1, assetCount: countAssets(next),
        thumbnailDataUrl: summary.thumbnailDataUrl || await coverThumbnail(coverPhoto(next, summary.coverPhotoId)) };
      await writeProject(updated, next);
      useViewerStore.setState(current => ({
        projects: ordered(current.projects.map(project => project.id === projectId ? updated : project)),
      }));
    }
  });
}

function activate(summary: ProjectSummary, doc: MoodboardDocument, projects: ProjectSummary[]) {
  savedDocument = doc;
  lastCover = coverPhoto(doc, summary.coverPhotoId);
  savePreference(ACTIVE_KEY, summary.id);
  useViewerStore.setState({ ready: true, activeId: summary.id, moodboard: doc, projects, saveStatus: 'saved' });
}

async function saveActive() {
  clearTimeout(scheduled);
  const { activeId, moodboard, projects } = useViewerStore.getState();
  if (!activeId || savedDocument === moodboard) return;
  const summary = projects.find(project => project.id === activeId);
  if (!summary) return;

  const cover = coverPhoto(moodboard, summary.coverPhotoId);
  let thumbnail = summary.thumbnailDataUrl;
  if (cover?.source !== lastCover?.source || cover?.crop !== lastCover?.crop || cover?.id !== lastCover?.id) {
    thumbnail = await coverThumbnail(cover);
  }
  const updated = {
    ...summary, updatedAt: Date.now(), thumbnailDataUrl: thumbnail,
    coverPhotoId: cover?.id === summary.coverPhotoId ? summary.coverPhotoId : undefined,
    assetCount: countAssets(moodboard),
    photoCount: Object.values(moodboard.boards).reduce((count, board) => count + board.items.filter(item => item.kind === 'photo').length, 0),
  };
  await writeProject(updated, moodboard);
  savedDocument = moodboard;
  lastCover = cover;
  useViewerStore.setState(state => ({
    saveStatus: state.moodboard === moodboard ? 'saved' : 'saving',
    projects: ordered(state.projects.map(project => project.id === activeId ? updated : project)),
  }));
  if (useViewerStore.getState().moodboard !== moodboard) scheduleSave();
}

async function flushEdits() {
  while (useViewerStore.getState().activeId && savedDocument !== useViewerStore.getState().moodboard) {
    await saveActive();
  }
}

function scheduleSave() {
  clearTimeout(scheduled);
  scheduled = setTimeout(() => {
    void serial(saveActive).catch(() => useViewerStore.setState({
      saveStatus: 'error', notice: 'Не удалось сохранить проект. Проверьте свободное место в браузере.',
    }));
  }, 250);
}

export const useViewerStore = create<ViewerState>((set, get) => ({
  ready: false, activeId: null, projects: [], moodboard: EMPTY_MOODBOARD,
  profile: readPreference(PROFILE_KEY, defaultProfile), saveStatus: 'saved', notice: '',
  notify: notice => set({ notice }),
  setProfileName: input => {
    const name = input.trim().slice(0, 80);
    if (!name) return;
    const profiles = readPreference<Profile[]>(PROFILES_KEY, [defaultProfile]);
    const existing = profiles.find(profile => profile.name.toLocaleLowerCase() === name.toLocaleLowerCase());
    const profile = existing ?? { id: crypto.randomUUID(), name };
    if (!existing) savePreference(PROFILES_KEY, [...profiles, profile]);
    savePreference(PROFILE_KEY, profile);
    set({ profile });
  },
  openProject: id => serial(async () => {
    if (get().activeId === id) return;
    await flushEdits();
    const projects = get().projects;
    const summary = projects.find(project => project.id === id);
    const db = await database;
    const doc = readMoodboard(await db.get('documents', id));
    if (!summary || !doc) throw new Error('Проект не найден.');
    activate(summary, doc, projects);
  }),
  renameProject: (id, input) => serial(async () => {
    const name = input.trim().slice(0, 80);
    const summary = get().projects.find(project => project.id === id);
    if (!name || !summary || summary.name === name) return;
    const updated = { ...summary, name };
    await (await database).put('projects', updated);
    set(state => ({ projects: state.projects.map(project => project.id === id ? updated : project) }));
  }),
  deleteProject: id => serial(async () => {
    if (!get().projects.some(project => project.id === id)) return;
    const db = await database;
    const transaction = db.transaction(['projects', 'documents'], 'readwrite');
    await Promise.all([
      transaction.objectStore('projects').delete(id),
      transaction.objectStore('documents').delete(id),
      transaction.done,
    ]);
    const projects = get().projects.filter(project => project.id !== id);
    if (get().activeId !== id) {
      set({ projects });
      return;
    }
    clearTimeout(scheduled);
    savedDocument = undefined;
    lastCover = undefined;
    savePreference(ACTIVE_KEY, null);
    const url = new URL(location.href);
    for (const key of ['projectId', 'board', 'mood']) url.searchParams.delete(key);
    history.replaceState(history.state, '', url);
    set({ projects, activeId: null, moodboard: EMPTY_MOODBOARD, saveStatus: 'saved' });
  }),
  createProject: (name, initialDocument) => serial(async () => {
    await flushEdits();
    const createdAt = Date.now();
    const summary: ProjectSummary = { id: crypto.randomUUID(), createdAt, name: name.trim().slice(0, 80) || 'Новый проект', updatedAt: createdAt, photoCount: 0 };
    const doc = initialDocument ?? structuredClone(EMPTY_MOODBOARD);
    summary.assetCount = countAssets(doc);
    summary.photoCount = Object.values(doc.boards).reduce((count, board) =>
      count + board.items.filter(item => item.kind === 'photo').length, 0);
    const cover = coverPhoto(doc);
    if (cover) summary.thumbnailDataUrl = await coverThumbnail(cover);
    await writeProject(summary, doc);
    activate(summary, doc, ordered([...get().projects, summary]));
  }),
}));

useViewerStore.subscribe((state, previous) => {
  if (state.activeId && state.activeId === previous.activeId && state.moodboard !== previous.moodboard) {
    if (state.saveStatus !== 'saving') useViewerStore.setState({ saveStatus: 'saving' });
    scheduleSave();
  }
});
window.addEventListener('pagehide', () => { void serial(saveActive).catch(() => {}); });

export function startViewer() {
  return initialize ??= (async () => {
    const db = await database;
    const projects = ordered(await db.getAll('projects'));
    useViewerStore.setState({ projects });
    if (!projects.length) {
      useViewerStore.setState({ ready: true });
      return;
    }
    const requested = new URLSearchParams(location.search).get('projectId') ?? readPreference<string | null>(ACTIVE_KEY, null);
    await useViewerStore.getState().openProject(projects.find(project => project.id === requested)?.id ?? projects[0].id);
    // Backfill legacy summaries one project at a time without delaying the Home screen.
    void (async () => {
      for (const project of projects.filter(entry => entry.assetCount === undefined)) {
        await new Promise<void>(resolve => window.setTimeout(resolve, 0));
        await serial(async () => {
          const state = useViewerStore.getState();
          const summary = state.projects.find(entry => entry.id === project.id);
          if (!summary || summary.assetCount !== undefined) return;
          const doc = state.activeId === project.id ? state.moodboard : readMoodboard(await db.get('documents', project.id));
          if (!doc) return;
          const updated = { ...summary, assetCount: countAssets(doc) };
          await db.put('projects', updated);
          useViewerStore.setState(current => ({ projects: current.projects.map(entry => entry.id === project.id ? updated : entry) }));
        }).catch(() => {});
      }
    })();
  })();
}
