# `room3d` Assets & Licensing

All 3D geometry in `room3d/` is **100% original procedural code** written for `camplan` using basic Three.js primitives (boxes, cylinders, capsules, planes, extruded shapes, sine-pleated curtains, and lattice box trusses).

- **No Sweet Home 3D catalog models** are copied or referenced.
- **No third-party character models** are used; people are built procedurally from smooth capsules in `room3d/human.mjs`.
- **Libraries**:
  - `three@0.170.0` (MIT)
  - `three-gpu-pathtracer@0.0.23` (MIT, lazy-loaded for path-traced renders only)
  - `three-mesh-bvh@0.8.3` (MIT, dependency of `three-gpu-pathtracer`)
  - `gltf-validator@2.0.0-dev.3.10` (Apache-2.0, dev/test only)
