---
name: large-folder-perf
description: 'Diagnose and optimize SketchBox Viewer performance on large local folders (5,000+ images). Use when asked to fix lag, slow scrolling, high memory usage, thumbnail loading, or CIELAB color indexing bottlenecks.'
---

# Large Folder Performance Optimization

When optimizing folder loading, grid rendering, or filtering for large directories (e.g., 7,000+ images):

1. **Grid Virtualization**:
   - Render only visible rows/items plus a small overscan buffer instead of mounting all `<img>` nodes at once.
2. **Thumbnail Pipeline (Rust + `asset://`)**:
   - Never decode full-resolution photos (4K–8K) for grid tiles. Use cached `480px` thumbnails generated on demand in Rust and streamed via `asset://`.
3. **Lazy CIELAB Indexing**:
   - Do not block initial folder open with synchronous CIELAB color extraction across thousands of files. Compute colors lazily, in small batches, or only when the color filter is opened.
4. **Verification**:
   - Verify with `npm run build` and `cargo check --manifest-path src-tauri/Cargo.toml --locked`.
