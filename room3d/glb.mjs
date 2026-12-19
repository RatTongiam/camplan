// Binary GLB exporter (works in both Node and browser).
import { buildThreeScene } from './three-scene.mjs';

export async function exportSceneGlb(sceneJson, THREE, GLTFExporter) {
  const { scene } = buildThreeScene(THREE, sceneJson);
  // Strip AmbientLight / HemisphereLight / RectAreaLight before glTF export (glTF only supports directional/point/spot; lights live in scene.json).
  for (let i = scene.children.length - 1; i >= 0; i--) {
    const ch = scene.children[i];
    if (ch.isAmbientLight || ch.isHemisphereLight || ch.isRectAreaLight) scene.remove(ch);
  }
  const exporter = new GLTFExporter();
  return new Promise((resolve, reject) => {
    exporter.parse(
      scene,
      (result) => {
        if (result instanceof ArrayBuffer) resolve(new Uint8Array(result));
        else resolve(new TextEncoder().encode(JSON.stringify(result)));
      },
      (err) => reject(err),
      { binary: true }
    );
  });
}
