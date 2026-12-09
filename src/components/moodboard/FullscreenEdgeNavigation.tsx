import { useEffect, useRef, type RefObject } from 'react';

const SPRITE_WIDTH = 220;
const SPRITE_HEIGHT = 540;

function createMeniscusSprite() {
  const canvas = document.createElement('canvas');
  canvas.width = SPRITE_WIDTH;
  canvas.height = SPRITE_HEIGHT;
  const context = canvas.getContext('2d');
  if (!context) return canvas;

  const pixels = context.createImageData(SPRITE_WIDTH, SPRITE_HEIGHT);
  for (let y = 0; y < SPRITE_HEIGHT; y++) {
    const vertical = (y + .5) / SPRITE_HEIGHT * 2 - 1;
    const taper = 1 - vertical * vertical;
    const width = SPRITE_WIDTH * taper ** 2.4;
    for (let x = 0; x < width - .5; x++) {
      const across = (x + .5) / width;
      const fade = taper ** 2 * (1 - across) ** 2;
      const coverage = fade * (.09 + .24 * Math.exp(-5 * across * across));
      const grain = (Math.random() - Math.random()) * 20;
      const shade = Math.round(110 - 52 * across + grain);
      const offset = (y * SPRITE_WIDTH + x) * 4;
      pixels.data[offset] = shade;
      pixels.data[offset + 1] = shade;
      pixels.data[offset + 2] = shade;
      // Stochastic rounding spreads adjacent alpha levels across each contour.
      pixels.data[offset + 3] = Math.floor(coverage * 255 + Math.random());
    }
  }
  context.putImageData(pixels, 0, 0);
  return canvas;
}

function createEdgeMotion() {
  return { y: 0, pull: 0, target: 0, focused: false };
}

const directions = ['left', 'right'] as const;

export function FullscreenEdgeNavigation({ viewport, disabled, step }: {
  viewport: RefObject<HTMLDivElement>;
  disabled: boolean;
  step: (delta: number) => void;
}) {
  const visuals = useRef<(HTMLSpanElement | null)[]>([]);
  const sprites = useRef<(HTMLCanvasElement | null)[]>([]);
  const arrows = useRef<(HTMLSpanElement | null)[]>([]);
  const touchPulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const motion = useRef({
    edges: directions.map(createEdgeMotion),
    cursorY: 0,
    frame: 0,
    lastFrame: 0,
  });

  useEffect(() => {
    const sprite = createMeniscusSprite();
    for (const canvas of sprites.current) canvas?.getContext('2d')?.drawImage(sprite, 0, 0);
  }, []);

  useEffect(() => {
    const host = viewport.current;
    if (!host || disabled) return;

    const state = motion.current;
    let bounds = host.getBoundingClientRect();
    const measure = () => { bounds = host.getBoundingClientRect(); };
    const observer = new ResizeObserver(measure);
    observer.observe(host);

    function animate(time: number) {
      state.frame = 0;
      const elapsed = state.lastFrame ? Math.min(time - state.lastFrame, 48) : 8;
      state.lastFrame = time;
      let moving = false;
      state.edges.forEach((edge, index) => {
        const visual = visuals.current[index];
        const sprite = sprites.current[index];
        const arrow = arrows.current[index];
        if (!visual || !sprite || !arrow) return;
        const target = edge.focused ? 1 : edge.target;
        const y = edge.focused ? bounds.height / 2 : state.cursorY;
        if (!edge.pull) edge.y = y;
        edge.pull += (target - edge.pull) * -Math.expm1(-elapsed / 55);
        if (Math.abs(target - edge.pull) < .002) edge.pull = target;
        if (target) {
          edge.y += (y - edge.y) * -Math.expm1(-elapsed / 16);
          if (Math.abs(y - edge.y) < .25) edge.y = y;
        }
        const sign = index === 0 ? 1 : -1;
        const scale = .25 + .75 * edge.pull;
        visual.style.transform = `translate3d(0,${edge.y}px,0)`;
        visual.style.opacity = String(edge.pull);
        sprite.style.transform = `scaleX(${sign * scale})`;
        arrow.style.transform = `translate3d(${sign * (72 * scale - 21)}px,0,0) translate(-50%,-50%)`;
        moving ||= edge.pull !== target || (target > 0 && edge.y !== y);
      });
      if (moving) schedule();
      else state.lastFrame = 0;
    }

    function schedule() {
      if (!state.frame) state.frame = requestAnimationFrame(animate);
    }

    function track(event: PointerEvent) {
      state.cursorY = Math.max(0, Math.min(bounds.height, event.clientY - bounds.top));
      if (event.pointerType === 'touch') {
        const edgeIndex = event.clientX - bounds.left <= SPRITE_WIDTH ? 0
          : bounds.right - event.clientX <= SPRITE_WIDTH ? 1 : -1;
        if (edgeIndex >= 0) {
          state.edges[edgeIndex].target = 1;
          state.edges[edgeIndex].focused = false;
          clearTimeout(touchPulseTimerRef.current ?? undefined);
          touchPulseTimerRef.current = setTimeout(() => {
            state.edges[edgeIndex].target = 0;
            touchPulseTimerRef.current = null;
            schedule();
          }, 220);
        }
      } else {
        state.edges[0].target = Math.max(0, 1 - Math.abs(event.clientX - bounds.left) / SPRITE_WIDTH);
        state.edges[1].target = Math.max(0, 1 - Math.abs(bounds.right - event.clientX) / SPRITE_WIDTH);
      }
      if (state.edges.some(edge => edge.target || edge.pull)) schedule();
    }

    function clear() {
      for (const edge of state.edges) edge.target = 0;
      if (state.edges.some(edge => edge.pull)) schedule();
    }

    function updateFocus(event: FocusEvent) {
      state.edges.forEach((edge, index) => {
        edge.focused = event.type === 'focusin' &&
          event.target === visuals.current[index]?.parentElement &&
          (event.target as HTMLElement).matches(':focus-visible');
      });
      schedule();
    }

    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    host.addEventListener('pointermove', track, options);
    host.addEventListener('pointerdown', track, { ...options, capture: true });
    host.addEventListener('pointerleave', clear, options);
    host.addEventListener('pointercancel', clear, options);
    host.addEventListener('focusin', updateFocus, options);
    host.addEventListener('focusout', updateFocus, options);
    const nodes = visuals.current.slice();
    return () => {
      listeners.abort();
      observer.disconnect();
      cancelAnimationFrame(state.frame);
      clearTimeout(touchPulseTimerRef.current ?? undefined);
      touchPulseTimerRef.current = null;
      state.frame = 0;
      state.lastFrame = 0;
      for (const visual of nodes) visual?.style.removeProperty('opacity');
    };
  }, [disabled, viewport]);

  return <>{directions.map((direction, index) => (
    <button key={direction} type="button" className={`ed-pure-edge ed-pure-edge-${direction}`}
      aria-label={index === 0 ? 'Предыдущее фото' : 'Следующее фото'}
      disabled={disabled} onPointerDown={event => {
        event.stopPropagation();
        if (event.pointerType === 'touch') {
          const host = viewport.current;
          const bounds = host?.getBoundingClientRect();
          if (!bounds) return;
          motion.current.cursorY = Math.max(0, Math.min(bounds.height, event.clientY - bounds.top));
          const edge = motion.current.edges[index];
          edge.target = 1;
          edge.focused = false;
          clearTimeout(touchPulseTimerRef.current ?? undefined);
          touchPulseTimerRef.current = setTimeout(() => {
            edge.target = 0;
            touchPulseTimerRef.current = null;
            if (!motion.current.frame) motion.current.frame = requestAnimationFrame(time => {
              motion.current.frame = 0;
              const elapsed = motion.current.lastFrame ? Math.min(time - motion.current.lastFrame, 48) : 8;
              motion.current.lastFrame = time;
              edge.pull += (edge.target - edge.pull) * -Math.expm1(-elapsed / 55);
              const visual = visuals.current[index];
              const sprite = sprites.current[index];
              const arrow = arrows.current[index];
              if (visual && sprite && arrow) {
                const sign = index === 0 ? 1 : -1;
                const scale = .25 + .75 * edge.pull;
                visual.style.opacity = String(edge.pull);
                sprite.style.transform = `scaleX(${sign * scale})`;
                arrow.style.transform = `translate3d(${sign * (72 * scale - 21)}px,0,0) translate(-50%,-50%)`;
              }
              if (edge.pull > .002) requestAnimationFrame(() => {
                const host = viewport.current;
                if (host) host.dispatchEvent(new PointerEvent('pointermove', {
                  clientX: index === 0 ? bounds.left : bounds.right,
                  clientY: bounds.top + motion.current.cursorY,
                  pointerType: 'mouse',
                }));
              });
            });
          }, 220);
        }
      }}
      onClick={event => { event.stopPropagation(); step(index === 0 ? -1 : 1); }}>
      <span ref={node => { visuals.current[index] = node; }} className="ed-pure-edge-visual" aria-hidden="true">
        <canvas ref={node => { sprites.current[index] = node; }} className="ed-pure-edge-sprite"
          width={SPRITE_WIDTH} height={SPRITE_HEIGHT} />
        <span ref={node => { arrows.current[index] = node; }} className="ed-pure-edge-arrow">
          {index === 0 ? '‹' : '›'}
        </span>
      </span>
    </button>
  ))}</>;
}
