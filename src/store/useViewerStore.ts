import { openDB, type DBSchema } from 'idb';
import { create } from 'zustand';
import { boardPhoto, EMPTY_MOODBOARD, readMoodboard } from '../services/moodboard';
import type { MoodboardDocument } from '../types/moodboard';

type ProjectSummary = { id: string; name: string; updatedAt: number; photoCount: number; thumbnailDataUrl?: string };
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
let lastCover: string | undefined;
let initialize: Promise<void> | undefined;

function serial<T>(action: () => Promise<T>) {
  const next = queue.then(action);
  queue = next.catch(() => {});
  return next;
}
const coverPhoto = (doc: MoodboardDocument) => doc.boards[doc.sets[0]].items.find(item => item.kind === 'photo')?.source;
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

function activate(summary: ProjectSummary, doc: MoodboardDocument, projects: ProjectSummary[]) {
  savedDocument = doc;
  lastCover = coverPhoto(doc);
  savePreference(ACTIVE_KEY, summary.id);
  useViewerStore.setState({ ready: true, activeId: summary.id, moodboard: doc, projects, saveStatus: 'saved' });
}

async function saveActive() {
  clearTimeout(scheduled);
  const { activeId, moodboard, projects } = useViewerStore.getState();
  if (!activeId || savedDocument === moodboard) return;
  const summary = projects.find(project => project.id === activeId);
  if (!summary) return;

  const cover = coverPhoto(moodboard);
  let thumbnail = summary.thumbnailDataUrl;
  if (cover !== lastCover) {
    thumbnail = cover ? await boardPhoto(cover, undefined, 480).then(result => result.source).catch(() => undefined) : undefined;
  }
  const updated = {
    ...summary, updatedAt: Date.now(), thumbnailDataUrl: thumbnail,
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
  createProject: (name, initialDocument) => serial(async () => {
    await flushEdits();
    const summary: ProjectSummary = { id: crypto.randomUUID(), name: name.trim().slice(0, 80) || 'Новый проект', updatedAt: Date.now(), photoCount: 0 };
    const doc = initialDocument ?? structuredClone(EMPTY_MOODBOARD);
    summary.photoCount = Object.values(doc.boards).reduce((count, board) =>
      count + board.items.filter(item => item.kind === 'photo').length, 0);
    const cover = coverPhoto(doc);
    if (cover) summary.thumbnailDataUrl = await boardPhoto(cover, undefined, 480).then(result => result.source).catch(() => undefined);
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
      await useViewerStore.getState().createProject('Проект 1');
      return;
    }
    const requested = new URLSearchParams(location.search).get('projectId') ?? readPreference<string | null>(ACTIVE_KEY, null);
    await useViewerStore.getState().openProject(projects.find(project => project.id === requested)?.id ?? projects[0].id);
  })();
}
