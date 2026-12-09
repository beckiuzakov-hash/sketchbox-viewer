import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { FolderOpen, X } from 'lucide-react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { useDesktopControls } from './components/DesktopControls';
import { pickDesktopFolder, readDesktopFolder } from './services/desktopFolder';
import { startViewer, useViewerStore } from './store/useViewerStore';
import { directoryFromFiles, droppedDirectory, pickDirectory, readFolder, type FolderSession } from './services/folderSession';
import './viewer.css';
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

function StartupSplash({ finish, notify }: {
  finish: (finished: boolean) => void;
  notify: (message: string) => void;
}) {
  const overlay = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const overlayEl = overlay.current;
    if (!overlayEl) return;
    let active = true;
    let fade: Animation | undefined;
    let splash: ReturnType<typeof createNoirSplash> | undefined;
    try {
      splash = createNoirSplash(overlayEl);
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
        if (splash && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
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

  return <div ref={overlay} className="viewer-noir-splash" aria-hidden="true" />;
}

function Viewer() {
  const ready = useViewerStore(state => state.ready);
  const activeId = useViewerStore(state => state.activeId);
  const notice = useViewerStore(state => state.notice);
  const notify = useViewerStore(state => state.notify);
  const desktopControls = useDesktopControls(desktop, notify);
  const [folder, setFolder] = useState<FolderSession>();
  const [restoringFolder, setRestoringFolder] = useState(desktop);
  const [splashFinished, setSplashFinished] = useState(false);
  const initialViewReady = ready && !restoringFolder;

  const [fallback, setFallback] = useState(false);
  const [fileDrag, setFileDrag] = useState(false);
  const [desktopRecents, setDesktopRecents] = useState(() => desktop ? readRecentDesktopFolders() : []);
  const [browserRecents, setBrowserRecents] = useState<(FolderSummary & { id: string; directory: BrowserDirectory })[]>([]);
  const directoryInput = useRef<HTMLInputElement | null>(null);
  const request = useRef<AbortController>();
  const current = useRef<FolderSession>();
  const updateFolder = useCallback((next?: FolderSession) => {
    if (next?.id !== current.current?.id) current.current?.release();
    current.current = next;
    setFolder(next);
  }, []);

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
      let unlisten: (() => void) | undefined;
      void getCurrentWebview().onDragDropEvent(({ payload }) => {
        if (!active) return;
        setFileDrag(payload.type === 'enter' || payload.type === 'over');
        if (payload.type === 'drop' && payload.paths[0]) {
          void openDesktopFolder(payload.paths[0]);
        }
      }).then(stop => {
        if (active) unlisten = stop;
        else stop();
      }).catch(() => {
        if (active) notify('Перетаскивание файлов недоступно.');
      });
      void (async () => {
        const launchPath = await invoke<string | null>('launch_image_path').catch(() => null);
        if (!active) return;
        const path = launchPath || lastDesktopFolder();
        if (path && !request.current) await openDesktopFolder(path);
        if (active) setRestoringFolder(false);
      })();
      return () => {
        active = false;
        unlisten?.();
        request.current?.abort();
      };
    }
    function dragOver(event: DragEvent) {
      if (!event.dataTransfer?.types.includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      setFileDrag(true);
    }
    function dragLeave(event: DragEvent) {
      if (!event.relatedTarget) clearFileDrag();
    }
    function clearFileDrag() {
      setFileDrag(false);
    }
    function drop(event: DragEvent) {
      const transfer = event.dataTransfer;
      if (!transfer?.types.includes('Files')) return;
      event.preventDefault();
      clearFileDrag();
      const directory = droppedDirectory(transfer);
      if (!directory) return;
      event.stopPropagation();
      void openFolder(() => directory);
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
      request.current?.abort();
      current.current?.release();
    };
  }, [notify, openDesktopFolder, openFolder]);
  useEffect(() => {
    void startViewer().catch(() => notify('Хранилище проектов недоступно. Разрешите IndexedDB и обновите страницу.'));
  }, [notify]);
  function folderCover(folder: FolderSummary, id: string, reopen: () => void): CoverEntry {
    return {
      id: 'folder:' + id, title: folder.name, subtitle: 'Папка · ' + folder.count.toLocaleString('ru') + ' фото',
      image: folder.image, reopen,
    };
  }
  const recentFolders = desktop
    ? desktopRecents.map(entry => folderCover(entry, entry.path, () => void openDesktopFolder(entry.path)))
    : browserRecents.map(entry => folderCover(entry, entry.id, () => void openFolder(() => Promise.resolve(entry.directory))));
  return <>
    <input ref={node => { directoryInput.current = node; node?.setAttribute('webkitdirectory', ''); }}
      type="file" multiple hidden onChange={event => {
        const selected = directoryFromFiles([...event.currentTarget.files ?? []]);
        event.currentTarget.value = '';
        if (selected) void openFolder(() => Promise.resolve(selected));
      }} />
    {initialViewReady ? <MoodboardWorkspace key={folder?.id ?? activeId} folder={folder} recentFolders={recentFolders}
      openFolder={() => void (desktop ? openDesktopFolder() : openFolder(pickDirectory, true))}
      appSettings={desktopControls.settings}
      closeFolder={() => { request.current?.abort(); updateFolder(); }} /> : <main className="viewer-start" aria-live="polite">
      <h1>SketchBox Viewer</h1><p>{notice || (restoringFolder ? 'Открываем папку…' : 'Открываем проекты…')}</p>
    </main>}
    {!splashFinished && <StartupSplash finish={setSplashFinished} notify={notify} />}
    {desktopControls.banner}
    {fileDrag && <div className="viewer-file-drag" aria-hidden="true" />}
    {ready && notice && <div className="viewer-notice" role="alert">
      {notice}{fallback && <button type="button" className="viewer-directory-fallback" onClick={() => directoryInput.current?.click()}><FolderOpen size={16} /> Выбрать папку</button>}<button type="button" aria-label="Закрыть уведомление" onClick={() => notify('')}><X size={16} /></button>
    </div>}
  </>;
}
createRoot(document.getElementById('root')!).render(<Viewer />);
