import * as THREE from 'three';
import { insideLoop, type Pt } from './editor/outline';
import type { ZoneDef } from './leveldata';
import { DIG_DEPTH, type Terrain } from './terrain';

/** Trigger zones: where they reach, and how they look in the editor and in the live view of a playtest. */

export interface ZoneSpan {
  base: number; // the height it is measured from: the highest ground in it, or the floor of its tunnel
  lo: number; // players are in it from here …
  hi: number; // … up to here
}

const spans = new WeakMap<ZoneDef, { terrain: Terrain; key: string; points: Pt[]; span: ZoneSpan }>();
/** Remembered until the zone or the terrain is replaced, so damage in play doesn't move it. */
export function zoneSpan(t: Terrain, z: ZoneDef): ZoneSpan {
  const key = `${z.x}/${z.z}/${z.y}/${z.h}`, had = spans.get(z);
  if (had && had.terrain === t && had.key === key && had.points === z.points) return had.span;
  let span: ZoneSpan;
  if (z.y !== undefined && t.floorOf(z) < t.at(z.x, z.z)) {
    const base = t.floorOf(z);
    span = { base, lo: base - 1, hi: base + z.h };
  } else {
    let lo = t.at(z.x, z.z), base = lo;
    const { min, max } = zoneBox(z), step = Math.max(t.cell, Math.max(max.x - min.x, max.y - min.y) / 40);
    for (let x = min.x + step / 2; x < max.x; x += step)
      for (let y = min.y + step / 2; y < max.y; y += step) {
        if (!insideLoop(z.points, x - z.x, y - z.z)) continue;
        const h = t.at(x, y);
        lo = Math.min(lo, h);
        base = Math.max(base, h);
      }
    // it goes on in craters, but not in tunnels below
    span = { base, lo: lo - (t.caveRange(min.x, max.x, min.y, max.y) ? 0.5 : DIG_DEPTH + 0.5), hi: base + z.h };
  }
  spans.set(z, { terrain: t, key, points: z.points, span });
  return span;
}

/** From above; y is the z of the world. */
export function zoneBox(z: ZoneDef): THREE.Box2 {
  const b = new THREE.Box2();
  for (const [x, y] of z.points) b.expandByPoint(new THREE.Vector2(x + z.x, y + z.z));
  return b;
}

export const inZone = (s: ZoneSpan, z: ZoneDef, p: { x: number; y: number; z: number }) => p.y >= s.lo && p.y <= s.hi && insideLoop(z.points, p.x - z.x, p.z - z.z);

/** Sign with a name, always as big on the screen. */
function sign(text: string, color: string): THREE.Sprite {
  const c = document.createElement('canvas'), g = c.getContext('2d')!, font = '600 30px "Segoe UI", system-ui, sans-serif';
  g.font = font;
  c.width = Math.ceil(g.measureText(text).width) + 36;
  c.height = 48;
  g.font = font;
  g.fillStyle = 'rgba(16,18,23,0.88)';
  g.strokeStyle = color;
  g.lineWidth = 3;
  g.beginPath();
  g.roundRect(2, 2, c.width - 4, c.height - 4, 10);
  g.fill();
  g.stroke();
  g.fillStyle = '#ffffff';
  g.textBaseline = 'middle';
  g.fillText(text, 18, 25);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthTest: false, transparent: true, fog: false, toneMapped: false, sizeAttenuation: false }));
  s.renderOrder = 920;
  s.scale.set((c.width / 48) * 0.022, 0.022, 1);
  return s;
}

/** A zone as it is drawn: see-through sides, its outline on the ground, and a sign. */
export class ZoneBody {
  readonly group = new THREE.Group();
  /** The outline on the ground, in the world. */
  loop: THREE.Vector3[] = [];
  sign = new THREE.Sprite();
  private key = '';
  private terrain: Terrain | null = null;
  private readonly sides = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  private readonly line = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ transparent: true, depthTest: false, fog: false }));
  private readonly rim = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ transparent: true, fog: false }));

  constructor() {
    this.sides.renderOrder = 890;
    this.line.renderOrder = this.rim.renderOrder = 895;
    for (const o of [this.sides, this.line, this.rim]) o.frustumCulled = false;
    this.group.add(this.sides, this.line, this.rim, this.sign);
  }

  /** `bright` from 0 (as usual) to 1. */
  show(z: ZoneDef, t: Terrain, bright: number) {
    const key = JSON.stringify([z.x, z.z, z.y, z.h, z.points, z.name, z.color]);
    if (key !== this.key || t !== this.terrain) {
      this.key = key;
      this.terrain = t;
      this.build(z, t);
    }
    this.sides.material.opacity = 0.3 + 0.7 * bright;
    this.line.material.opacity = 0.6 + 0.4 * bright;
    this.rim.material.opacity = 0.25 + 0.6 * bright;
  }

  private build(z: ZoneDef, t: Terrain) {
    const { base, lo, hi } = zoneSpan(t, z), tunnel = z.y !== undefined && base < t.at(z.x, z.z), pos: number[] = [], col: number[] = [], rim: THREE.Vector3[] = [];
    this.loop = [];
    z.points.forEach(([ax, az], i) => {
      const [bx, bz] = z.points[(i + 1) % z.points.length], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.5));
      for (let k = 0; k < n; k++) {
        const x = z.x + ax + ((bx - ax) * k) / n, w = z.z + az + ((bz - az) * k) / n;
        this.loop.push(new THREE.Vector3(x, (tunnel ? base : t.at(x, w)) + 0.05, w));
      }
    });
    this.loop.push(this.loop[0].clone());
    const quad = (a: THREE.Vector3, b: THREE.Vector3) => {
      const y = tunnel ? base : Math.max(lo, Math.min(a.y, b.y) - 0.3);
      pos.push(a.x, y, a.z, b.x, y, b.z, b.x, hi, b.z, a.x, y, a.z, b.x, hi, b.z, a.x, hi, a.z);
      for (const alpha of [0.55, 0.55, 0.08, 0.55, 0.08, 0.08]) col.push(1, 1, 1, alpha);
    };
    for (let i = 1; i < this.loop.length; i++) quad(this.loop[i - 1], this.loop[i]);
    for (const p of this.loop) rim.push(new THREE.Vector3(p.x, hi, p.z));
    for (const o of [this.sides, this.line, this.rim]) {
      o.geometry.dispose();
      o.material.color.set(z.color);
    }
    this.sides.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)).setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
    this.line.geometry = new THREE.BufferGeometry().setFromPoints(this.loop);
    this.rim.geometry = new THREE.BufferGeometry().setFromPoints(rim);
    this.dropSign();
    this.sign = sign(z.name, z.color);
    const b = zoneBox(z).getCenter(new THREE.Vector2());
    this.sign.position.set(b.x, hi + 0.2, b.y);
    this.group.add(this.sign);
  }

  private dropSign() {
    this.group.remove(this.sign);
    this.sign.material.map?.dispose();
    this.sign.material.dispose();
  }

  dispose() {
    this.dropSign();
    for (const o of [this.sides, this.line, this.rim]) {
      o.geometry.dispose();
      o.material.dispose();
    }
  }
}
