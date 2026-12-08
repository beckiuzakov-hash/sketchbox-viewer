# SketchBox Viewer

## Windows desktop

Install Node.js, the stable Rust MSVC toolchain, Microsoft C++ Build Tools with the
**Desktop development with C++** workload and a Windows SDK, and the WebView2
Runtime. See the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

```powershell
npm ci
npm run build
cargo check --manifest-path src-tauri/Cargo.toml --locked
npm run tauri dev
```

From the desktop app, use **Открыть папку** or drop a folder onto the window.
The recursive scanner reads JPEG, PNG, WebP and GIF files using the current Windows
user’s access. It skips unreadable subfolders and directory junctions encountered
during traversal. The gallery reads image bytes directly through Tauri’s asset protocol.

Use **Настройки → Поверх окон** to pin the window. After installation, choose
**Open with → SketchBox Viewer** in Explorer for JPG, JPEG, PNG or WebP images.
Windows lets you set the default app per extension if you want to open those files
by double-clicking them. The selected image opens in the viewer’s Cover Flow.

## Signed releases and updates

1. Run `npm run tauri -- signer generate -w "${env:USERPROFILE}/.tauri/sketchbox-viewer.key"`
   in PowerShell and keep the private key and its password backed up securely.
2. Replace `REPLACE_WITH_TAURI_SIGNING_PUBLIC_KEY` in `src-tauri/tauri.conf.json`
   with the contents of the generated `.key.pub` file. Use the same signing key
   for subsequent releases so installed copies can verify updates.
3. In the GitHub repository under **Settings → Secrets and variables → Actions**,
   set `TAURI_SIGNING_PRIVATE_KEY` to the private key file’s **contents**. Set
   `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` to its password if one was used.
4. Commit the public key, push the branch, and push a version tag. The release
   workflow derives the installer version from the tag and uploads the signed
   NSIS and MSI installers and `latest.json`. The desktop checks on launch
   and via **Настройки → Проверить обновления**.

```powershell
git tag v0.1.0
git push origin v0.1.0
```

To publish the local repository using an authenticated GitHub CLI account, run
`gh auth login` if needed, then `gh repo create sketchbox-viewer --public --source=. --push`.
If you already created the public repository under `beckiuzakov-hash`, use:

```powershell
git remote add origin https://github.com/beckiuzakov-hash/sketchbox-viewer.git
git push -u origin HEAD
```

If you publish under another account or repository name, update the endpoint in
`src-tauri/tauri.conf.json` before building the installers. See the
[Tauri updater guide](https://v2.tauri.app/plugin/updater/).

## Browser

Локальный просмотрщик фотографий и доска референсов.

1. Выполните npm install.
2. Запустите npm run dev и откройте http://127.0.0.1:5174.
3. В VS Code задача Start SketchBox Viewer запускается при открытии доверенной папки после разрешения автоматических задач.

Карусель проектов, галерея и свободный холст с вложенными досками, локальными папками, заметками с фото и фильтрами. Полноэкранный просмотр поддерживает колесо, панорамирование, клавиатуру и жесты на сенсорном экране.

Проекты и фото сохраняются в IndexedDB. Настройки, текущий проект и профиль автора хранятся в localStorage. Имя в шапке меняет автора новых заметок и фото на этом устройстве. Другие устройства используют собственные локальные данные. Папки открываются через showDirectoryPicker в поддерживающих браузерах, а выбор отдельных файлов доступен как запасной вариант. Предпросмотр файлов из папки не импортирует их в проект.
