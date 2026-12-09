import { useLayoutEffect, useRef } from 'react';
import { airDissolveDuration, smoothstep as sm } from './airDissolve';

const size = 112;

function makeField(density: number, direction: number) {
  const width = Math.round(size * density);
  const fields = Array.from({ length: 5 }, () => new Float32Array(width * width));
  let seed = 3817;
  const noise = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const slope = Math.SQRT1_2;
  for (let y = 0; y < width; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const dx = ((x + .5) * size / width - size / 2) * direction - 12;
      const dy = (y + .5) * size / width - size / 2;
      fields[0][i] = (-dx + dy) * slope;
      fields[1][i] = Math.abs(dx + dy) * slope;
      fields[2][i] = (-dx - dy) * slope;
      fields[3][i] = Math.abs(dx - dy) * slope;
      fields[4][i] = noise() + noise() - 1;
    }
  }
  return { width, fields };
}

const fields = new Map<string, ReturnType<typeof makeField>>();

function arm(along: number, across: number, hover: number, grain: number) {
  if (along < -.55 || along >= 35 || across > 8) return 0;
  const tip = (1 - sm(16, 35, along)) * sm(-.55, .6, along);
  const ridge = (1 - sm(.16, .54, across)) * (.27 + .38 * hover) * (1 - .24 * sm(0, 33, along));
  const width = .7 + 2.5 * hover * sm(1, 12, along);
  const relief = Math.exp(-1.65 * (across / width) ** 2) * hover * (.16 + grain * .10) * sm(.6, 5, along);
  return (ridge + relief) * tip;
}

export function HomeArrow({ direction, disabled, animated, limitDensity, navigate }: {
  direction: -1 | 1;
  disabled: boolean;
  animated: boolean;
  limitDensity: boolean;
  navigate: () => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const press = useRef<(() => void) | undefined>();

  useLayoutEffect(() => {
    const element = button.current;
    const surface = canvas.current;
    const context = surface?.getContext('2d');
    if (!element || !surface || !context) return;
    const density = limitDensity ? 1 : Math.min(3, Math.max(1, devicePixelRatio || 1));
    const key = density + ':' + direction;
    const field = fields.get(key) ?? makeField(density, direction);
    fields.set(key, field);
    const { width, fields: [A, B, C, D, noise] } = field;
    surface.width = surface.height = width;
    const image = context.createImageData(width, width);
    const data = image.data;
    for (let i = 0; i < data.length; i += 4) {
      data[i] = 242; data[i + 1] = 240; data[i + 2] = 236;
    }

    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let target = 0, value = 0, frame = 0, last = 0;
    let started = -Infinity, source = 0;
    function paint(hover: number, progress: number, opacity = 1) {
      const spread = 1 + .60 * (1 - (1 - progress) ** 2);
      const fade = (1 - progress) ** 2.1;
      const loosen = sm(0, .3, progress);
      const centerRelease = sm(0, .24, progress);
      for (let i = 0; i < A.length; i++) {
        const grain = noise[i];
        let tone = Math.max(arm(A[i] / spread, B[i] / spread, hover, grain),
          arm(C[i] / spread, D[i] / spread, hover, grain));
        if (progress > 0 && tone) {
          const radius = Math.hypot(A[i], B[i]);
          tone *= fade * (1 - .55 * loosen * (1 - sm(-.5, .7, grain))) *
            (1 - .85 * centerRelease * (1 - sm(2, 13, radius)));
        }
        data[i * 4 + 3] = tone * opacity * 255;
      }
      context!.putImageData(image, 0, 0);
    }
    paint(0, 0);
    if (!animated) return;

    function wake() {
      if (!frame) frame = requestAnimationFrame(tick);
    }
    function tick(now: number) {
      frame = 0;
      const elapsed = last ? Math.min(48, now - last) : 16;
      last = now;
      const progress = Math.min(1, Math.max(0, (now - started) / airDissolveDuration));
      const delta = target - value;
      if (progress >= 1) {
        value += Math.sign(delta) * Math.min(Math.abs(delta), elapsed / (delta > 0 ? 300 : 400));
      }
      const recovery = sm(0, 145, now - started - airDissolveDuration);
      paint(progress < 1 ? source : sm(0, 1, value), progress < 1 ? progress : 0, progress < 1 ? 1 : recovery);
      if (progress < 1 || recovery < 1 || target !== value) wake();
      else last = 0;
    }

    function proximity(event: PointerEvent) {
      if (event.pointerType === 'touch' || reduced.matches) return;
      const rect = element!.getBoundingClientRect();
      const distance = Math.hypot(event.clientX - rect.left - rect.width / 2, event.clientY - rect.top - rect.height / 2);
      target = 1 - sm(20, 145, distance);
      if (target !== value) wake();
    }
    function setTarget(next: number) {
      if (reduced.matches) return;
      target = next;
      if (target !== value) wake();
    }
    const clear = () => setTarget(0);
    const focus = () => { if (element.matches(':focus-visible')) setTarget(1); };
    const cancel = () => {
      started = -Infinity;
      setTarget(0);
      if (!reduced.matches) wake();
    };
    press.current = () => {
      if (reduced.matches) return;
      const now = performance.now();
      if (now - started < airDissolveDuration) return;
      source = sm(0, 1, value);
      started = now;
      wake();
    };
    window.addEventListener('pointermove', proximity, { passive: true });
    document.documentElement.addEventListener('pointerleave', clear);
    window.addEventListener('blur', cancel);
    element.addEventListener('focus', focus);
    element.addEventListener('blur', clear);
    element.addEventListener('pointercancel', cancel);
    return () => {
      cancelAnimationFrame(frame);
      press.current = undefined;
      window.removeEventListener('pointermove', proximity);
      document.documentElement.removeEventListener('pointerleave', clear);
      window.removeEventListener('blur', cancel);
      element.removeEventListener('focus', focus);
      element.removeEventListener('blur', clear);
      element.removeEventListener('pointercancel', cancel);
    };
  }, [direction, animated, limitDensity]);

  return <button ref={button} type="button" className="ed-home-arrow" data-direction={direction < 0 ? 'previous' : 'next'}
    aria-label={direction < 0 ? 'Предыдущая карточка' : 'Следующая карточка'} disabled={disabled}
    onPointerDown={animated ? event => { if (event.isPrimary && event.button === 0) press.current?.(); } : undefined}
    onClick={event => {
      if (event.detail === 0) press.current?.();
      navigate();
    }}>
    <canvas ref={canvas} aria-hidden="true" />
  </button>;
}
