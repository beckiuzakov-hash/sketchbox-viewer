import { invoke } from '@tauri-apps/api/core';
import packageMetadata from '../package.json';

type SplashArtwork = { source: string; edition: string };
const image = document.querySelector<HTMLImageElement>('.splash-art')!;
const error = document.querySelector<HTMLElement>('.splash-error')!;
document.querySelector('#version')!.textContent = packageMetadata.version;

function showFallback() {
  image.hidden = true;
  document.querySelector<HTMLElement>('#edition')!.textContent = '';
  error.hidden = false;
}

function signalReady() {
  void invoke('show_startup_splash').catch(() => {});
}

image.addEventListener('error', () => { showFallback(); signalReady(); }, { once: true });
image.addEventListener('load', signalReady, { once: true });
void invoke<SplashArtwork>('prepare_signature_splash').then(artwork => {
  document.querySelector<HTMLElement>('#edition')!.textContent = `${artwork.edition} · EDITORIAL SERIES`;
  image.src = `/signature-splash/artworks/${artwork.source}`;
}).catch(() => {
  showFallback();
  signalReady();
});
