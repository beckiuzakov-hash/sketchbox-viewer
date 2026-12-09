import type { CoverSettings } from './types/cover';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { FolderOpen, X } from 'lucide-react';
import { convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { listen } from '@tauri-apps/api/event';
import { useDesktopControls } from './components/DesktopControls';
import { pickDesktopFolder, readDesktopFolder } from './services/desktopFolder';
import { importProjectClip, startViewer, useViewerStore } from './store/useViewerStore';
import { directoryFromFiles, droppedDirectory, pickDirectory, readFolder, type FolderSession } from './services/folderSession';
import './viewer.css';
import { droppedFile, hasExternalImage, importDroppedImages, readImageDrop, type AddedImage, type ClipTarget } from './services/clipping';
import { uploadBoardPhoto } from './services/moodboard';
import { loadPreferences } from './components/moodboard/moodboardPreferences';
import { createNoirSplash } from './sketchbox-noir-04.js';
import { MoodboardWorkspace } from './components/moodboard/MoodboardWorkspace';
import type { CoverEntry } from './components/moodboard/EditorialIndex';

const desktop = isTauri();
const lastFolderKey = 'sketchbox-viewer:last-desktop-folder';
const recentFolderKey = 'sketchbox-viewer:recent-desktop-folders';
const recentFolderLimit = 12;
type FolderSummary = { name: string; count: number; image?: string };
type DesktopRecent = FolderSummary & { path: string };
type BrowserDirectory = NonNullable<Awaited<ReturnType<typeof pickDirectory>>>;

function summarizeFolder(session: FolderSession): FolderSummary {
  let count = 0;
  let image: string | undefined;
  for (const page of Object.values(session.document.boards)) {
    for (const item of page.items) {
      if (item.kind !== 'photo') continue;
      count++;
      if (item.desktopImage) image ??= item.source;
    }
  }
  return { name: session.name, count, image };
}

function readRecentDesktopFolders(): DesktopRecent[] {
  try {
    const recent: unknown = JSON.parse(localStorage.getItem(recentFolderKey) ?? '[]');
    if (Array.isArray(recent)) return recent.filter((item): item is DesktopRecent =>
      item && typeof item.path === 'string' && typeof item.name === 'string' &&
      Number.isSafeInteger(item.count) && (item.image === undefined || typeof item.image === 'string')
    ).slice(0, recentFolderLimit);
  } catch { /* Storage may be unavailable. */ }
  return [];
}

function lastDesktopFolder() {
  try { return localStorage.getItem(lastFolderKey); }
  catch { return null; }
}

const animateStartup = loadPreferences().visual.noir && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function StartupPresentation({ finish, notify }: {
  finish: (finished: boolean) => void;
  notify: (message: string) => void;
}) {
  const overlay = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const overlayEl = overlay.current;
    let active = true;
    let fade: Animation | undefined;
    let splash: ReturnType<typeof createNoirSplash> | undefined;
    try {
      if (overlayEl) splash = createNoirSplash(overlayEl);
    } catch (error) {
      console.error('Could not initialize the Noir splash.', error);
    }

    const launch = async () => {
      if (desktop) {
        try {
          await getCurrentWindow().show();
        } catch {
          if (active) {
            notify('Не удалось показать окно приложения.');
            finish(true);
          }
          return;
        }
      }
      if (!active) return;
      try {
        await splash?.play();
        if (!active) return;
        if (splash && overlayEl && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          fade = overlayEl.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, fill: 'forwards' });
          await fade.finished;
        }
      } catch (error) {
        if (active) console.error('Could not play the Noir splash.', error);
      }
      if (active) finish(true);
    };

    void launch();
    return () => {
      active = false;
      fade?.cancel();
      splash?.dispose();
    };
  }, [finish, notify]);

  return animateStartup ? <div ref={overlay} className="viewer-noir-splash" aria-hidden="true" /> : null;
}

function Viewer() {
  const ready = useViewerStore(state => state.ready);
  const activeId = useViewerStore(state => state.activeId);
  const projects = useViewerStore(state => state.projects);
  const notice = useViewerStore(state => state.notice);
  const notify = useViewerStore(state => state.notify);
  const desktopControls = useDesktopControls(desktop, notify);
  const [folder, setFolder] = useState<FolderSession>();
  const [restoringFolder, setRestoringFolder] = useState(desktop);
  const [splashFinished, setSplashFinished] = useState(false);
  const initialViewReady = ready && !restoringFolder;

  const [fallback, setFallback] = useState(false);
  const [fileDrag, setFileDrag] = useState(false);
  const [clipTarget, setClipTarget] = useState<ClipTarget>();
  const [desktopRecents, setDesktopRecents] = useState(() => desktop ? readRecentDesktopFolders() : []);
  const [browserRecents, setBrowserRecents] = useState<(FolderSummary & { id: string; directory: BrowserDirectory })[]>([]);
  const directoryInput = useRef<HTMLInputElement | null>(null);
  const request = useRef<AbortController>();
  const current = useRef<FolderSession>();
  const targetSync = useRef<Promise<unknown>>(Promise.resolve());
  const browserImports = useRef<Promise<unknown>>(Promise.resolve());
  const updateFolder = useCallback((next?: FolderSession) => {
    if (next?.id !== current.current?.id) current.current?.release();
    current.current = next;
    setFolder(next);
  }, []);

  const trashFolderPhotos = useCallback(async (sessionId: string, paths: string[]) => {
    const session = current.current;
    if (!desktop || !session?.rootPath || session.id !== sessionId) return [];
    const available = new Set(Object.values(session.document.boards).flatMap(board =>
      board.items.flatMap(item => item.desktopImage ? [item.desktopImage.path] : [])));
    const requested = paths.filter(path => available.has(path));
    if (!requested.length) return [];
    const removed = await invoke<string[]>('move_files_to_trash', { paths: requested });
    const latest = current.current;
    if (latest?.id === sessionId && removed.length) {
      const deleted = new Set(removed);
      const boards = { ...latest.document.boards };
      for (const [id, board] of Object.entries(boards)) {
        const items = board.items.filter(item => !item.desktopImage || !deleted.has(item.desktopImage.path));
        if (items.length !== board.items.length) boards[id] = { ...board, items };
      }
      const next = { ...latest, document: { ...latest.document, boards } };
      updateFolder(next);
      const summary = summarizeFolder(next);
      setDesktopRecents(previous => previous.map(entry => entry.path === latest.rootPath ? { ...entry, ...summary } : entry));
    }
    return removed;
  }, [updateFolder]);

  const openDesktopFolder = useCallback(async (path?: string) => {
    request.current?.abort();
    const operation = new AbortController();
    request.current = operation;
    notify('');
    try {
      const selected = path ?? await pickDesktopFolder();
      if (!selected || operation.signal.aborted) return;
      const next = await readDesktopFolder(selected, operation.signal);
      if (!operation.signal.aborted) {
        updateFolder(next);
        const recent = { ...summarizeFolder(next), path: next.rootPath };
        setDesktopRecents(previous => [recent, ...previous.filter(entry => entry.path !== recent.path)].slice(0, recentFolderLimit));
        try { localStorage.setItem(lastFolderKey, next.rootPath); }
        catch { /* Storage may be unavailable; the folder is still open. */ }
      }
    } catch {
      if (!operation.signal.aborted) notify('Не удалось открыть папку или изображение.');
    }
  }, [notify, updateFolder]);

  const openFolder = useCallback(async (
    pick: () => Promise<Awaited<ReturnType<typeof pickDirectory>>> | undefined,
    fromPicker = false,
  ) => {
    request.current?.abort();
    const operation = new AbortController();
    request.current = operation;
    notify('');
    setFallback(false);
    try {
      const pending = pick();
      if (!pending && fromPicker) {
        directoryInput.current?.click();
        return;
      }
      const directory = await pending;
      if (!directory || operation.signal.aborted) return;
      const next = await readFolder(directory, operation.signal, updateFolder);
      if (operation.signal.aborted) {
        if (current.current?.id !== next.id) next.release();
        return;
      }
      updateFolder(next);
      const recent = { ...summarizeFolder(next), id: next.id, directory };
      setBrowserRecents(previous => [recent, ...previous.filter(entry => entry.directory !== directory)].slice(0, recentFolderLimit));
    } catch (error) {
      if (operation.signal.aborted) return;
      const name = error instanceof DOMException ? error.name : '';
      if (fromPicker && ['SecurityError', 'NotAllowedError', 'AbortError'].includes(name)) {
        notify('Для системной папки выберите подпапку или перетащите папку прямо в окно');
        setFallback(true);
      } else {
        notify('Не удалось прочитать папку. Попробуйте выбрать подпапку.');
      }
    }
  }, [notify, updateFolder]);

  useEffect(() => {
    if (!desktop || !desktopRecents.length) return;
    try { localStorage.setItem(recentFolderKey, JSON.stringify(desktopRecents)); }
    catch { /* Recent folders remain available for this session. */ }
  }, [desktopRecents]);

  useEffect(() => {
    if (desktop) {
      let active = true;
      void (async () => {
        const launchPath = await invoke<string | null>('launch_image_path').catch(() => null);
        if (!active) return;
        const path = launchPath || lastDesktopFolder();
        if (path && !request.current) await openDesktopFolder(path);
        if (active) setRestoringFolder(false);
      })();
      return () => {
        active = false;
        request.current?.abort();
      };
    }
  }, [openDesktopFolder]);

  const syncClipTargets = useCallback(() => {
    const isProject = clipTarget?.id.startsWith('project:');
    const targets = {
      activeFolder: !isProject && folder?.rootPath ? clipTarget?.id : null,
      activeProject: isProject ? clipTarget?.id : null,
      activeBoard: isProject ? clipTarget?.boardId : null,
      projects: projects.map(({ id, name }) => ({ id: 'project:' + id, name })),
      recentFolders: desktopRecents.map(({ path, name }) => ({ id: path, name })),
    };
    const pending = targetSync.current.then(() => invoke('sync_clip_targets', { targets }));
    targetSync.current = pending.catch(() => {});
    return pending;
  }, [clipTarget, desktopRecents, folder?.rootPath, projects]);

  useEffect(() => {
    if (desktop) void syncClipTargets().catch(() => notify('Не удалось обновить места сохранения.'));
  }, [notify, syncClipTargets]);

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    const listener = listen<AddedImage>('sketchbox://file-added', ({ payload }) => {
      if (!active) return;
      if (payload.projectId) {
        const projectId = payload.projectId;
        const extension = payload.name.split('.').at(-1);
        void invoke<ArrayBuffer>('read_project_clip', { projectId, fileName: payload.name }).then(async bytes => {
          const file = new Blob([bytes], { type: 'image/' + (extension === 'jpg' ? 'jpeg' : extension) });
          const { source, ratio } = await uploadBoardPhoto(file, loadPreferences().optimize);
          const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload.path));
          const id = 'clip-' + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
          return importProjectClip(projectId, payload.boardId, {
            id, kind: 'photo', source, sourceName: payload.name.slice(0, 180),
            x: 34, y: 40, width: 220, height: 220 / ratio, photoAspect: ratio, text: '', addedAt: payload.modifiedAt,
          });
        }).catch(() => notify('Файл сохранён на диске, но добавить его в проект не удалось.'));
        return;
      }
      const session = current.current;
      const board = session?.document.boards[payload.target];
      if (!session || !board || board.items.some(item => item.id === payload.path)) return;
      const item = {
        id: payload.path, kind: 'photo' as const, source: convertFileSrc(payload.path), sourceName: payload.name.slice(0, 180),
        desktopImage: { path: payload.path, modified: payload.modifiedAt },
        x: 0, y: 0, width: 220, height: 165, text: '', addedAt: payload.modifiedAt,
      };
      updateFolder({ ...session, document: { ...session.document, boards: {
        ...session.document.boards, [board.id]: { ...board, items: [...board.items, item] },
      } } });
    });
    void listener.catch(() => notify('Не удалось подключить обновление после импорта.'));
    return () => {
      active = false;
      void listener.then(unlisten => unlisten(), () => {});
    };
  }, [notify, updateFolder]);

  useEffect(() => {
    function clearFileDrag() { setFileDrag(false); }
    function dragOver(event: DragEvent) {
      const transfer = event.dataTransfer;
      if (!transfer || !hasExternalImage(transfer)) return;
      event.preventDefault();
      if (!initialViewReady) return;
      transfer.dropEffect = 'copy';
      setFileDrag(true);
    }
    function dragLeave(event: DragEvent) {
      if (!event.relatedTarget) clearFileDrag();
    }
    function drop(event: DragEvent) {
      const transfer = event.dataTransfer;
      if (!transfer || !hasExternalImage(transfer)) return;
      event.preventDefault();
      event.stopPropagation();
      clearFileDrag();
      if (!initialViewReady) return;

      const destination = clipTarget;
      const session = current.current;
      if (!destination) {
        if (session) return;
        const directory = transfer.types.includes('Files') ? droppedDirectory(transfer) : undefined;
        if (directory) {
          void openFolder(() => directory);
        } else {
          const { urls } = readImageDrop(transfer);
          if (!urls.length) return;
          void openFolder(async () => {
            const results = await Promise.allSettled(urls.map(droppedFile));
            const files = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
            if (!files.length) throw new Error('No images found');
            return directoryFromFiles(files);
          });
        }
        return;
      }

      const images = readImageDrop(transfer);
      const total = images.files.length + images.urls.length;
      if (!total) {
        notify('Перетащите изображения, чтобы добавить их в открытый раздел.');
        return;
      }
      const projectId = destination.id.startsWith('project:') ? destination.id.slice('project:'.length) : null;
      function report({ saved, failed }: { saved: number; failed: number }) {
        if (failed) notify(saved ? 'Не удалось сохранить некоторые фото.' : 'Не удалось сохранить фото.');
      }

      if (desktop && (projectId || session?.rootPath)) {
        void syncClipTargets().then(() => importDroppedImages(images, destination)).then(report)
          .catch(() => notify('Не удалось сохранить фото.'));
        return;
      }

      const ownedBoardId = destination.boardId;
      const importLocal = async () => {
        const imports = await Promise.allSettled(images.urls.map(droppedFile));
        const files = [...images.files, ...imports.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])];
        let saved = 0;
        for (const file of files) {
          try {
            if (projectId) {
              const { source, ratio } = await uploadBoardPhoto(file, loadPreferences().optimize);
              await importProjectClip(projectId, ownedBoardId ?? null, {
                id: crypto.randomUUID(), kind: 'photo', source, sourceName: file.name.slice(0, 180),
                x: 34, y: 40, width: 220, height: 220 / ratio, photoAspect: ratio, text: '', addedAt: Date.now(),
              });
            } else {
              if (!session?.importPhoto || !ownedBoardId || current.current?.id !== session.id) break;
              const item = await session.importPhoto(ownedBoardId, file);
              const currentSession = current.current;
              const board = currentSession?.document.boards[ownedBoardId];
              if (!board || currentSession?.id !== session.id) break;
              updateFolder({ ...currentSession, document: { ...currentSession.document, boards: {
                ...currentSession.document.boards, [board.id]: { ...board, items: [...board.items, item] },
              } } });
            }
            saved++;
          } catch { /* Continue importing the other images. */ }
        }
        report({ saved, failed: total - saved });
      };
      browserImports.current = browserImports.current.then(importLocal).catch(() => notify('Не удалось сохранить фото.'));
    }
    window.addEventListener('dragover', dragOver, true);
    window.addEventListener('dragleave', dragLeave, true);
    window.addEventListener('blur', clearFileDrag);
    window.addEventListener('drop', drop, true);
    return () => {
      window.removeEventListener('dragover', dragOver, true);
      window.removeEventListener('dragleave', dragLeave, true);
      window.removeEventListener('blur', clearFileDrag);
      window.removeEventListener('drop', drop, true);
    };
  }, [clipTarget, initialViewReady, notify, openFolder, syncClipTargets, updateFolder]);

  useEffect(() => {
    void startViewer().catch(() => notify('Хранилище проектов недоступно. Разрешите IndexedDB и обновите страницу.'));
  }, [notify]);
  const [folderCovers, setFolderCovers] = useState<Record<string, { photoId?: string; settings: CoverSettings; browserImage?: string }>>(() => {
    try { return JSON.parse(localStorage.getItem('sketchbox.folder-covers') ?? '{}') ?? {}; }
    catch { return {}; }
  });
  function folderCover(folder: FolderSummary, id: string, reopen: () => void, directory?: BrowserDirectory): CoverEntry {
    const saved = folderCovers[id];
    return {
      id: 'folder:' + id, title: folder.name, kind: 'folder', count: folder.count,
      image: saved?.photoId && desktop ? convertFileSrc(saved.photoId) : saved?.browserImage ?? folder.image,
      fallbackImage: folder.image, settings: saved?.settings, reopen,
      loadFolderPhotos: async (signal) => {
        const session = desktop ? await readDesktopFolder(id, signal)
          : directory ? await readFolder(directory, signal, () => {}) : undefined;
        if (!session) return { photos: [] };
        return {
          photos: Object.values(session.document.boards).flatMap(board => board.items.filter(item => item.kind === 'photo')),
          selected: saved?.photoId,
          release: session.release,
        };
      },
      saveFolderCover: async (photoId, settings, browserImage) => {
        const next = { ...folderCovers, [id]: { photoId, settings, browserImage } };
        if (desktop) localStorage.setItem('sketchbox.folder-covers', JSON.stringify(next));
        setFolderCovers(next);
      },
    };
  }
  const recentFolders = desktop
    ? desktopRecents.map(entry => folderCover(entry, entry.path, () => void openDesktopFolder(entry.path)))
    : browserRecents.map(entry => folderCover(entry, entry.id, () => void openFolder(() => Promise.resolve(entry.directory)), entry.directory));
  return <>
    <input ref={node => { directoryInput.current = node; node?.setAttribute('webkitdirectory', ''); }}
      type="file" multiple hidden onChange={event => {
        const selected = directoryFromFiles([...event.currentTarget.files ?? []]);
        event.currentTarget.value = '';
        if (selected) void openFolder(() => Promise.resolve(selected));
      }} />
    {initialViewReady ? <MoodboardWorkspace key={folder?.id ?? activeId} folder={folder} recentFolders={recentFolders}
      openFolder={() => void (desktop ? openDesktopFolder() : openFolder(pickDirectory, true))}
      appSettings={desktopControls.settings} onClipTargetChange={setClipTarget} trashFolderPhotos={trashFolderPhotos}
      closeFolder={() => { request.current?.abort(); updateFolder(); }} /> : <main className="viewer-start" aria-live="polite">
      <h1>SketchBox Viewer</h1><p>{notice || (restoringFolder ? 'Открываем папку…' : 'Открываем проекты…')}</p>
    </main>}
    {!splashFinished && (animateStartup || initialViewReady) && <StartupPresentation finish={setSplashFinished} notify={notify} />}
    {desktopControls.banner}
    {fileDrag && <div className="viewer-file-drag" aria-hidden="true">
      {clipTarget && <span>Сохранить в «{clipTarget.name}»</span>}
    </div>}
    {ready && notice && <div className="viewer-notice" role="alert">
      {notice}{fallback && <button type="button" className="viewer-directory-fallback" onClick={() => directoryInput.current?.click()}><FolderOpen size={16} /> Выбрать папку</button>}<button type="button" aria-label="Закрыть уведомление" onClick={() => notify('')}><X size={16} /></button>
    </div>}
  </>;
}
createRoot(document.getElementById('root')!).render(<Viewer />);
