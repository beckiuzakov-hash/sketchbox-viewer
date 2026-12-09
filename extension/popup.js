const connection = document.querySelector('#connection');
const target = document.querySelector('#target');
const photoButton = document.querySelector('#photo-button');

async function fillPopup() {
  const prefs = await chrome.storage.local.get({ defaultTarget: '', photoButton: false });
  photoButton.checked = prefs.photoButton;
  photoButton.disabled = false;
  let status;
  try {
    status = await chrome.runtime.sendMessage({ type: 'refresh-targets', force: true });
  } catch { /* The status falls back to disconnected. */ }
  connection.dataset.connected = Boolean(status?.connected);
  connection.textContent = status?.connected ? 'Подключено' : 'Запустите SketchBox Viewer';
  for (const entry of status?.entries ?? []) target.add(new Option(entry.name, entry.id));
  if (prefs.defaultTarget && !Array.from(target.options).some(option => option.value === prefs.defaultTarget)) {
    const id = prefs.defaultTarget;
    const name = id.startsWith('project:') ? 'Сохранённый проект' : id.split(/[\\/]/).filter(Boolean).at(-1);
    const option = new Option(name || 'Сохранённое место', id);
    option.disabled = true;
    target.add(option);
  }
  target.value = prefs.defaultTarget;
  target.disabled = !status?.connected;
}

target.addEventListener('change', () => { void chrome.storage.local.set({ defaultTarget: target.value }); });
photoButton.addEventListener('change', () => { void chrome.storage.local.set({ photoButton: photoButton.checked }); });
void fillPopup().catch(() => { connection.textContent = 'Запустите SketchBox Viewer'; });
