importScripts('image-bytes.js');

const bridge = 'http://127.0.0.1:47821';
const rootMenu = 'sketchbox';
const activeMenu = 'active';
let targets = {};
let menuSignature;
let menuUpdate = Promise.resolve();
let activeRefresh;
let lastRefresh = 0;
let badgeTimer;

function destinations() {
  const seen = new Set();
  return [...(targets.projects ?? []), ...(targets.recentFolders ?? [])].filter(target => {
    if (!target.id || !target.name || seen.has(target.id)) return false;
    seen.add(target.id);
    return true;
  });
}

async function request(path, body) {
  let response;
  try {
    response = await fetch(bridge + '/api/' + path, {
      ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(body ? 26000 : 2500),
    });
  } catch {
    throw new Error('Запустите SketchBox Viewer');
  }
  const data = await response.json();
  if (!response.ok || data.ok === false) {
    const error = new Error(data.error || 'Не удалось сохранить фото.');
    error.bridgeRejected = true;
    throw error;
  }
  return data;
}

function createMenu(options) {
  return new Promise((resolve, reject) => {
    chrome.contextMenus.create({ ...options, contexts: ['image', 'link', 'page'] }, () => {
      if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
      else resolve();
    });
  });
}

function updateMenus(force = false) {
  const update = menuUpdate.then(async () => {
    const entries = destinations();
    const signature = JSON.stringify(entries);
    if (!force && signature === menuSignature) return;
    menuSignature = undefined;
    await chrome.contextMenus.removeAll();
    await createMenu({ id: rootMenu, title: 'Сохранить в SketchBox' });
    await createMenu({ id: activeMenu, title: 'Активная папка', parentId: rootMenu });
    for (const target of entries) {
      await createMenu({ id: 'target:' + target.id, title: target.name, parentId: rootMenu });
    }
    menuSignature = signature;
  });
  menuUpdate = update.catch(() => {});
  return update;
}

function refreshTargets(force = false) {
  if (activeRefresh) return activeRefresh;
  if (!force && Date.now() - lastRefresh < 2000) return Promise.resolve(undefined);
  lastRefresh = Date.now();
  activeRefresh = (async () => {
    let connected = true;
    try {
      targets = await request('targets');
    } catch {
      connected = false;
    }
    try { await updateMenus(); } catch (error) { console.error(error); }
    return { connected, entries: destinations() };
  })().finally(() => { activeRefresh = undefined; });
  return activeRefresh;
}

function flashBadge(success) {
  clearTimeout(badgeTimer);
  void chrome.action.setBadgeBackgroundColor({ color: success ? '#45624C' : '#9E493D' });
  void chrome.action.setBadgeText({ text: success ? '✓' : '!' });
  badgeTimer = setTimeout(() => { void chrome.action.setBadgeText({ text: '' }); }, 1500);
}

function filename(imageUrl) {
  try {
    const url = new URL(imageUrl);
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      return decodeURIComponent(url.pathname.split('/').at(-1)) || 'image';
    }
  } catch { /* Keep the generic filename. */ }
  return 'image';
}

async function readViaPage(imageUrl, tabId, frameId) {
  if (tabId != null) {
    try {
      const result = await chrome.tabs.sendMessage(tabId, { type: 'read-image', imageUrl }, { frameId: frameId ?? 0 });
      if (result?.bytesBase64) return result.bytesBase64;
    } catch { /* Restricted pages and cross-origin images can use the worker instead. */ }
  }
  return readSketchBoxImage(imageUrl);
}

async function clip({ imageUrl, targetFolder, tabId, frameId }) {
  try {
    if (!/^(?:https?:\/\/|data:image\/|blob:)/i.test(imageUrl)) {
      throw new Error('Этот источник фото недоступен.');
    }
    const status = await refreshTargets(true);
    if (!status.connected) throw new Error('Запустите SketchBox Viewer');
    const fileName = filename(imageUrl);
    const targetId = targetFolder || targets.activeFolder || targets.activeProject;
    if (!targetId) throw new Error('Откройте папку или проект в SketchBox Viewer.');
    const payload = { targetFolder: targetId, imageUrl, fileName };
    if (/^https?:\/\//i.test(imageUrl)) {
      try {
        await request('clip', payload);
      } catch (error) {
        if (!error.bridgeRejected) throw error;
        await request('clip', { targetFolder: targetId, fileName, bytesBase64: await readViaPage(imageUrl, tabId, frameId) });
      }
    } else {
      await request('clip', { targetFolder: targetId, fileName, bytesBase64: await readViaPage(imageUrl, tabId, frameId) });
    }
    flashBadge(true);
    const label = destinations().find(target => target.id === targetId)?.name
      || targetId.split(/[\\/]/).filter(Boolean).at(-1)
      || 'Активная папка';
    return { ok: true, label };
  } catch (error) {
    flashBadge(false);
    return { ok: false, error: error.message };
  }
}

async function initializeMenus() {
  try { await updateMenus(true); } catch (error) { console.error(error); }
  await refreshTargets(true);
}

chrome.runtime.onInstalled.addListener(() => { void initializeMenus(); });
chrome.runtime.onStartup.addListener(() => {
  void chrome.action.setBadgeText({ text: '' });
  void initializeMenus();
});

async function contextImage(info, tabId) {
  if (info.srcUrl) return info.srcUrl;
  if (tabId == null) return;
  try {
    const result = await chrome.tabs.sendMessage(tabId, { type: 'context-image' }, { frameId: info.frameId ?? 0 });
    return result?.imageUrl;
  } catch { /* Restricted browser pages have no content script. */ }
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const id = String(info.menuItemId);
  if (id !== activeMenu && !id.startsWith('target:')) return;
  void contextImage(info, tab?.id).then(imageUrl => {
    if (!imageUrl) {
      flashBadge(false);
      return;
    }
    return clip({
      imageUrl, targetFolder: id === activeMenu ? null : id.slice('target:'.length),
      tabId: tab?.id, frameId: info.frameId,
    });
  });
});
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'refresh-targets') {
    void refreshTargets(message.force === true).then(sendResponse);
    return true;
  }
  if (message.type === 'clip-image') {
    void chrome.storage.local.get({ defaultTarget: '' }).then(({ defaultTarget }) => clip({
      imageUrl: message.imageUrl, targetFolder: defaultTarget || null,
      tabId: sender.tab?.id, frameId: sender.frameId,
    })).then(sendResponse, () => sendResponse({ ok: false, error: 'Не удалось сохранить фото.' }));
    return true;
  }
  return false;
});
