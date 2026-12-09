import { useEffect, useRef, type MutableRefObject } from 'react';

import { createHomeClearing } from './homeClearing';
import type { VisualPreferences } from './moodboardPreferences';

const vertexSource = 'attribute vec2 point; void main() { gl_Position = vec4(point, 0., 1.); }';
const fragmentSource = [
  'precision highp float;',
  'uniform vec2 resolution;',
  'uniform float time;',
  'uniform float travel;',
  'uniform vec2 pull;',
  'uniform sampler2D clearingMask;',
  'uniform bool clearingActive;',
  'uniform sampler2D charcoalTile;',
  'uniform bool charcoalReady;',
  'uniform vec2 cssSize;',
  'uniform float meanStipple;',
  'uniform float clearingIntensity;',
  'float hash(vec2 p) {',
  '  vec3 q = fract(vec3(p.xyx) * .1031);',
  '  q += dot(q, q.yzx + 33.33);',
  '  return fract((q.x + q.y) * q.z);',
  '}',
  'float wash(vec2 p, vec2 origin, vec2 extent) {',
  '  vec2 d = (p - origin) / extent;',
  '  return exp(-dot(d, d));',
  '}',
  'void main() {',
  '  vec2 p = gl_FragCoord.xy / resolution;',
  '  vec2 drift = vec2(.03 * sin(time * .44) + travel * .09, .026 * sin(time * .33));',
  '  float light = .19 * wash(p, vec2(.98, .82) + drift, vec2(.26, .39));',
  '  light += .11 * wash(p, vec2(.03, .2) - drift, vec2(.24, .34));',
  '  light += .055 * wash(p, vec2(.68, -.06) + drift, vec2(.43, .23));',
  '  light *= .94 + .06 * sin(time * .57);',
  '  light += abs(pull.x) * .18 * wash(p, vec2(pull.x < 0. ? .025 : .975, pull.y), vec2(.15, .24));',
  '  float grain = hash(gl_FragCoord.xy) + hash(gl_FragCoord.yx + 39.) - 1.;',
  '  vec3 tone = vec3(14., 14., 13.) / 255. + light;',
  '  vec2 topLeft = vec2(p.x, 1. - p.y);',
  '  float clearing = 0.;',
  '  if (clearingActive) {',
  '    clearing = texture2D(clearingMask, topLeft).a;',
  '  }',
  '  float procedural = grain * (.05 + light * .16);',
  '  float stipple = charcoalReady ? texture2D(charcoalTile, topLeft * cssSize / 256.).a * .04 : 0.;',
  '  vec3 ink = vec3(245., 234., 217.) / 255.;',
  // Expand the original source-over blend around the tile's mean opacity.
  '  vec3 base = mix(tone, ink, meanStipple);',
  '  vec3 paperDetail = (ink - tone) * (stipple - meanStipple);',
  '  vec3 pixelDetail = vec3(procedural * (1. - stipple));',
  '  vec3 textureDetail = (paperDetail + pixelDetail) * (1. - clearing * clearingIntensity);',
  '  gl_FragColor = vec4(base + textureDetail, 1.);',
  '}',
].join('\n');

export function HomeLight({ travel, wakeOnTravel, visual }: {
  travel: MutableRefObject<number>;
  wakeOnTravel: MutableRefObject<(() => void) | undefined>;
  visual: VisualPreferences;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const configureRef = useRef<(next: VisualPreferences) => void>();

  useEffect(() => {
    const canvas = canvasRef.current;
    const host = canvas?.parentElement;
    if (!canvas || !host) return;
    const gl = canvas.getContext('webgl', {
      alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power',
    });
    if (!gl || !gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT)?.precision) return;

    function compile(type: number, source: string) {
      const shader = gl!.createShader(type);
      if (shader) {
        gl!.shaderSource(shader, source);
        gl!.compileShader(shader);
      }
      return shader;
    }
    const vertex = compile(gl.VERTEX_SHADER, vertexSource);
    const fragment = compile(gl.FRAGMENT_SHADER, fragmentSource);
    const program = gl.createProgram();
    if (program && vertex && fragment) {
      gl.attachShader(program, vertex);
      gl.attachShader(program, fragment);
      gl.linkProgram(program);
    }
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    const buffer = gl.createBuffer();
    if (!program || !buffer || !gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      return;
    }

    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const point = gl.getAttribLocation(program, 'point');
    gl.enableVertexAttribArray(point);
    gl.vertexAttribPointer(point, 2, gl.FLOAT, false, 0, 0);
    const resolution = gl.getUniformLocation(program, 'resolution');
    const timeUniform = gl.getUniformLocation(program, 'time');
    const travelUniform = gl.getUniformLocation(program, 'travel');
    const pullUniform = gl.getUniformLocation(program, 'pull');
    const maskActive = gl.getUniformLocation(program, 'clearingActive');
    const intensityUniform = gl.getUniformLocation(program, 'clearingIntensity');
    const charcoalReady = gl.getUniformLocation(program, 'charcoalReady');
    const cssSize = gl.getUniformLocation(program, 'cssSize');
    const mask = gl.createTexture();
    if (mask) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, mask);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    }
    gl.uniform1i(gl.getUniformLocation(program, 'clearingMask'), 0);

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let bounds = host.getBoundingClientRect();
    let clearing: ReturnType<typeof createHomeClearing>;
    let frame = 0;
    let last = 0;
    let time = 0;
    let shift = 0;
    let pull = 0, targetPull = 0;
    let height = .5, targetHeight = .5;
    let lost = false;
    let densityLimit = 1.5;
    let drift = true;
    let paperReady = false;

    const charcoal = gl.createTexture();
    const paperImage = new Image();
    const charcoalSource = getComputedStyle(host).getPropertyValue('--charcoal-grain').trim()
      .match(/^url\(["']?(.*?)["']?\)$/)?.[1];
    if (charcoal && charcoalSource) {
      const useCssPaperFallback = () => {
        if (!lost) schedule();
      };
      paperImage.onerror = useCssPaperFallback;
      paperImage.onload = () => {
        if (lost) return;
        if (paperImage.width !== 256 || paperImage.height !== 256) {
          useCssPaperFallback();
          return;
        }
        const tile = document.createElement('canvas');
        tile.width = tile.height = 256;
        const ctx = tile.getContext('2d');
        if (!ctx) {
          useCssPaperFallback();
          return;
        }
        ctx.drawImage(paperImage, 0, 0);
        const { data } = ctx.getImageData(0, 0, tile.width, tile.height);
        let alphaSum = 0;
        for (let i = 3; i < data.length; i += 4) alphaSum += data[i];
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, charcoal);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, paperImage);
        if (gl.getError() !== gl.NO_ERROR) {
          useCssPaperFallback();
          return;
        }
        gl.uniform1i(gl.getUniformLocation(program, 'charcoalTile'), 1);
        gl.uniform1f(gl.getUniformLocation(program, 'meanStipple'), alphaSum * .04 / (255 * tile.width * tile.height));
        gl.uniform1i(charcoalReady, 1);
        paperReady = true;
        schedule();
      };
      paperImage.src = charcoalSource;
    }

    function draw(now: number) {
      frame = 0;
      if (lost || document.hidden) return;
      const elapsed = last ? Math.min(48, now - last) : 16;
      last = now;
      const easing = 1 - Math.exp(-elapsed / 145);
      const still = reduced.matches;
      if (!still && drift) time += elapsed / 1000;
      const targetShift = Math.sin((travel.current ?? 0) * .55);
      shift = still ? 0 : shift + (targetShift - shift) * easing;
      pull = still ? 0 : pull + (targetPull - pull) * easing;
      height += (targetHeight - height) * easing;
      gl!.uniform1f(timeUniform, time);
      gl!.uniform1f(travelUniform, shift);
      gl!.uniform2f(pullUniform, pull, height);
      const cleared = clearing?.render(elapsed, still);
      if (cleared?.visible && cleared.changed && clearing) {
        gl!.activeTexture(gl!.TEXTURE0);
        gl!.bindTexture(gl!.TEXTURE_2D, mask);
        gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA, gl!.RGBA, gl!.UNSIGNED_BYTE, clearing.canvas);
      }
      gl!.uniform1i(maskActive, cleared?.visible ? 1 : 0);
      gl!.drawArrays(gl!.TRIANGLES, 0, 3);
      if (canvas!.dataset.ready !== 'true') canvas!.dataset.ready = 'true';
      if (paperReady && canvas!.dataset.charcoal !== 'true') canvas!.dataset.charcoal = 'true';
      const lightingMoving = Math.abs(targetShift - shift) > .001 || Math.abs(targetPull - pull) > .001
        || (Math.abs(targetPull) > .001 && Math.abs(targetHeight - height) > .001);
      if (!still && (drift || lightingMoving || cleared?.animating)) schedule();
      else last = 0;
    }

    function schedule() {
      if (!frame && !lost && !document.hidden) frame = requestAnimationFrame(draw);
    }

    function resize() {
      bounds = host!.getBoundingClientRect();
      if (lost || !bounds.width || !bounds.height) return;
      const density = Math.min(window.devicePixelRatio || 1, densityLimit, Math.sqrt(2_100_000 / (bounds.width * bounds.height)));
      const width = Math.max(1, Math.round(bounds.width * density));
      const height = Math.max(1, Math.round(bounds.height * density));
      if (canvas!.width !== width) canvas!.width = width;
      if (canvas!.height !== height) canvas!.height = height;
      gl!.viewport(0, 0, width, height);
      gl!.uniform2f(resolution, width, height);
      gl!.uniform2f(cssSize, bounds.width, bounds.height);
      clearing?.invalidate();
      schedule();
    }

    function move(event: PointerEvent) {
      if (event.pointerType === 'touch' || reduced.matches || !bounds.width || !bounds.height) return;
      const x = (event.clientX - bounds.left) / bounds.width * 2 - 1;
      const nextHeight = 1 - Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height));
      const proximity = Math.max(0, (Math.abs(x) - .56) / .44);
      const nextPull = Math.sign(x) * Math.min(1, proximity) * Math.max(0, 1 - Math.abs(nextHeight - .5) * 1.7);
      if (nextPull !== targetPull || (nextPull && nextHeight !== targetHeight)) schedule();
      targetHeight = nextHeight;
      targetPull = nextPull;
    }

    function leave() {
      if (targetPull) schedule();
      targetPull = 0;
    }
    function visibility() { last = 0; schedule(); }
    function contextLost() {
      lost = true;
      cancelAnimationFrame(frame);
      clearing?.dispose();
      clearing = undefined;
      delete canvas!.dataset.ready;
      delete canvas!.dataset.charcoal;
    }

    configureRef.current = next => {
      if (lost) return;
      const nextDrift = next.rendering === 'maximum';
      if (drift !== nextDrift) time = 0;
      drift = nextDrift;
      gl.uniform1f(intensityUniform, next.intensity / 100);
      if (next.clearing && next.intensity > 0 && mask) {
        clearing ??= createHomeClearing(host, schedule);
        clearing?.configure(next.sensitivity, next.fieldSize);
      } else {
        clearing?.dispose();
        clearing = undefined;
      }
      const nextDensity = drift ? 1.5 : 1;
      if (nextDensity !== densityLimit) {
        densityLimit = nextDensity;
        resize();
      } else schedule();
    };
    wakeOnTravel.current = schedule;
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    window.addEventListener('resize', resize);
    host.addEventListener('pointermove', move, { passive: true });
    host.addEventListener('pointerleave', leave);
    canvas.addEventListener('webglcontextlost', contextLost);
    document.addEventListener('visibilitychange', visibility);
    reduced.addEventListener('change', visibility);
    resize();
    return () => {
      lost = true;
      cancelAnimationFrame(frame);
      configureRef.current = undefined;
      wakeOnTravel.current = undefined;
      delete canvas.dataset.ready;
      delete canvas.dataset.charcoal;
      observer.disconnect();
      window.removeEventListener('resize', resize);
      host.removeEventListener('pointermove', move);
      host.removeEventListener('pointerleave', leave);
      canvas.removeEventListener('webglcontextlost', contextLost);
      document.removeEventListener('visibilitychange', visibility);
      reduced.removeEventListener('change', visibility);
      clearing?.dispose();
      paperImage.onload = null;
      paperImage.onerror = null;
      gl.deleteTexture(charcoal);
      gl.deleteTexture(mask);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    };
  }, [travel, wakeOnTravel]);

  useEffect(() => { configureRef.current?.(visual); }, [visual]);
  return <canvas ref={canvasRef} className="ed-home-light" aria-hidden="true" />;
}
