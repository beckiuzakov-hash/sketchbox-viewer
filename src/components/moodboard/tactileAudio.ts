import { useEffect, useState } from 'react';

const SOUND_KEY = 'sketchbox.moodboard.sound';
let context: AudioContext | undefined;
let active = false;
let tickBuffer: AudioBuffer | undefined;

function resumeAudio() {
  try {
    context ??= new AudioContext();
    void context.resume().catch(() => {});
  } catch { /* Audio is optional when the browser cannot create a context. */ }
}

export function tactileTick() {
  if (!active || !context || context.state !== 'running') return;
  const ctx = context;
  if (!tickBuffer) {
    tickBuffer = ctx.createBuffer(1, Math.round(ctx.sampleRate * .004), ctx.sampleRate);
    const wave = tickBuffer.getChannelData(0);
    for (let i = 0; i < wave.length; i++) {
      wave[i] = ((Math.random() - .5) * .42 + .32 * Math.sin(i * 2 * Math.PI * 1260 / ctx.sampleRate)) * (1 - i / wave.length) ** 3;
    }
  }
  const source = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const level = ctx.createGain();
  filter.type = 'highpass'; filter.frequency.value = 630; level.gain.value = .13;
  source.buffer = tickBuffer;
  source.connect(filter).connect(level).connect(ctx.destination);
  source.onended = () => { source.disconnect(); filter.disconnect(); level.disconnect(); };
  source.start();
}

export function useTactileAudio() {
  const [enabled, setEnabled] = useState(() => {
    try { return localStorage.getItem(SOUND_KEY) === 'on'; } catch { return false; }
  });
  useEffect(() => {
    active = enabled;
    if (!enabled) return;
    // A saved preference resumes only after a user gesture.
    window.addEventListener('pointerdown', resumeAudio);
    window.addEventListener('keydown', resumeAudio);
    return () => {
      active = false;
      window.removeEventListener('pointerdown', resumeAudio);
      window.removeEventListener('keydown', resumeAudio);
    };
  }, [enabled]);
  const toggle = () => {
    const next = !enabled;
    if (next) resumeAudio();
    try { localStorage.setItem(SOUND_KEY, next ? 'on' : 'off'); } catch { /* Session preference still updates. */ }
    setEnabled(next);
  };
  return { enabled, toggle };
}
