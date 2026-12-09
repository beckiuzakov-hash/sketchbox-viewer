export const airDissolveSize = 112;
export const airDissolveDuration = 400;
const fullResolution = 384;

const clamp = (value: number) => Math.max(0, Math.min(1, value));

export function smoothstep(a: number, b: number, x: number) {
  const z = clamp((x - a) / (b - a));
  return z * z * (3 - 2 * z);
}

// The sample lattice and seed match sketchbox-x-air-dissolve.html.
const fields = new Map<number, ReturnType<typeof buildField>>();

function buildField(resolution: number) {
  const pixels = resolution * resolution;
  const A = new Float32Array(pixels);
  const B = new Float32Array(pixels);
  const R = new Float32Array(pixels);
  const G = new Float32Array(pixels);
  let seed = 3817;
  function rnd() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  for (let y = 0; y < resolution; y++) {
    for (let x = 0; x < resolution; x++) {
      const i = y * resolution + x;
      const px = (x + .5) / resolution * airDissolveSize - airDissolveSize / 2;
      const py = (y + .5) / resolution * airDissolveSize - airDissolveSize / 2;
      A[i] = Math.abs((px + py) * Math.SQRT1_2);
      B[i] = Math.abs((px - py) * Math.SQRT1_2);
      R[i] = Math.hypot(px, py);
      G[i] = rnd() + rnd() - 1;
    }
  }
  return { A, B, R, G };
}

const sm = smoothstep;

function arm(a: number, b: number, g: number, h: number) {
  const fade = 1 - sm(8, 27, a), edge = sm(9, 22, a);
  const clean = (1 - sm(.17, .52, b)) * (.62 - .23 * sm(0, 20, a)) * fade;
  const tip = .04 * Math.exp(-Math.pow(b / (.55 + .65 * edge), 2)) * edge * fade;
  const def = clean + tip * (1 + g * .85);
  const outward = sm(2.8, 19, a), width = .44 + outward * 6.6;
  const soft = Math.exp(-1.5 * Math.pow(b / width, 2)) * (1 - sm(12, 33, a)) * (.32 - .15 * outward) * sm(2.5, 8, a);
  const core = (1 - sm(.15, .53, b)) * (1 - sm(3, 9, a)) * .64;
  return Math.max(0, def * (1 - h) + (soft + core) * h);
}

export function createAirDissolve(canvas: HTMLCanvasElement, limitDensity: boolean) {
  const resolution = limitDensity ? airDissolveSize : fullResolution;
  const pixels = resolution * resolution;
  canvas.width = canvas.height = resolution;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const field = fields.get(resolution) ?? buildField(resolution);
  fields.set(resolution, field);
  const { A, B, R, G } = field;
  const image = ctx.createImageData(resolution, resolution);
  const data = image.data;
  for (let i = 0; i < data.length; i += 4) data[i] = data[i + 1] = data[i + 2] = 97;

  return function draw(hover: number, press: number) {
    const q = clamp(press);
    const release = 1 - Math.pow(1 - q, 2);
    const spread = 1 + .60 * release;
    const fade = Math.pow(1 - q, 2.1);
    const loosen = sm(0, .3, q);
    const centerRelease = sm(0, .24, q);

    for (let i = 0; i < pixels; i++) {
      const a = A[i] / spread, b = B[i] / spread, r = R[i], g = G[i];
      const alpha = i * 4 + 3;
      if (!fade || (a >= 33 && b >= 33)) {
        data[alpha] = 0;
        continue;
      }
      let tone = Math.max(arm(a, b, g, hover), arm(b, a, g, hover));
      tone += g * .24 * hover * sm(.003, .105, tone) * (1 - tone * .6) * sm(3, 12, r);
      if (q > 0) {
        const erosion = 1 - .55 * loosen * (1 - sm(-.5, .7, g));
        const center = 1 - .85 * centerRelease * (1 - sm(2, 13, r));
        tone *= fade * erosion * center;
      }
      data[alpha] = 255 * clamp(tone);
    }
    ctx.putImageData(image, 0, 0);
  };
}

export function continueAirDissolve(bounds: DOMRect, hover: number, startedAt: number, limitDensity: boolean) {
  if (performance.now() - startedAt >= airDissolveDuration) return;
  const canvas = document.createElement('canvas');
  const draw = createAirDissolve(canvas, limitDensity);
  if (!draw) return;
  canvas.className = 'ed-close-dissolve-overlay';
  canvas.style.left = bounds.left + 'px';
  canvas.style.top = bounds.top + 'px';
  canvas.style.width = bounds.width + 'px';
  canvas.style.height = bounds.height + 'px';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.append(canvas);

  let frame = 0;
  function dispose() {
    cancelAnimationFrame(frame);
    window.removeEventListener('pagehide', dispose);
    canvas.remove();
  }
  function tick(time: number) {
    const progress = (time - startedAt) / airDissolveDuration;
    if (progress >= 1) {
      dispose();
      return;
    }
    draw?.(hover, progress);
    frame = requestAnimationFrame(tick);
  }
  window.addEventListener('pagehide', dispose, { once: true });
  tick(performance.now());
}
