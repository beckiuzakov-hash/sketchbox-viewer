type Region = {
  element: HTMLElement;
  rect: DOMRect;
  radiusX: number;
  radiusY: number;
  stamp: HTMLCanvasElement;
  strength: number;
};

const scale = .5;
const proximityReach = 150;
const smooth = (x: number) => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};

function contentBounds(element: HTMLElement) {
  const range = document.createRange();
  const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const boxes = Array.from(element.querySelectorAll('svg'), icon => icon.getBoundingClientRect());
  for (let node = text.nextNode(); node; node = text.nextNode()) {
    if (!node.textContent?.trim()) continue;
    range.selectNodeContents(node);
    const label = node.parentElement;
    const clip = label?.matches('.ed-home-recents button span') ? label.getBoundingClientRect() : undefined;
    for (const rect of range.getClientRects()) {
      const left = Math.max(rect.left, clip?.left ?? rect.left);
      const right = Math.min(rect.right, clip?.right ?? rect.right);
      if (right > left) boxes.push(new DOMRect(left, rect.top, right - left, rect.height));
    }
  }
  const visible = boxes.filter(box => box.width && box.height);
  if (!visible.length) return new DOMRect();
  const left = Math.min(...visible.map(box => box.left));
  const right = Math.max(...visible.map(box => box.right));
  const top = Math.min(...visible.map(box => box.top));
  const bottom = Math.max(...visible.map(box => box.bottom));
  return new DOMRect(left, top, right - left, bottom - top);
}

function counterBounds(element: HTMLElement, rect: DOMRect, ctx: CanvasRenderingContext2D) {
  const style = getComputedStyle(element);
  ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const metrics = ctx.measureText(element.textContent?.trim() ?? '');
  const height = metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent;
  const width = metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight;
  if (!width || !height) return rect;
  const baseline = rect.top + (rect.height + metrics.fontBoundingBoxAscent - metrics.fontBoundingBoxDescent) / 2;
  return new DOMRect(rect.left - metrics.actualBoundingBoxLeft, baseline - metrics.actualBoundingBoxAscent, width, height);
}

function makeStamp(radiusX: number, radiusY: number, seed: number) {
  const bulge = .075;
  const ripple = .05;
  const maxContour = 1 + bulge + ripple;
  const stamp = document.createElement('canvas');
  stamp.width = Math.ceil(2 * radiusX * maxContour * scale) + 2;
  stamp.height = Math.ceil(2 * radiusY * maxContour * scale) + 2;
  const ctx = stamp.getContext('2d');
  if (!ctx) return stamp;
  const image = ctx.createImageData(stamp.width, stamp.height);
  for (let y = 0; y < stamp.height; y++) {
    for (let x = 0; x < stamp.width; x++) {
      const px = (x + .5 - stamp.width / 2) / (radiusX * scale);
      const py = (y + .5 - stamp.height / 2) / (radiusY * scale);
      const contour = 1 + bulge * Math.sin(px * 3.1 + py * 2.7 + seed)
        + ripple * Math.cos(px * 4 - py * 3.3 - seed);
      const distance = Math.hypot(px, py) / contour;
      const feather = smooth((distance - .50) / .50);
      const variation = .12 * Math.sin(px * 7.2 - py * 3.7 + seed)
        + .06 * Math.cos(px * 4.6 + py * 8.1 - seed);
      // Variation is strongest within the feather and disappears at both ends.
      const attenuation = (1 - feather) * (1 + feather * variation);
      image.data[(y * stamp.width + x) * 4 + 3] = 255 * attenuation;
    }
  }
  ctx.putImageData(image, 0, 0);
  return stamp;
}

export function createHomeClearing(host: HTMLElement, wake: () => void) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  let bounds = host.getBoundingClientRect();
  let regions: Region[] = [];
  let pointer: { x: number; y: number } | undefined;
  let proximityScale = 1;
  let fieldScale = 1;
  let focused: HTMLElement | undefined;
  let dirty = true;
  const selectors = '.ed-index-header nav > button, .ed-home-modes > button, .ed-home-recents > button, .ed-home-total, .ed-home-caption-line > span:first-child';
  const observer = new ResizeObserver(invalidate);
  const mutations = new MutationObserver(invalidate);
  observer.observe(host);
  for (const element of host.querySelectorAll('.ed-index-header, .ed-home-footer, .ed-home-caption')) observer.observe(element);
  // Ignore reactive canvas attributes and unchanging carousel artwork.
  for (const element of host.querySelectorAll('.ed-index-header, .ed-home-footer, .ed-home-caption')) {
    mutations.observe(element, { childList: true, subtree: true, characterData: true });
  }

  function invalidate() {
    dirty = true;
    wake();
  }

  function measure() {
    bounds = host.getBoundingClientRect();
    const width = Math.max(1, Math.ceil(bounds.width * scale));
    const height = Math.max(1, Math.ceil(bounds.height * scale));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const old = new Map(regions.map(region => [region.element, region]));
    regions = Array.from(host.querySelectorAll<HTMLElement>(selectors)).flatMap((element, index) => {
      const header = element.matches('.ed-index-header nav > button');
      let rect = header ? element.getBoundingClientRect() : contentBounds(element);
      const clipping = element.closest('.ed-home-recents')?.getBoundingClientRect();
      if (clipping) {
        const left = Math.max(rect.left, clipping.left);
        const right = Math.min(rect.right, clipping.right);
        rect = new DOMRect(left, rect.top, Math.max(0, right - left), rect.height);
      }
      if (!rect.width || !rect.height) return [];
      const counter = element.matches('.ed-home-total');
      if (counter) rect = counterBounds(element, rect, ctx!);
      const previous = old.get(element);
      const radiusX = fieldScale * (counter ? Math.min(35, Math.max(25, rect.width * .5 + 20))
        : rect.width * .5 + (header ? 50 : 65));
      const radiusY = fieldScale * (counter ? Math.min(35, Math.max(25, rect.height * .5 + 20))
        : rect.height * .5 + (header ? 38 : 55));
      const stamp = previous && previous.radiusX === radiusX && previous.radiusY === radiusY
        ? previous.stamp : makeStamp(radiusX, radiusY, index * 7.13);
      return [{ element, rect, radiusX, radiusY, stamp, strength: previous?.strength ?? 0 }];
    });
  }

  function render(elapsed: number, reduced: boolean) {
    const reflow = dirty;
    if (dirty) { measure(); dirty = false; }
    let changed = reflow;
    let animating = false;
    for (const region of regions) {
      const { rect } = region;
      const distance = pointer ? Math.hypot(
        Math.max(rect.left - pointer.x, 0, pointer.x - rect.right),
        Math.max(rect.top - pointer.y, 0, pointer.y - rect.bottom),
      ) : Infinity;
      const proximity = 1 - smooth(distance / (proximityReach * proximityScale));
      const target = focused === region.element ? Math.max(.68, proximity) : proximity;
      const difference = target - region.strength;
      if (!difference) continue;
      const duration = difference > 0 ? 280 : 500;
      region.strength = reduced || Math.abs(difference) < .003 ? target
        : region.strength + Math.sign(difference) * Math.min(Math.abs(difference), elapsed / duration);
      animating ||= region.strength !== target;
      changed = true;
    }
    const nextVisible = regions.some(region => region.strength > 0);
    if (nextVisible && changed) {
      ctx!.clearRect(0, 0, canvas.width, canvas.height);
      const scaleX = canvas.width / bounds.width;
      const scaleY = canvas.height / bounds.height;
      for (const { rect, stamp, strength } of regions) {
        if (!strength) continue;
        const w = stamp.width * scaleX / scale;
        const h = stamp.height * scaleY / scale;
        const x = (rect.left - bounds.left + rect.width / 2) * scaleX;
        const y = (rect.top - bounds.top + rect.height / 2) * scaleY;
        // Fit the whole feather into the viewport when its outer edge would be cropped.
        const left = Math.max(0, x - w / 2);
        const top = Math.max(0, y - h / 2);
        const right = Math.min(canvas.width, x + w / 2);
        const bottom = Math.min(canvas.height, y + h / 2);
        if (right <= left || bottom <= top) continue;
        ctx!.globalAlpha = smooth(strength);
        ctx!.drawImage(stamp, left, top, right - left, bottom - top);
      }
    }
    return { visible: nextVisible, changed, animating };
  }

  function move(event: PointerEvent) {
    if (event.pointerType === 'touch') return;
    pointer = { x: event.clientX, y: event.clientY };
    wake();
  }
  function leave() { pointer = undefined; wake(); }
  function focus(event: FocusEvent) {
    focused = event.target instanceof HTMLElement && event.target.matches(':focus-visible') ? event.target : undefined;
    wake();
  }
  function blur() { focused = undefined; wake(); }
  host.addEventListener('pointermove', move, { passive: true });
  host.addEventListener('pointerleave', leave);
  host.addEventListener('focusin', focus);
  host.addEventListener('focusout', blur);
  host.addEventListener('scroll', invalidate, true);
  window.addEventListener('blur', leave);
  document.fonts.addEventListener('loadingdone', invalidate);
  return {
    canvas, render, invalidate,
    configure(sensitivity: number, size: number) {
      proximityScale = sensitivity / 100;
      if (fieldScale !== size / 100) {
        fieldScale = size / 100;
        invalidate();
      } else wake();
    },
    dispose() {
      observer.disconnect();
      mutations.disconnect();
      host.removeEventListener('pointermove', move);
      host.removeEventListener('pointerleave', leave);
      host.removeEventListener('focusin', focus);
      host.removeEventListener('focusout', blur);
      host.removeEventListener('scroll', invalidate, true);
      window.removeEventListener('blur', leave);
      document.fonts.removeEventListener('loadingdone', invalidate);
      regions = [];
      canvas.width = canvas.height = 0;
    },
  };
}
