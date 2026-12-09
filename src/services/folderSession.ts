import { newMoodboardPage } from './moodboard';
import type { BoardItem, MoodboardDocument } from '../types/moodboard';

type Entry = { name: string } & (
  { kind: 'file'; getFile(): Promise<File> } |
  { kind: 'directory'; values(): AsyncIterable<Entry> }
);
type Directory = Extract<Entry, { kind: 'directory' }>;
export type FolderSession = {
  id: string;
  name: string;
  document: MoodboardDocument;
  folders: { id: string; depth: number }[];
  initialPhotoId?: string;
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
  for (const item of transfer.items) {
    if (item.kind !== 'file') continue;
    const entry = item.webkitGetAsEntry?.();
    if (entry?.isDirectory) return Promise.resolve(fromDropEntry(entry) as Directory);
  }
  // Capture handles synchronously while the drop event still grants access.
  const candidates = [...transfer.items].filter(item => item.kind === 'file' && !item.webkitGetAsEntry?.() && !item.getAsFile());
  const handles = candidates.flatMap(item => {
    const getHandle = (item as DataTransferItem & { getAsFileSystemHandle?: () => Promise<Entry | null> }).getAsFileSystemHandle;
    return getHandle ? [getHandle.call(item)] : [];
  });
  const files = directoryFromFiles([...transfer.files].filter(file => imageName.test(file.name)));
  if (handles.length) return Promise.all(handles).then(entries =>
    entries.find((entry): entry is Directory => entry?.kind === 'directory') ?? files);
  if (files) return Promise.resolve(files);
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
  let rootShown = false;
  async function scan(directory: Directory, depth: number) {
    signal.throwIfAborted();
    const id = crypto.randomUUID();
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
        const source = URL.createObjectURL(file);
        urls.add(source);
        const item: BoardItem = {
          id: crypto.randomUUID(), kind: 'photo', source, sourceName: file.name.slice(0, 180),
          text: '', x: 0, y: 0, width: 220, height: 165, addedAt: file.lastModified || undefined,
        };
        page.items.push(item);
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
