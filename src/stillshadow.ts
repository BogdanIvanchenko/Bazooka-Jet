import * as THREE from 'three';
import { BOX_SHEET, bounced } from './light';

/**
 * Shadow maps that keep what stands still. three.js draws every object into every shadow map
 * again each time. Here each light has a second map with only the things that don't move: it is
 * copied, and what moves is drawn on top. Whether something moves is seen from what it does, so
 * doors, walls that are shot at and trees that fall need no care: as long as they change they are
 * drawn anew, and soon after they stop they are kept.
 * The shadow maps come out the same, except that trees swaying in the wind move 30 times a second.
 * Those of soft boxes are gathered on one sheet, see BOX_SHEET.
 */

const CALM = 400; // ms without a change until something is kept
const JOIN = 250; // ms between two times that things are added to what is kept
const SWAY = 1000 / 31; // ms between two pictures of swaying trees
const HELD = 2; // a light that stood still for so many drawings gets a map to keep at once when it moved on

type Caster = THREE.Mesh & Partial<Pick<THREE.InstancedMesh, 'instanceMatrix' | 'count' | 'isInstancedMesh'>> & { isSkinnedMesh?: true };
interface Seen {
  o: Caster;
  place: Float32Array; // its matrix
  shape: number[]; // tells whether its geometry changed
  since: number; // when it last changed
  settled: boolean;
  sways: boolean; // its shader moves it
  round: number; // when it was last there
  mid: THREE.Vector3;
  r: number; // metres around `mid`, Infinity if unknown
}
type Lamp = THREE.DirectionalLight | THREE.SpotLight | THREE.PointLight;
interface Kept {
  key: number[]; // where the light is
  held: number; // how many times it was drawn from there
  still: THREE.WebGLRenderTarget | null;
  swaying: THREE.WebGLRenderTarget | null; // the same with the trees
  good: boolean; // `still` can be used
  trees: number; // when `swaying` was drawn, 0 = has to be drawn
  drawn: number; // when the light's own map was
  more: boolean; // something that moves is in it
  joined: Seen[]; // still to be drawn into `still`
}

const NONE: THREE.Object3D[] = [];
const WARM = 3; // drawings: in the first ones three.js doesn't know yet how many lights there are, and that is part of a shader
/** Things of one kind share the shader that draws them into the map of a lantern. */
const kindOf = (o: Caster): string => {
  const m = o.material as THREE.MeshLambertMaterial, g = o.geometry.attributes;
  return [o.customDistanceMaterial?.id ?? '', !!o.isInstancedMesh, !!(o as unknown as THREE.InstancedMesh).instanceColor, !!o.isSkinnedMesh, m.shadowSide ?? m.side, !!m.map, !!m.alphaMap, m.alphaTest > 0, g.color?.itemSize ?? 0, !!g.uv1, !!g.tangent].join();
};
const UP = new THREE.Vector3(0, 1, 0);
const shapeOf = (o: Caster): number[] => {
  const g = o.geometry, p = g.getAttribute('position') as THREE.BufferAttribute;
  return [g.id, p.version, g.index?.version ?? -1, g.drawRange.start, g.drawRange.count, o.isInstancedMesh ? o.instanceMatrix!.version : -1, o.isInstancedMesh ? o.count! : -1, (o.material as THREE.Material).userData.as ?? (o.material as THREE.Material).id];
};
/** Is it still what `shapeOf` said? Without making a list, as this is asked for everything in every frame. */
const sameShape = (o: Caster, s: number[]): boolean => {
  const g = o.geometry, { userData, id } = o.material as THREE.Material;
  return s[0] === g.id && s[1] === (g.attributes.position as THREE.BufferAttribute).version && s[2] === (g.index?.version ?? -1) && s[3] === g.drawRange.start && s[4] === g.drawRange.count
    && s[5] === (o.isInstancedMesh ? o.instanceMatrix!.version : -1) && s[6] === (o.isInstancedMesh ? o.count! : -1) && s[7] === (userData.as ?? id);
};
const same = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

const now32 = new Float32Array(16);

export class StillShadows {
  /** Off: all is drawn anew each time, to compare. */
  on = true;
  private readonly seen = new Map<Caster, Seen>();
  private readonly lights = new Map<Lamp, Kept>();
  private round = 0;
  private joinedAt = 0;
  private cold: Caster[] = []; // not yet looked at by `warm`
  private readonly warmed = new Map<string, number>(); // how many times each kind was drawn for that
  private count = ''; // of the lights
  private readonly scrap = new THREE.WebGLRenderTarget(1, 1, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  private readonly sheet = new THREE.WebGLRenderTarget(BOX_SHEET.size * BOX_SHEET.across, BOX_SHEET.size * BOX_SHEET.down, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
  private readonly draw: THREE.WebGLShadowMap['render'];
  private readonly root = Object.assign(new THREE.Object3D(), { layers: { test: () => false } }) as unknown as THREE.Scene;

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene) {
    const map = renderer.shadowMap;
    bounced.uBoxMaps.value = this.sheet.texture;
    this.draw = map.render.bind(map);
    map.render = (lights, s, camera) => {
      if (s !== this.scene) this.draw(lights, s, camera);
      else if (map.enabled && (map.autoUpdate || map.needsUpdate)) {
        this.update(lights as Lamp[], camera);
        map.needsUpdate = false;
      }
    };
  }

  /** Everything is drawn anew. */
  forget() {
    for (const k of this.lights.values()) Object.assign(k, { good: false, trees: 0, key: [] });
    this.count = '';
  }

  private update(lights: Lamp[], camera: THREE.Camera) {
    const now = performance.now();
    this.watch(now, camera);
    for (const [l, k] of this.lights) if (!l.parent) {
      k.still?.dispose();
      k.swaying?.dispose();
      this.lights.delete(l);
    }
    const target = this.renderer.getRenderTarget(), face = this.renderer.getActiveCubeFace(), level = this.renderer.getActiveMipmapLevel();
    this.warm(lights, camera);
    for (const l of lights) if ((l.shadow.autoUpdate || l.shadow.needsUpdate) && this.light(l, now, camera) && l instanceof THREE.SpotLight) this.gather(l);
    this.renderer.setRenderTarget(target, face, level);
  }

  /**
   * The graphics card gets the shaders for the light of lanterns and fires as soon as there is one in the level. Otherwise
   * the game would stop for a moment when a player comes near it for the first time.
   */
  private warm(lights: Lamp[], camera: THREE.Camera) {
    const lamp = lights.find((l) => l instanceof THREE.PointLight), count = lights.map((l) => l.type).join();
    if (count !== this.count) {
      this.count = count;
      this.warmed.clear();
      this.cold = [...this.seen.keys()];
    }
    if (!lamp || !this.cold.length) return;
    const one = new Map<string, Caster>();
    this.cold = this.cold.filter((o) => {
      if (!this.seen.has(o)) return false;
      const kind = kindOf(o);
      if ((this.warmed.get(kind) ?? 0) >= WARM) return false;
      if (!one.has(kind)) one.set(kind, o);
      return true;
    });
    if (!one.size) return;
    const list = [...one.values()], culled = list.map((o) => o.frustumCulled), due = lamp.shadow.needsUpdate;
    for (const o of list) o.frustumCulled = false; // those far away too
    this.put(lamp, list.map((o) => this.seen.get(o)!), this.scrap, true, camera);
    list.forEach((o, i) => (o.frustumCulled = culled[i]));
    lamp.shadow.needsUpdate = due;
    for (const kind of one.keys()) this.warmed.set(kind, (this.warmed.get(kind) ?? 0) + 1);
  }

  // ---------- what moves ----------

  /** Finds all that casts shadows, and tells the lights what changed. */
  private watch(now: number, camera: THREE.Camera) {
    const round = ++this.round, ready: Seen[] = [], join = now - this.joinedAt > JOIN;
    const look = (o: THREE.Object3D) => {
      if (!o.visible) return;
      if (o.castShadow && (o as Caster).isMesh && o.layers.test(camera.layers)) this.one(o as Caster, now, round, join ? ready : null);
      for (const c of o.children) look(c);
    };
    look(this.scene);
    for (const [o, s] of this.seen) if (s.round !== round) {
      this.left(s);
      this.seen.delete(o);
    }
    if (!ready.length) return;
    this.joinedAt = now;
    for (const s of ready) s.settled = true;
    const trees = ready.some((s) => s.sways), still = ready.filter((s) => !s.sways);
    for (const k of this.lights.values()) {
      if (trees) k.trees = 0;
      if (k.good) k.joined.push(...still);
    }
  }

  private one(o: Caster, now: number, round: number, ready: Seen[] | null) {
    if (!o.geometry.getAttribute('position') || (o.isInstancedMesh && !o.count)) return;
    const place = o.matrixWorld.elements;
    let s = this.seen.get(o);
    if (!s) this.cold.push(o);
    if (!s) this.seen.set(o, (s = { o, place: new Float32Array(place), shape: shapeOf(o), since: now, settled: false, sways: !!o.customDepthMaterial, round, mid: new THREE.Vector3(), r: 0 }));
    else {
      s.round = round;
      now32.set(place);
      if (same(now32, s.place) && sameShape(o, s.shape) && !o.userData.alive) {
        if (ready && !s.settled && !o.isSkinnedMesh && !o.userData.only && now - s.since > CALM) ready.push(s);
        return;
      }
      this.left(s);
      s.place.set(place);
      s.shape = shapeOf(o);
      s.since = now;
    }
    this.measure(s);
  }

  /** It is no longer where it was kept. */
  private left(s: Seen) {
    if (!s.settled) return;
    s.settled = false;
    for (const [l, k] of this.lights) {
      if (s.sways) k.trees = 0;
      else if (k.good && this.near(l, s)) k.good = false;
      if (k.joined.length) k.joined = k.joined.filter((j) => j !== s);
    }
  }

  private measure(s: Seen) {
    const { o, mid } = s;
    if (o.isSkinnedMesh) {
      mid.setFromMatrixPosition(o.matrixWorld);
      s.r = 4;
      return;
    }
    const by = o.isInstancedMesh ? (o as unknown as THREE.InstancedMesh) : o.geometry;
    if (!o.frustumCulled) {
      s.r = Infinity;
      return;
    }
    if (!by.boundingSphere) by.computeBoundingSphere();
    mid.copy(by.boundingSphere!.center).applyMatrix4(o.matrixWorld);
    s.r = by.boundingSphere!.radius * o.matrixWorld.getMaxScaleOnAxis() + (s.sways ? 1.5 : 0);
  }

  private near(l: Lamp, s: Seen): boolean {
    if (s.r === Infinity) return true;
    if (!(l instanceof THREE.DirectionalLight)) return s.mid.distanceTo(l.position) < l.distance + s.r;
    const c = l.shadow.camera, e = c.matrixWorld.elements, x = s.mid.x - e[12], y = s.mid.y - e[13], z = s.mid.z - e[14];
    return Math.abs(x * e[0] + y * e[1] + z * e[2]) < c.right + s.r && Math.abs(x * e[4] + y * e[5] + z * e[6]) < c.top + s.r;
  }

  // ---------- one light ----------

  /** Brings its shadow map up to date. False if there was nothing to do. */
  private light(l: Lamp, now: number, camera: THREE.Camera): boolean {
    const { shadow } = l, p = l.position, t = (l as THREE.SpotLight).target?.position, sun = l instanceof THREE.DirectionalLight, up = l instanceof THREE.SpotLight ? shadow.camera.up : UP;
    let k = this.lights.get(l);
    if (!k) this.lights.set(l, (k = { key: [], held: 0, still: null, swaying: null, good: false, trees: 0, drawn: 0, more: false, joined: [] }));
    const key = [p.x, p.y, p.z, t?.x ?? 0, t?.y ?? 0, t?.z ?? 0, up.x, up.y, up.z, sun ? l.shadow.camera.right : l.distance], moved = !same(key, k.key), held = k.held;
    k.key = key;
    k.held = moved ? 0 : held + 1;
    if (moved) k.good = false;
    if (sun) shadow.updateMatrices(l); // `near` needs to know where it looks
    const some = (which: (s: Seen) => boolean) => {
      const out: Seen[] = [];
      for (const s of this.seen.values()) if (which(s) && (!s.o.userData.only || s.o.userData.only === shadow.camera) && this.near(l, s)) out.push(s);
      return out;
    };
    shadow.map ??= this.target(l);
    if (!this.on || (moved && held < HELD)) {
      // on the move itself, so nothing is worth keeping
      this.put(l, some(() => true), shadow.map, true, camera);
      k.good = false;
      k.more = true;
      k.drawn = now;
      return true;
    }
    let fresh = false;
    if (!k.good) {
      this.put(l, some((s) => s.settled && !s.sways), (k.still ??= this.target(l)), true, camera);
      k.good = fresh = true;
      k.joined.length = 0;
    } else if (k.joined.length) {
      const list = k.joined.filter((s) => this.near(l, s));
      if (list.length) this.put(l, list, k.still!, false, camera);
      fresh = list.length > 0;
      k.joined.length = 0;
    }
    if (fresh) k.trees = 0;

    const moving = some((s) => !s.settled), trees = some((s) => s.settled && s.sways), windy = now - k.trees >= SWAY;
    if (!moving.length && !k.more && !fresh && !(trees.length && windy)) {
      shadow.needsUpdate = false;
      return false;
    }
    let from = k.still!, top = moving;
    // worth a map of its own only if it is used more than once
    if (trees.length && (sun || now - k.drawn < SWAY * 0.9)) {
      from = k.swaying ??= this.target(l);
      if (windy) {
        this.copy(k.still!, from);
        this.put(l, trees, from, false, camera);
        k.trees = now;
      }
    } else if (trees.length) {
      top = [...trees, ...moving];
      k.trees = 0;
    }
    this.copy(from, shadow.map);
    if (top.length) this.put(l, top, shadow.map, false, camera);
    k.more = moving.length > 0;
    k.drawn = now;
    shadow.needsUpdate = false;
    return true;
  }

  private target(l: Lamp): THREE.WebGLRenderTarget {
    const { shadow } = l, by = shadow.getFrameExtents();
    shadow.camera.updateProjectionMatrix();
    return new THREE.WebGLRenderTarget(shadow.mapSize.x * by.x, shadow.mapSize.y * by.y, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  }

  /** Lets three.js draw these into a map, on top of what is there unless `clear`. */
  private put(l: Lamp, list: Seen[], into: THREE.WebGLRenderTarget, clear: boolean, camera: THREE.Camera) {
    const { shadow } = l, { renderer: r } = this, own = shadow.map, wipe = r.clear, kids: [Caster, THREE.Object3D[]][] = [];
    // each one is in the list itself, so not those that hang on it
    for (const { o } of list) if (o.children.length) {
      kids.push([o, o.children]);
      o.children = NONE;
    }
    this.root.children = list.map((s) => s.o);
    shadow.map = into;
    shadow.needsUpdate = true;
    if (!clear) r.clear = () => {};
    try {
      this.draw([l], this.root, camera);
    } finally {
      r.clear = wipe;
      shadow.map = own;
      for (const [o, c] of kids) o.children = c;
      this.root.children = NONE;
    }
  }

  private gather(l: THREE.SpotLight) {
    const i = l.userData.place as number, n = BOX_SHEET.size;
    this.copy(l.shadow.map!, this.sheet, (i % BOX_SHEET.across) * n, Math.floor(i / BOX_SHEET.across) * n);
  }

  /** Copies a map, with its depth unless it goes to a place on the sheet. */
  private copy(from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget, x = 0, y = 0) {
    const r = this.renderer, gl = r.getContext() as WebGL2RenderingContext, state = r.state as unknown as { bindFramebuffer(target: number, buffer: WebGLFramebuffer | null): void };
    r.setRenderTarget(to);
    state.bindFramebuffer(gl.READ_FRAMEBUFFER, (r.properties.get(from) as { __webglFramebuffer: WebGLFramebuffer }).__webglFramebuffer);
    gl.blitFramebuffer(0, 0, from.width, from.height, x, y, x + from.width, y + from.height, gl.COLOR_BUFFER_BIT | (to.depthBuffer ? gl.DEPTH_BUFFER_BIT : 0), gl.NEAREST);
    state.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
  }
}
