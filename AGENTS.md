# AGENTS.md — SketchBox Viewer

## Stack & Commands
- Frontend: Vite + React + TypeScript (`npm run dev`, `npm run build`).
- Desktop: Tauri v2 + Rust in `src-tauri/` (`cargo check --manifest-path src-tauri/Cargo.toml --locked`, `npm run tauri dev`).
- Run `npm run build` after frontend changes; run `cargo check --manifest-path src-tauri/Cargo.toml --locked` ONLY if files in `src-tauri/` were modified. Read only target files and exact line ranges to minimize token usage.

## Language & Naming
- User-facing UI copy, tooltips, and in-app changelog entries must be in **Russian**.
- Source code, TypeScript/Rust identifiers, comments, and Git commit messages must be in **English**.
- Never use or reference `milanote` in code, comments, branches, or copy.

## Visual & UX Rules
- Tactile editorial aesthetic: warm matte paper `#F2F0EC` with subtle micro-grain, matte charcoal `#181817`.
- Borderless photos (no hard black frames), pure flat color swatches (no grain overlay on swatches), no rounded SaaS pill clutter, no glowing circular status dots.
- Floating bars/popovers must stop pointer/click propagation (`e.stopPropagation()`) so clicks never pass through to underlying photos.
- Preserve instant `0 ms` click-exit from Pure Fullscreen and cursor-anchored `600%` zoom/pan.

## Performance & Desktop Safety
- Support folders with 7,000+ images smoothly: never mount thousands of unvirtualized full-res `<img>` tags or run eager CIELAB indexing on the main thread.
- Use Rust recursive scanning (`scan_image_folder`) and `asset://` streaming. Never modify or commit private signing keys (`C:\Users\becki\.tauri\`).

