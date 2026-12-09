import { newMoodboardPage } from './moodboard';
import type { BoardItem, MoodboardDocument } from '../types/moodboard';

type Entry = { name: string } & (
  { kind: 'file'; getFile(): Promise<File> } |
  { kind: 'directory'; values(): AsyncIterable<Entry> }
);
type Directory = Extract<Entry, { kind: 'directory' }> & {
  getFileHandle?: FileSystemDirectoryHandle['getFileHandle'];
};
export type FolderSession = {
  id: string;
  name: string;
  document: MoodboardDocument;
  folders: { id: string; depth: number }[];
  initialPhotoId?: string;
  rootPath?: string;
  importPhoto?: (boardId: string, file: File) => Promise<BoardItem>;
  release: () => void;
};

const imageName = /\.(jpe?g|png|webp|avif|gif|bmp|ico|svg|apng|jfif)$/i;

export function pickDirectory() {
  return (window as Window & { showDirectoryPicker?: () => Promise<Directory> }).showDirectoryPicker?.();
}

function fromDropEntry(entry: FileSystemEntry): Entry {
  if (entry.isFile) return {
    kind: 'file', name: entry.name,
    getFile: () => new Promise((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject)),
  };
  return {
    kind: 'directory', name: entry.name,
    async *values() {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      while (true) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
        if (!batch.length) return;
        for (const child of batch) yield fromDropEntry(child);
      }
    },
  };
}

export function droppedDirectory(transfer: DataTransfer): Promise<Directory | undefined> | undefined {
  const items = [...transfer.items].filter(item => item.kind === 'file');
  const entries = items.map(item => item.webkitGetAsEntry?.());
  const directoryEntry = entries.find(entry => entry?.isDirectory);
  // Read handles while the drop event still grants access. Use the legacy entry when
  // the browser cannot return a writable directory handle.
  const handles = items.flatMap((item, index) => {
    if (entries[index]?.isFile || (!entries[index] && item.getAsFile())) return [];
    const getHandle = (item as DataTransferItem & { getAsFileSystemHandle?: () => Promise<Entry | null> }).getAsFileSystemHandle;
    return getHandle ? [getHandle.call(item).catch(() => null)] : [];
  });
  const fallback = directoryEntry ? fromDropEntry(directoryEntry) as Directory
    : directoryFromFiles([...transfer.files].filter(file => imageName.test(file.name)));
  if (handles.length) return Promise.all(handles).then(entries =>
    entries.find((entry): entry is Directory => entry?.kind === 'directory') ?? fallback);
  if (fallback) return Promise.resolve(fallback);
}

export function directoryFromFiles(files: File[]): Directory | undefined {
  if (!files.length) return;
  const name = files[0].webkitRelativePath.split('/')[0] || 'Фотографии';
  type FileTree = { entry: Directory; children: Map<string, FileTree>; files: File[] };
  function directory(name: string): FileTree {
    const children = new Map<string, FileTree>();
    const files: File[] = [];
    const entry: Directory = {
      name, kind: 'directory',
      async *values() {
        for (const child of children.values()) yield child.entry;
        for (const file of files) yield { name: file.name, kind: 'file', getFile: async () => file };
      },
    };
    return { entry, children, files };
  }
  const root = directory(name);
  for (const file of files) {
    const parts = file.webkitRelativePath.split('/');
    let parent = root;
    for (const part of parts.slice(1, -1)) {
      if (!parent.children.has(part)) parent.children.set(part, directory(part));
      parent = parent.children.get(part)!;
    }
    parent.files.push(file);
  }
  return root.entry;
}

export async function readFolder(root: Directory, signal: AbortSignal, showRoot: (folder: FolderSession) => void): Promise<FolderSession> {
  const urls = new Set<string>();
  const document: MoodboardDocument = { sets: [], boards: {} };
  const folders: FolderSession['folders'] = [];
  const session: FolderSession = {
    id: crypto.randomUUID(), name: root.name, document, folders,
    release: () => { for (const url of urls) URL.revokeObjectURL(url); urls.clear(); },
  };
  const directories = new Map<string, Directory>();
  function makePhoto(file: File): BoardItem {
    const source = URL.createObjectURL(file);
    urls.add(source);
    return { id: crypto.randomUUID(), kind: 'photo', source, sourceName: file.name.slice(0, 180),
      text: '', x: 0, y: 0, width: 220, height: 165, addedAt: file.lastModified || undefined };
  }
  session.importPhoto = async (boardId, file) => {
    const directory = directories.get(boardId);
    if (!directory) throw new Error('Folder is no longer open');
    if (!directory.getFileHandle) return makePhoto(file);
    const names = new Set<string>();
    for await (const entry of directory.values()) names.add(entry.name.toLowerCase());
    const dot = file.name.lastIndexOf('.');
    const stem = dot > 0 ? file.name.slice(0, dot) : file.name;
    const extension = dot > 0 ? file.name.slice(dot) : '';
    let name = file.name;
    for (let suffix = 2; names.has(name.toLowerCase()); suffix++) name = stem + ' (' + suffix + ')' + extension;
    const handle = await directory.getFileHandle(name, { create: true });
    const stream = await handle.createWritable();
    try {
      await stream.write(file);
      await stream.close();
    } catch (error) {
      await stream.abort().catch(() => {});
      throw error;
    }
    return makePhoto(await handle.getFile());
  };
  let rootShown = false;
  async function scan(directory: Directory, depth: number) {
    signal.throwIfAborted();
    const id = crypto.randomUUID();
    directories.set(id, directory);
    const page = newMoodboardPage(id, depth ? directory.name : 'Корень');
    document.sets.push(id);
    document.boards[id] = page;
    folders.push({ id, depth });
    const children: Directory[] = [];
    try {
      for await (const entry of directory.values()) {
        if (entry.kind === 'directory') { children.push(entry); continue; }
        if (!imageName.test(entry.name)) continue;
        const file = await entry.getFile().catch(() => undefined);
        signal.throwIfAborted();
        if (!file) continue;
        page.items.push(makePhoto(file));
      }
    } catch (error) {
      if (depth === 0 || signal.aborted) throw error;
    }
    const collator = new Intl.Collator('ru', { numeric: true });
    page.items.sort((a, b) => collator.compare(a.sourceName!, b.sourceName!));
    children.sort((a, b) => collator.compare(a.name, b.name));
    if (depth === 0 && children.length) {
      rootShown = true;
      showRoot({ ...session, folders: [...folders],
      document: { sets: [...document.sets], boards: { ...document.boards } } });
    }
    for (const child of children) await scan(child, depth + 1);
  }
  try {
    await scan(root, 0);
    return session;
  } catch (error) {
    if (!rootShown) session.release();
    throw error;
  }
}
