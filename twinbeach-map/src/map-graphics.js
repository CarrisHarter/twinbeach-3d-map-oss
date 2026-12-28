import * as THREE from "three";

// All resources belong to this map, but many meshes share the same material,
// geometry or uniform. InstancedMesh also owns its own instance buffers.
export function disposeScene(scene) {
  const owned = new Set();
  const texture = value => {
    if (value?.isTexture) owned.add(value);
    if (Array.isArray(value)) value.forEach(texture);
  };
  scene.traverse(node => {
    if (node.isInstancedMesh) owned.add(node);
    if (node.geometry) owned.add(node.geometry);
    if (!node.material) return;
    for (const material of [node.material].flat()) {
      if (!material || owned.has(material)) continue;
      owned.add(material);
      Object.values(material).forEach(texture);
      for (const uniform of Object.values(material.uniforms || {})) texture(uniform.value);
    }
  });
  for (const resource of owned) resource.dispose();
  scene.clear();
}

export function createRenderer(scope) {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", { antialias: true, powerPreference: "high-performance", alpha: true });
  if (!gl || gl.isContextLost()) throw new Error("WebGL unavailable");
  scope.defer(() => {
    canvas.remove();
    if (!gl.isContextLost()) gl.getExtension("WEBGL_lose_context")?.loseContext();
  });
  const renderer = new THREE.WebGLRenderer({ canvas, context: gl, antialias: true, powerPreference: "high-performance" });
  scope.defer(() => renderer.dispose());
  scope.listen(canvas, "webglcontextlost", event => {
    // Release this generation, including Three's restore handler. Only a
    // visitor retry creates a new canvas, even if the old context recovers.
    event.preventDefault();
    scope.fail();
  });
  return renderer;
}
