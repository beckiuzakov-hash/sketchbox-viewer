import { invoke } from '@tauri-apps/api/core';
import { getVersion } from '@tauri-apps/api/app';

type SplashArtwork = { source: string; edition: string };
const image = document.querySelector<HTMLImageElement>('.splash-art')!;
const error = document.querySelector<HTMLElement>('.splash-error')!;
void getVersion().then(version => {
  document.querySelector('#version')!.textContent = version;
}).catch(error => console.error('Could not read the application version.', error));

function showFallback() {
  image.hidden = true;
  document.querySelector<HTMLElement>('#edition')!.textContent = '';
  error.hidden = false;
}

function signalReady(artworkReady: boolean) {
  void invoke('show_startup_splash', { artworkReady })
    .catch(error => console.error('Could not show Signature Splash.', error));
}

image.addEventListener('error', () => { showFallback(); signalReady(false); }, { once: true });
image.addEventListener('load', () => {
  void image.decode().then(() => signalReady(true), error => {
    console.error('Could not decode Signature Splash artwork.', error);
    showFallback();
    signalReady(false);
  });
}, { once: true });
void invoke<SplashArtwork>('prepare_signature_splash').then(artwork => {
  document.querySelector<HTMLElement>('#edition')!.textContent = `${artwork.edition} · EDITORIAL SERIES`;
  image.src = `/signature-splash/artworks/${artwork.source}`;
}).catch(error => {
  console.error('Could not prepare Signature Splash.', error);
  showFallback();
  signalReady(false);
});
