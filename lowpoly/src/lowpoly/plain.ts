import * as THREE from 'three';

/**
 * The voxel game changes the shaders of three.js for its own light as soon as its code is loaded. This is loaded
 * before it, remembers how they were, and puts them back for the low-poly world.
 */
const chunks = { ...THREE.ShaderChunk }, { lambert } = THREE.ShaderLib, was = { vertexShader: lambert.vertexShader, fragmentShader: lambert.fragmentShader, uniforms: { ...lambert.uniforms } };
export function plainShaders() {
  Object.assign(THREE.ShaderChunk, chunks);
  Object.assign(lambert, was);
  delete (THREE.MeshLambertMaterial.prototype as Partial<THREE.MeshLambertMaterial>).onBeforeCompile;
}
