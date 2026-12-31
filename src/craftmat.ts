import * as THREE from 'three';
import { bounced } from './light';
import { mirrored, paneMirror, plainMirror } from './mirror';

const SUM = 'vec3 outgoingLight = reflectedLight.directDiffuse';
/** Their lamps are inside or right beside them: without a limit they would turn white. */
const LIMIT = 'reflectedLight.directDiffuse = min(reflectedLight.directDiffuse, diffuseColor.rgb * 1.5);\n';

/** Material for models of one's own whose voxels glow: `glow` of a vertex is how much light of its colour it gives. */
export function shiningMaterial(): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, bounced);
    s.vertexShader = `attribute float glow; varying float vShine;\n${s.vertexShader}`.replace('#include <begin_vertex>', '#include <begin_vertex>\nvShine = glow;');
    s.fragmentShader = `varying float vShine;\n${s.fragmentShader}`
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vShine;')
      .replace(SUM, `${LIMIT}if (vShine > 0.0) {
        reflectedLight.directDiffuse = min(reflectedLight.directDiffuse, diffuseColor.rgb * 0.35);
        reflectedLight.indirectDiffuse = min(reflectedLight.indirectDiffuse, diffuseColor.rgb * 0.35);
      }\n${SUM}`);
  };
  mat.customProgramCacheKey = () => 'shining';
  return mat;
}
/** For their glass, which is a mesh of its own. `alone`: outside of the game there is nothing to mirror. */
export function glassMaterial(alone = false): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: 0.32, depthWrite: false });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, bounced);
    s.fragmentShader = s.fragmentShader.replace(SUM, LIMIT + SUM);
    paneMirror(s, alone ? plainMirror : mirrored);
  };
  mat.customProgramCacheKey = () => 'pane';
  return mat;
}

/** Without anything that belongs to the game, for the editors. */
export const shiningMat = shiningMaterial();
export const glassMat = glassMaterial(true);
