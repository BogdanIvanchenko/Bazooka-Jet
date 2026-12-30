import * as THREE from 'three';
import { bounced } from './light';
import type { GlowDef } from './leveldata';
import { PAINT, paintUniforms } from './paint';

/**
 * Glowing walls: lit windows, or the whole wall. The windows are worked out per voxel, by the
 * shader (what is drawn) and by `Windows` (what it lights, and the colour of debris): keep both alike.
 */

/** One side of a wall that shines on what is in front of it. */
export interface GlowPanel {
  at: THREE.Vector3; // middle of the lit part
  out: THREE.Vector3; // where it looks
  half: THREE.Vector2; // half width and half height of the lit part
  light: THREE.Color;
  reach: number;
}

const TRIM_SPACE = 0.45; // kept free at the top of the wall, for its strip
const SHINE = { windows: 60, all: 15 }; // light that a surface of brightness 1 gives

/** Windows along one direction: distance of the first field from the wall's edge, width of a field, their number, voxels in a window. */
type Row = [number, number, number, number];

function row(from: number, length: number, size: number, pitch: number, cell: number): Row {
  if (length < size * 0.9) return [0, 1, 0, 0];
  const count = Math.max(1, Math.floor(length / pitch));
  let n = Math.max(1, Math.round(size / cell));
  if (n > 4) n |= 1; // odd, so the bar is in the middle
  return [from, length / count, count, n];
}
function inRow(k: number, [from, pitch, count, n]: Row, cell: number): boolean {
  const i = Math.floor(((k + 0.5) * cell - from) / pitch);
  if (i < 0 || i >= count) return false;
  const q = k - Math.floor((from + (i + 0.5) * pitch) / cell - n / 2 + 0.5);
  return q >= 0 && q < n && !(n > 4 && q === (n - 1) / 2);
}

/** Where a wall glows. `base` is the height of the ground, `box` may go deeper. */
export class WallGlow {
  private readonly x: Row;
  private readonly y: Row;
  private readonly z: Row;

  constructor(readonly def: GlowDef, readonly box: THREE.Box3, readonly cell: THREE.Vector3, private readonly n: THREE.Vector3, private readonly base: number) {
    const s = box.getSize(new THREE.Vector3()), h = box.max.y - base, w = def.size;
    const room = h - (h > 1 ? TRIM_SPACE + 0.3 : 0.2), tall = Math.min(w * 1.5, room);
    this.x = row(0, s.x, w, w * 2.2, cell.x);
    this.z = row(0, s.z, w, w * 2.2, cell.z);
    this.y = row(base - box.min.y + (h > 1 ? 0.3 : 0.1), Math.max(0, room), Math.max(tall, 0.1), tall * 1.6, cell.y);
  }

  /** Does the voxel at (k, y) of a side glow? `alongZ` for the sides that look along x. */
  lit(alongZ: boolean, k: number, y: number): boolean {
    if (this.def.style === 'all') return true;
    return inRow(y, this.y, this.cell.y) && (alongZ ? inRow(k, this.z, this.cell.z) : inRow(k, this.x, this.cell.x));
  }

  /** The light it gives. `filled` tells which voxels are left; without it, all of them are. */
  panels(filled?: (x: number, y: number, z: number) => boolean): GlowPanel[] {
    const { n, cell, box, def } = this, out: GlowPanel[] = [], widest = Math.max(n.x * cell.x, n.z * cell.z);
    const y0 = Math.max(0, Math.round((this.base - box.min.y) / cell.y));
    for (const alongZ of [true, false]) {
      const count = alongZ ? n.z : n.x, size = alongZ ? cell.z : cell.x;
      if (count * size < widest * 0.2) continue; // the narrow ends hardly give light
      for (const sign of [-1, 1]) {
        const deep = sign < 0 ? 0 : (alongZ ? n.x : n.z) - 1;
        let sum = 0, k0 = Infinity, k1 = -1, v0 = Infinity, v1 = -1;
        for (let y = y0; y < n.y; y++) {
          if (def.style === 'windows' && !inRow(y, this.y, cell.y)) continue;
          for (let k = 0; k < count; k++) {
            if (!this.lit(alongZ, k, y) || (filled && !(alongZ ? filled(deep, y, k) : filled(k, y, deep)))) continue;
            sum++;
            k0 = Math.min(k0, k);
            k1 = Math.max(k1, k);
            v0 = Math.min(v0, y);
            v1 = Math.max(v1, y);
          }
        }
        if (!sum) continue;
        const half = new THREE.Vector2(((k1 + 1 - k0) * size) / 2, ((v1 + 1 - v0) * cell.y) / 2);
        const along = (alongZ ? box.min.z : box.min.x) + ((k0 + k1 + 1) / 2) * size;
        const face = (alongZ ? (sign < 0 ? box.min.x : box.max.x) : sign < 0 ? box.min.z : box.max.z) + sign * 0.03;
        const flux = sum * size * cell.y * SHINE[def.style] * def.power;
        out.push({
          at: new THREE.Vector3(alongZ ? face : along, box.min.y + ((v0 + v1 + 1) / 2) * cell.y, alongZ ? along : face),
          out: new THREE.Vector3(alongZ ? sign : 0, 0, alongZ ? 0 : sign),
          half,
          light: new THREE.Color(def.color).multiplyScalar(flux / (4 * half.x * half.y)),
          reach: Math.min(18, Math.max(half.x, half.y) + 2 + Math.sqrt(flux)),
        });
      }
    }
    return out;
  }

  /** Hands it to a material made by glowMaterial. */
  apply(u: GlowUniforms) {
    const d = this.def;
    u.uGlowStyle.value = d.style === 'all' ? 2 : 1;
    u.uGlow.value.set(d.color);
    u.uGlowPower.value = (d.style === 'all' ? 1.2 : 2) * Math.min(2, Math.sqrt(d.power));
    u.uGlowMin.value.copy(this.box.min);
    u.uGlowMax.value.copy(this.box.max);
    u.uGlowCell.value.copy(this.cell);
    u.uGlowX.value.fromArray(this.x);
    u.uGlowY.value.fromArray(this.y);
    u.uGlowZ.value.fromArray(this.z);
  }
}

export const glowUniforms = () => ({
  ...paintUniforms(),
  uGlowStyle: { value: 0 }, uGlowPower: { value: 0 }, uGlow: { value: new THREE.Color() },
  uGlowMove: { value: new THREE.Vector3() }, // of a door: how far it slid
  uGlowMin: { value: new THREE.Vector3() }, uGlowMax: { value: new THREE.Vector3() }, uGlowCell: { value: new THREE.Vector3(1, 1, 1) },
  uGlowX: { value: new THREE.Vector4() }, uGlowY: { value: new THREE.Vector4() }, uGlowZ: { value: new THREE.Vector4() },
});
export type GlowUniforms = ReturnType<typeof glowUniforms>;

/** Material of a wall that can glow. For walls that aren't rotated. */
export function glowMaterial(uniforms: GlowUniforms, p: THREE.MeshLambertMaterialParameters = {}): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial(p);
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms, bounced);
    s.vertexShader = `varying vec3 vGlowP, vGlowN; uniform vec3 uGlowMove;\n${s.vertexShader}`
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlowP = (modelMatrix * vec4(position, 1.0)).xyz - uGlowMove; vGlowN = normal;');
    s.fragmentShader = `varying vec3 vGlowP, vGlowN;
      uniform int uGlowStyle; uniform float uGlowPower; uniform vec3 uGlow, uGlowMin, uGlowMax, uGlowCell; uniform vec4 uGlowX, uGlowY, uGlowZ;
      bool glowRow(float k, vec4 r, float cell) {
        float i = floor(((k + 0.5) * cell - r.x) / r.y);
        if (i < 0.0 || i >= r.z) return false;
        float q = k - floor((r.x + (i + 0.5) * r.y) / cell - r.w * 0.5 + 0.5);
        return q > -0.5 && q < r.w - 0.5 && !(r.w > 4.5 && abs(q - (r.w - 1.0) * 0.5) < 0.25);
      }
      bool glows() {
        if (uGlowStyle != 1) return uGlowStyle == 2;
        vec3 N = vGlowN, edge = mix(uGlowMin, uGlowMax, step(0.0, N));
        if (abs(N.y) > 0.5 || abs(dot(vGlowP - edge, N)) > 0.01) return false; // only the outer sides
        vec3 k = floor((vGlowP - N * uGlowCell * 0.5 - uGlowMin) / uGlowCell);
        return glowRow(k.y, uGlowY, uGlowCell.y) && (abs(N.x) > 0.5 ? glowRow(k.z, uGlowZ, uGlowCell.z) : glowRow(k.x, uGlowX, uGlowCell.x));
      }
      ${PAINT}
      ${s.fragmentShader}`
      .replace('#include <color_fragment>', `#include <color_fragment>
        #ifndef USE_COLOR
          if (uPaintN > 0) {
            vec3 k = floor((vGlowP - vGlowN * uGlowCell * 0.5 - uGlowMin) / uGlowCell + 0.001);
            diffuseColor.rgb = mix(diffuseColor.rgb, paintAt(uGlowMin + (k + 0.5) * uGlowCell, uGlowCell), uPaintK.w);
          }
        #endif`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        if (glows()) {
          float k = 1.0;
          #ifdef USE_COLOR
            k = min(1.0, max(max(vColor.r, vColor.g), vColor.b) / max(max(max(uGlow.r, uGlow.g), uGlow.b), 0.01)); // broken voxels are darker
          #else
            diffuseColor.rgb = uGlow;
          #endif
          totalEmissiveRadiance += uGlow * uGlowPower * k;
        }`);
  };
  mat.customProgramCacheKey = () => 'glow';
  return mat;
}
