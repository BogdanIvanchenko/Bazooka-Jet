import * as THREE from 'three';
import { CONFIG, onConfig } from './config';
import { cutaway, treeCut } from './cutaway';
import { needed } from './light';
import { AIR } from './grass';
import { JOLT, JOLTS } from './jolt';

export * from './growth';

export const TREE_TYPES = ['oak', 'pine', 'birch', 'sakura', 'palm'] as const;
/** Bushes are trees too: they grow, move and break like them. */
export const BUSH_TYPES = ['silvergrass', 'evergreen', 'umbrella'] as const;
export const PLANT_TYPES = [...TREE_TYPES, ...BUSH_TYPES] as const;
export type TreeType = (typeof PLANT_TYPES)[number];
export const isBush = (t: TreeType) => (BUSH_TYPES as readonly string[]).includes(t);
/** How a tree looks. The same settings always give the same tree. */
export interface TreeLook {
  type: TreeType;
  h: number; // height, metres
  w: number; // width of the crown
  trunk: number; // thickness of the trunk near the ground
  bare: number; // how much of the height has no leaves, 0–1
  leaves: number; // how dense they are, 0–1; 0 = none
  branches: number; // how many there are, 0–1
  forks: number; // how often they branch again, 1–4
  rise: number; // the way they grow: degrees up from level
  bend: number; // how crooked the trunk is, 0–1
  sway: number; // how much it moves in the wind, 0–1
  voxel: number; // size of the voxels, metres; big trees get bigger ones, see treeVoxel
  leaf: string;
  leaf2: string;
  bark: string;
  bark2: string;
  falls: boolean; // leaves come off and fall
  fallRate: number; // how many, per second
  fallSize: number; // how long they are, metres
  seed: number; // which of the trees with these settings
  turn: number; // degrees; a fallen one lies that way, at 0 towards +z
  fallen?: true; // it lies on the ground, with its roots torn out
  bald?: true; // without its leaves, however many `leaves` says
}
/** (x, z) is where the trunk stands. */
export interface TreeDef extends TreeLook {
  x: number;
  z: number;
  y?: number;
}

export const TREE = { h: [0.4, 14], w: [0.5, 12], trunk: [0.1, 1.5], bare: [0, 0.9], forks: [1, 4], rise: [-40, 75], fallRate: [0.5, 20], fallSize: [0.03, 0.4], most: 300, seeds: 999, voxels: [0.04, 0.05, 0.0625, 0.08, 0.1, 0.125, 0.167, 0.25] } as const;
export const TREE_NAMES: Record<TreeType, string> = { oak: 'Oak', pine: 'Pine', birch: 'Birch', sakura: 'Sakura', palm: 'Palm', silvergrass: 'Silvergrass', evergreen: 'Evergreen bush', umbrella: 'Umbrella bush' };
const START: Record<TreeType, Omit<TreeLook, 'type' | 'seed' | 'turn'>> = {
  // green stalks that stand close together and arch outwards; its trunk is the clump on the ground
  silvergrass: { h: 1.8, w: 3.2, trunk: 0.9, bare: 0.3, leaves: 0.6, branches: 0.15, forks: 3, rise: 50, bend: 0.5, sway: 0.7, voxel: 0.04, leaf: '#3f6b22', leaf2: '#93bd4a', bark: '#24402a', bark2: '#5d8047', falls: false, fallRate: 1, fallSize: 0.12 },
  // a low dome of shoots full of needles
  evergreen: { h: 1.3, w: 2.2, trunk: 0.14, bare: 0.05, leaves: 0.65, branches: 0.5, forks: 2, rise: 15, bend: 0.4, sway: 0.25, voxel: 0.04, leaf: '#1d4a20', leaf2: '#6fa838', bark: '#4a3a2c', bark2: '#80623c', falls: false, fallRate: 1, fallSize: 0.05 },
  // many crooked stems from one foot, and a wide crown on top
  umbrella: { h: 3.4, w: 4.4, trunk: 0.24, bare: 0.42, leaves: 0.6, branches: 0.5, forks: 3, rise: 50, bend: 0.5, sway: 0.5, voxel: 0.0625, leaf: '#2a4c1c', leaf2: '#7ba548', bark: '#5d4c3e', bark2: '#a08a74', falls: false, fallRate: 2, fallSize: 0.1 },
  oak: { h: 6, w: 5.6, trunk: 0.5, bare: 0.28, leaves: 0.6, branches: 0.5, forks: 3, rise: 25, bend: 0.4, sway: 0.5, voxel: 0.1, leaf: '#2b3b1a', leaf2: '#66743a', bark: '#3b3027', bark2: '#6a5a49', falls: false, fallRate: 3, fallSize: 0.16 },
  pine: { h: 7.5, w: 3.6, trunk: 0.3, bare: 0.14, leaves: 0.6, branches: 0.5, forks: 2, rise: -8, bend: 0.08, sway: 0.4, voxel: 0.1, leaf: '#22392a', leaf2: '#587a52', bark: '#3f2f26', bark2: '#74573f', falls: false, fallRate: 3, fallSize: 0.1 },
  birch: { h: 7, w: 3.4, trunk: 0.2, bare: 0.3, leaves: 0.5, branches: 0.5, forks: 3, rise: 45, bend: 0.3, sway: 0.7, voxel: 0.1, leaf: '#4b6326', leaf2: '#98a14a', bark: '#d8d4ca', bark2: '#2b2826', falls: false, fallRate: 3, fallSize: 0.13 },
  sakura: { h: 5, w: 6.4, trunk: 0.45, bare: 0.3, leaves: 0.75, branches: 0.6, forks: 3, rise: 20, bend: 0.55, sway: 0.5, voxel: 0.1, leaf: '#d9809f', leaf2: '#fbe0ea', bark: '#33241f', bark2: '#6d534b', falls: true, fallRate: 8, fallSize: 0.12 },
  palm: { h: 5.5, w: 4.8, trunk: 0.26, bare: 0, leaves: 0.6, branches: 0.5, forks: 3, rise: 30, bend: 0.5, sway: 0.7, voxel: 0.08, leaf: '#2c5122', leaf2: '#748a3c', bark: '#65533f', bark2: '#94815f', falls: false, fallRate: 1, fallSize: 0.25 },
};
export const defaultTree = (type: TreeType, seed = 1): TreeLook => ({ type, ...START[type], seed, turn: 0 });

/** How strongly all trees answer to the wind. */
const wind = { value: 1 };
onConfig(() => (wind.value = CONFIG.objects.tree.wind / 100));

/**
 * Trees in the wind. `aSway.x` says how high up a vertex is: the whole tree leans and rocks.
 * `aSway.y` says how far out on the branches: these go up and down on their own, and the leaves flutter.
 */
function swaying<T extends THREE.Material>(mat: T): T {
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uBreeze: AIR.wind, uGust: AIR.phase, uTree: wind, ...JOLTS, ...needed });
    s.vertexShader = `${JOLT}uniform vec4 uBreeze; uniform float uGust, uTree; attribute vec2 aSway;\n${s.vertexShader}`.replace('#include <begin_vertex>', `#include <begin_vertex>
      vec2 root = modelMatrix[3].xz, dir = uBreeze.xy, across = vec2(-dir.y, dir.x), sway = aSway * uTree;
      float down = dot(root, dir), side = dot(root, across);
      float wave = sin(down * 0.6 + side * 0.15 - uGust) + 0.4 * sin(down * 1.3 + side * 1.9 - uGust * 2.2);
      transformed.xz += sway.x * (dir * (uBreeze.z * 0.45 + uBreeze.w * 0.95 * wave) + across * uBreeze.w * 0.4 * sin(side + down * 0.7 - uGust * 1.6));
      // gusts run through the crown
      vec2 at = position.xz + root;
      float gust = dot(at, dir) * 1.1 + dot(at, across) * 0.7 + position.y * 0.5, bough = sin(gust - uGust * 1.4) + 0.5 * sin(gust * 2.3 - uGust * 3.0);
      transformed.y += sway.y * uBreeze.w * 0.42 * bough;
      transformed.xz += sway.y * dir * (uBreeze.z * 0.12 + uBreeze.w * 0.4 * sin(gust * 1.3 - uGust * 2.0));
      transformed += sway.y * uBreeze.w * 0.14 * sin(position.yzx * 5.0 - uGust * 7.0);
      if (uJoltN > 0.0) {
        // an explosion: the whole tree leans away and swings back, the branches faster, and the leaves tremble
        vec3 P = position + modelMatrix[3].xyz, one = jolts(P, 0.7), many = jolts(P, 1.7);
        transformed.xz += aSway.x * 1.1 * one.xz;
        transformed += aSway.y * (0.9 * many + 0.35 * length(many) * sin(position.yzx * 7.0 + uJolt[0].w * 26.0));
      }`);
  };
  mat.customProgramCacheKey = () => 'tree-shadow';
  return mat;
}
export const treeMat = cutaway(swaying(new THREE.MeshLambertMaterial({ vertexColors: true })), 'tree', treeCut);
/** The same movement for a material that only says where trees are. */
export const treeDepth = <T extends THREE.Material>(mat: T): T => cutaway(swaying(mat), 'tree-depth', treeCut);
export const treeShadow = swaying(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }));
