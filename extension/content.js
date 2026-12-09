(() => {
  const minSize = 140;
  let buttonEnabled = false;
  let hovered;
  let toastTimer;
  let hoverFrame;
  let hoverPoint;
  let lastContext;

  const host = document.createElement('div');
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none';
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = [
    'button,output{box-sizing:border-box;background:#181817;color:#f2f0ec;font-family:"Segoe UI",system-ui,sans-serif}',
    'button{position:fixed;display:grid;place-items:center;width:28px;height:28px;padding:0;border:1px solid #f2f0ec66;font-size:16px;font-weight:700;line-height:1;pointer-events:auto;cursor:pointer}',
    'button:focus-visible{outline:2px solid #f2f0ec;outline-offset:2px}',
    'output{position:fixed;bottom:16px;right:16px;max-width:calc(100% - 32px);padding:7px 10px;border:1px solid #f2f0ec40;font-size:12px;overflow-wrap:anywhere}',
    '[hidden]{display:none}',
  ].join('\n');
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'S';
  button.title = 'Сохранить в SketchBox';
  button.setAttribute('aria-label', button.title);
  button.hidden = true;
  const toast = document.createElement('output');
  toast.hidden = true;
  toast.setAttribute('aria-live', 'polite');
  shadow.append(style, button, toast);
  document.documentElement.append(host);

  function backgroundImage(element) {
    const css = getComputedStyle(element).backgroundImage;
    const url = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/i.exec(css);
    return url && (url[1] ?? url[2] ?? url[3]).trim();
  }

  function srcsetCandidates(srcset) {
    const candidates = [];
    let rest = srcset;
    while (rest) {
      rest = rest.replace(/^[\s,]+/, '');
      const url = /^\S+/.exec(rest)?.[0];
      if (!url) break;
      rest = rest.slice(url.length);
      if (url.endsWith(',')) {
        candidates.push({ url: url.replace(/,+$/, ''), score: 1 });
        continue;
      }
      const comma = rest.indexOf(',');
      const descriptor = (comma < 0 ? rest : rest.slice(0, comma)).trim();
      candidates.push({ url, score: Number.parseFloat(descriptor) || 1 });
      rest = comma < 0 ? '' : rest.slice(comma + 1);
    }
    return candidates;
  }

  function largestSource(candidates) {
    return candidates.reduce((best, candidate) =>
      !best || candidate.score > best.score ? candidate : best, undefined)?.url;
  }

  function imageSource(image) {
    const current = image.currentSrc;
    const picture = image.closest('picture');
    if (picture) {
      const sources = [...picture.querySelectorAll(':scope > source[srcset]')].filter(source =>
        !source.media || matchMedia(source.media).matches);
      for (const source of sources) {
        const candidates = srcsetCandidates(source.getAttribute('srcset'));
        // currentSrc identifies the format and art direction the browser actually selected.
        if (!current || candidates.some(candidate => resolveUrl(candidate.url) === current)) {
          const best = largestSource(candidates);
          if (best) return best;
        }
      }
      if (current) return current;
    }
    return largestSource(srcsetCandidates(image.getAttribute('srcset') || '')) || current || image.getAttribute('src');
  }

  function resolveUrl(rawUrl) {
    if (!rawUrl) return;
    try {
      const url = new URL(rawUrl, document.baseURI).href;
      if (/^(?:https?:\/\/|blob:|data:image\/)/i.test(url)) return url;
    } catch { /* Skip malformed URLs. */ }
  }

  function findImage(x, y, eventPath = [], scanPassiveImages = false) {
    const hits = new Set([...document.elementsFromPoint(x, y), ...eventPath]);
    let background;
    const containsPoint = rect => x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;
    function photoAtPoint(element) {
      const rect = element.getBoundingClientRect();
      if (!containsPoint(rect)) return;
      const url = resolveUrl(imageSource(element));
      if (url) return { element, url, rect };
    }
    for (const hit of hits) {
      if (!(hit instanceof Element) || hit === host) continue;
      const photo = hit.closest('img') || hit.querySelector(':scope > img, :scope > picture > img');
      if (photo instanceof HTMLImageElement) {
        const image = photoAtPoint(photo);
        if (image) return image;
      }
      if (!background) {
        const rect = hit.getBoundingClientRect();
        const url = containsPoint(rect) && resolveUrl(backgroundImage(hit));
        if (url) background = { element: hit, url, rect };
      }
    }
    if (scanPassiveImages) {
      // Hit testing omits images styled with pointer-events: none.
      for (const element of document.images) {
        const rect = element.getBoundingClientRect();
        if (!containsPoint(rect) || getComputedStyle(element).pointerEvents !== 'none' || element.checkVisibility?.() === false) continue;
        const image = photoAtPoint(element);
        if (image) return image;
      }
    }
    return background;
  }

  function hideButton() {
    hovered = undefined;
    button.hidden = true;
  }

  async function save(imageUrl) {
    let message;
    try {
      const result = await chrome.runtime.sendMessage({ type: 'clip-image', imageUrl });
      message = result?.ok ? 'Сохранено в «' + result.label + '»' : result?.error;
    } catch { /* Show the fallback message below. */ }
    clearTimeout(toastTimer);
    toast.textContent = message || 'Не удалось сохранить фото.';
    toast.hidden = false;
    toastTimer = setTimeout(() => { toast.hidden = true; }, 1500);
  }

  window.addEventListener('click', event => {
    if (event.composedPath().includes(host) || !event.altKey || event.button !== 0) return;
    const image = findImage(event.clientX, event.clientY, event.composedPath());
    if (!image) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void save(image.url);
  }, true);

  button.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    if (hovered) void save(hovered.url);
  });

  window.addEventListener('pointermove', event => {
    if (!buttonEnabled || event.pointerType === 'touch' || event.composedPath().includes(host)) return;
    hoverPoint = { x: event.clientX, y: event.clientY, path: event.composedPath() };
    if (hoverFrame) return;
    hoverFrame = requestAnimationFrame(() => {
      hoverFrame = undefined;
      if (!buttonEnabled || !hoverPoint) return;
      const image = findImage(hoverPoint.x, hoverPoint.y, hoverPoint.path);
      if (!image || image.rect.width < minSize || image.rect.height < minSize) {
        hideButton();
        return;
      }
      hovered = image;
      button.style.left = Math.max(4, Math.min(innerWidth - 32, image.rect.right - 34)) + 'px';
      button.style.top = Math.max(4, Math.min(innerHeight - 32, image.rect.top + 6)) + 'px';
      button.hidden = false;
    });
  }, { passive: true });

  function clearHover() {
    hoverPoint = undefined;
    hideButton();
  }

  document.documentElement.addEventListener('pointerleave', clearHover);
  window.addEventListener('scroll', clearHover, { capture: true, passive: true });
  window.addEventListener('resize', clearHover);
  window.addEventListener('blur', clearHover);

  function applyButtonPreference(enabled) {
    buttonEnabled = enabled === true;
    if (!buttonEnabled) clearHover();
  }
  void chrome.storage.local.get({ photoButton: false }).then(({ photoButton }) => applyButtonPreference(photoButton));
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.photoButton) applyButtonPreference(changes.photoButton.newValue);
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id) return false;
    if (message.type === 'context-image') {
      sendResponse(lastContext ? {
        imageUrl: lastContext.imageUrl ?? findImage(lastContext.x, lastContext.y, [], true)?.url,
      } : {});
      return false;
    }
    if (message.type !== 'read-image' || !/^(?:https?:\/\/|blob:|data:image\/)/i.test(message.imageUrl)) return false;
    void readSketchBoxImage(message.imageUrl)
      .then(bytesBase64 => sendResponse({ bytesBase64 }), () => sendResponse({}));
    return true;
  });

  function refreshTargets() {
    void chrome.runtime.sendMessage({ type: 'refresh-targets' }).catch(() => {});
  }
  if (window === window.top) {
    refreshTargets();
    window.addEventListener('focus', refreshTargets);
  }
  window.addEventListener('contextmenu', event => {
    const { clientX: x, clientY: y } = event;
    lastContext = { x, y, imageUrl: findImage(x, y, event.composedPath(), true)?.url };
    refreshTargets();
  }, { capture: true });
})();
