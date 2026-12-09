import { invoke } from '@tauri-apps/api/core';

export type ClipTarget = { id: string; name: string; boardId?: string };
export type AddedImage = {
  target: string;
  path: string;
  name: string;
  projectId: string | null;
  boardId: string | null;
  modifiedAt: number;
};

const supportedImage = /\.(?:jpe?g|jfif|png|webp|gif)$/i;
const imageUrl = /^(?:https?:\/\/|data:image\/)/i;
const maxImageSize = 24 * 1024 * 1024;

export function hasExternalImage(transfer: DataTransfer) {
  return transfer.types.some(type => ['Files', 'text/uri-list', 'text/html'].includes(type));
}

export function readImageDrop(transfer: DataTransfer) {
  const files = [...transfer.files].filter(file => file.type.startsWith('image/') || supportedImage.test(file.name));
  const template = document.createElement('template');
  if (!files.length) template.innerHTML = transfer.getData('text/html');
  const imageSources = [...template.content.querySelectorAll('img[src]')]
    .flatMap(image => image.getAttribute('src')?.trim() || []);
  const uriList = files.length ? [] : transfer.getData('text/uri-list').split(/\r?\n/).map(line => line.trim());
  const images = imageSources.filter(url => imageUrl.test(url));
  return { files, urls: [...new Set(images.length ? images : uriList.filter(url => imageUrl.test(url)))] };
}

export type ImageDrop = ReturnType<typeof readImageDrop>;

export async function droppedFile(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error('Image download failed');
  const blob = await response.blob();
  if (!blob.type.startsWith('image/') || blob.size > maxImageSize) throw new Error('Unsupported image');
  const extension = blob.type.split('/')[1].split(/[;+]/)[0].replace('jpeg', 'jpg');
  const basename = new URL(url).pathname.split('/').at(-1) ?? '';
  const name = supportedImage.test(basename) && !url.startsWith('data:') ? basename : 'image.' + extension;
  return new File([blob], name, { type: blob.type });
}

export async function importDroppedImages({ files, urls }: ImageDrop, target: ClipTarget) {
  let saved = 0;
  for (const file of files) {
    try {
      if (file.size > maxImageSize) continue;
      const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
      await invoke('save_image_bytes_to_folder', { folderPath: target.id, fileName: file.name, bytes });
      saved++;
    } catch { /* Continue importing the other files. */ }
  }
  const downloads = await Promise.allSettled(urls.map(imageUrl =>
    invoke('download_image_to_folder', { folderPath: target.id, imageUrl })));
  saved += downloads.filter(result => result.status === 'fulfilled').length;
  return { saved, failed: files.length + urls.length - saved };
}
