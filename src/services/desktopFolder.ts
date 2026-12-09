import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { newMoodboardPage } from './moodboard';
import type { FolderSession } from './folderSession';

interface DiskFolder {
  name: string;
  path: string;
  depth: number;
  files: { name: string; path: string; size: number; modifiedAt?: number | null }[];
}

export async function pickDesktopFolder() {
  return open({ directory: true, multiple: false });
}

export async function readDesktopFolder(path: string, signal: AbortSignal): Promise<FolderSession & { rootPath: string }> {
  const { folders, selectedPath } = await invoke<{ folders: DiskFolder[]; selectedPath?: string }>('scan_image_folder', { path });
  signal.throwIfAborted();
  const session: FolderSession & { rootPath: string } = {
    id: crypto.randomUUID(),
    name: folders[0].name,
    rootPath: folders[0].path,
    document: { sets: [], boards: {} },
    folders: [],
    release: () => {},
  };
  const collator = new Intl.Collator('ru', { numeric: true });
  for (const folder of folders) {
    const page = newMoodboardPage(folder.path, folder.depth ? folder.name : 'Корень');
    session.document.sets.push(page.id);
    session.document.boards[page.id] = page;
    session.folders.push({ id: page.id, depth: folder.depth });
    folder.files.sort((a, b) => collator.compare(a.name, b.name));
    for (const file of folder.files) {
      const id = file.path;
      page.items.push({
        id, kind: 'photo', source: convertFileSrc(file.path), sourceName: file.name.slice(0, 180),
        desktopImage: { path: file.path, modified: file.modifiedAt ?? 0 },
        text: '', x: 0, y: 0, width: 220, height: 165, addedAt: file.modifiedAt ?? undefined,
      });
      if (!folder.depth && selectedPath && (id === selectedPath ||
        (!session.initialPhotoId && id.toLowerCase() === selectedPath.toLowerCase()))) {
        session.initialPhotoId = id;
      }
    }
  }
  return session;
}
