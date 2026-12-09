SketchBox Viewer — Sculptural X / Air Dissolve V04
Approved visual reference, not a production component.
Open sketchbox-x-air-dissolve.html in a browser to inspect Default, Hover and Press.
The inline script is the authoritative renderer (arm(), draw(), seeded field arrays A/B/R/G, and the animation timing). Keep the formulas and seed intact. The 112-unit coordinate system gives an approximately 38px visible default X at a 112px canvas display size. The larger demo is for inspection only.
For compositing over the real workspace, replace the opaque preview output with RGB (97,97,97) and alpha = tone, which reproduces its color over #F2F0EC without a rectangular background.
Adapt lifecycle, accessibility and close action to the existing frontend. Do not modify src-tauri/. Verify only with npm run build in the actual project.
