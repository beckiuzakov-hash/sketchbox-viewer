---
name: release-viewer
description: 'Release a new version of SketchBox Viewer (Windows Tauri v2 + auto-updater). Use when asked to bump version, prepare or publish a release (e.g., v0.1.1), update patch notes, and push a release tag.'
---

# Release SketchBox Viewer

Follow these steps in order when preparing or publishing a new release:

1. **Sync with remote**:
   - Run `git status` and check for remote changes (`git pull --rebase origin main`) so GitHub-edited files like `README.md` do not conflict.
2. **Verify version consistency**:
   - Ensure the target `X.Y.Z` version matches in:
     - `package.json`
     - `src-tauri/tauri.conf.json`
     - `src-tauri/Cargo.toml`
3. **Update in-app changelog**:
   - Add or verify the Russian release entry for `vX.Y.Z` in the app's changelog/About data file.
4. **Run verification checks**:
   - Run `npm run build`
   - Run `cargo check --manifest-path src-tauri/Cargo.toml --locked`
   - Do not push if either check fails.
5. **Commit, push, and tag**:
   - Commit changes with a clear English message (e.g., `Release vX.Y.Z`).
   - Run `git push origin main`
   - Only when the user confirms they are ready to publish the installer, run:
     - `git tag vX.Y.Z`
     - `git push origin vX.Y.Z`
   - Remind the user that GitHub Actions will build `.exe`, `.msi`, and `latest.json` for auto-updating.
