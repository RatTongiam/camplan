# `room3d`

Pure JS procedural 3D room, GLB exporter, 1:50 SVG plan generator, and browser GPU path tracer (`three-gpu-pathtracer`).

## Cache-busting

To force browsers to fetch updated `room3d/` modules, bump `?v=f17h` in the `<script type="importmap">` block of `index.html` and in `room3d/viewer.mjs` (theme JSON fetch).

## Tests

```bash
node --test room3d/test/*.test.mjs
```
