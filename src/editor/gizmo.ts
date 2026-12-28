import * as THREE from 'three';

/** 0–2: along x, y or z. 3: over the ground, any way. */
export type Axis = 0 | 1 | 2 | 3;
export const AXES = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];
const COLORS = [0xff5a4a, 0x7ddc4f, 0x4a9bff, 0xffd24a];
const HOT = 0xffffff;

export interface Grip {
  at: number; // which of the points
  axis: Axis;
}

/** Arrows at points in space, to drag them along the axes; the ball in the middle moves them over the ground. */
export class Arrows {
  readonly group = new THREE.Group();
  private readonly sets: { set: THREE.Group; mats: THREE.MeshBasicMaterial[] }[] = [];
  private points: THREE.Vector3[] = [];
  private size: number[] = [];

  /** `zoom` makes them larger, for cameras with a narrow view. */
  show(points: THREE.Vector3[], camera: THREE.Camera, hot: Grip | null, zoom = 1) {
    this.points = points;
    while (this.sets.length < points.length) this.sets.push(this.make());
    this.sets.forEach(({ set, mats }, i) => {
      set.visible = i < points.length;
      if (!set.visible) return;
      set.position.copy(points[i]);
      set.scale.setScalar((this.size[i] = camera.position.distanceTo(points[i]) * 0.085 * zoom));
      mats.forEach((m, k) => m.color.set(hot?.at === i && hot.axis === k ? HOT : COLORS[k]));
    });
  }

  private make() {
    const set = new THREE.Group(), mats = COLORS.map((color) => new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true }));
    const add = (g: THREE.BufferGeometry, k: number) => {
      const m = new THREE.Mesh(g, mats[k]);
      m.renderOrder = 960;
      set.add(m);
      if (k === 0) m.rotation.z = -Math.PI / 2;
      if (k === 2) m.rotation.x = Math.PI / 2;
    };
    for (const k of [0, 1, 2]) {
      add(new THREE.CylinderGeometry(0.022, 0.022, 0.8, 8).translate(0, 0.45, 0), k);
      add(new THREE.ConeGeometry(0.075, 0.22, 16).translate(0, 0.94, 0), k);
    }
    add(new THREE.SphereGeometry(0.1, 20, 12), 3);
    this.group.add(set);
    return { set, mats };
  }

  /** The arrow under the mouse. */
  pick(mouse: THREE.Vector2, toScreen: (p: THREE.Vector3) => THREE.Vector2): Grip | null {
    let best: Grip | null = null, bestD = 9;
    this.points.forEach((p, at) => {
      const o = toScreen(p);
      if (o.distanceTo(mouse) < 10) {
        best = { at, axis: 3 };
        bestD = -1;
      }
      AXES.forEach((a, k) => {
        const tip = toScreen(p.clone().addScaledVector(a, this.size[at] * 1.05)), d = tip.clone().sub(o), t = THREE.MathUtils.clamp(mouse.clone().sub(o).dot(d) / Math.max(1, d.lengthSq()), 0, 1);
        const away = o.clone().addScaledVector(d, t).distanceTo(mouse);
        if (away < bestD) {
          bestD = away;
          best = { at, axis: k as Axis };
        }
      });
    });
    return best;
  }

  /** Where a ray meets the axis through p, or the level ground at p. */
  static along(ray: THREE.Ray, p: THREE.Vector3, axis: Axis): THREE.Vector3 | null {
    return axis === 3 ? ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(AXES[1], p), new THREE.Vector3()) : Arrows.beside(ray, p, AXES[axis]);
  }
  /** Where a ray passes a line through p along a. */
  static beside(ray: THREE.Ray, p: THREE.Vector3, a: THREE.Vector3): THREE.Vector3 | null {
    const n = ray.origin.clone().sub(p);
    n.addScaledVector(a, -n.dot(a)); // the plane through the axis that faces the camera most
    if (n.lengthSq() < 1e-6) return null;
    return ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(n.normalize(), p), new THREE.Vector3());
  }
}

/** From a point to a line between two others. */
function fromLine(p: THREE.Vector2, a: THREE.Vector2, b: THREE.Vector2): number {
  const d = b.clone().sub(a), t = THREE.MathUtils.clamp(p.clone().sub(a).dot(d) / Math.max(1e-6, d.lengthSq()), 0, 1);
  return a.clone().addScaledVector(d, t).distanceTo(p);
}

/** Rings to turn something around the axes. */
export class Rings {
  readonly group = new THREE.Group();
  private readonly mats = [0, 1, 2].map((k) => new THREE.MeshBasicMaterial({ color: COLORS[k], depthTest: false, transparent: true }));

  constructor() {
    this.mats.forEach((m, k) => {
      const g = new THREE.TorusGeometry(1, 0.014, 6, 72);
      if (k === 0) g.rotateY(Math.PI / 2);
      if (k === 1) g.rotateX(Math.PI / 2);
      const r = new THREE.Mesh(g, m);
      r.renderOrder = 960;
      this.group.add(r);
    });
  }
  show(p: THREE.Vector3, camera: THREE.Camera, hot: number | null, zoom = 1) {
    this.group.position.copy(p);
    this.group.scale.setScalar(camera.position.distanceTo(p) * 0.09 * zoom);
    this.mats.forEach((m, k) => m.color.set(hot === k ? HOT : COLORS[k]));
  }
  /** A place on ring k. */
  private at(k: number, a: number): THREE.Vector3 {
    const c = Math.cos(a) * this.group.scale.x, s = Math.sin(a) * this.group.scale.x, p = this.group.position;
    return new THREE.Vector3(p.x + (k === 0 ? 0 : c), p.y + (k === 1 ? 0 : k === 0 ? c : s), p.z + (k === 2 ? 0 : s));
  }
  pick(mouse: THREE.Vector2, toScreen: (p: THREE.Vector3) => THREE.Vector2): number | null {
    let best: number | null = null, bestD = 9;
    for (let k = 0; k < 3; k++) {
      let was = toScreen(this.at(k, 0));
      for (let i = 1; i <= 48; i++) {
        const now = toScreen(this.at(k, (i / 48) * 2 * Math.PI)), d = fromLine(mouse, was, now);
        if (d < bestD) {
          bestD = d;
          best = k;
        }
        was = now;
      }
    }
    return best;
  }
}

/** Boxes to pull something longer along its own axes; the one in the middle (3) makes all of it larger. */
export class Pulls {
  readonly group = new THREE.Group();
  private readonly mats = COLORS.map((color) => new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true }));
  private readonly axes: THREE.Object3D[] = [];
  single = true;

  constructor() {
    this.mats.forEach((m, k) => {
      const set = new THREE.Group(), add = (g: THREE.BufferGeometry) => {
        const o = new THREE.Mesh(g, m);
        o.renderOrder = 960;
        set.add(o);
      };
      if (k < 3) {
        add(new THREE.CylinderGeometry(0.022, 0.022, 0.8, 8).translate(0, 0.45, 0));
        add(new THREE.BoxGeometry(0.15, 0.15, 0.15).translate(0, 0.92, 0));
      } else add(new THREE.BoxGeometry(0.2, 0.2, 0.2));
      if (k === 0) set.rotation.z = -Math.PI / 2;
      if (k === 2) set.rotation.x = Math.PI / 2;
      this.axes.push(set);
      this.group.add(set);
    });
  }
  /** With `single` false there is only the box in the middle. */
  show(p: THREE.Vector3, turn: THREE.Quaternion, single: boolean, camera: THREE.Camera, hot: number | null, zoom = 1) {
    this.single = single;
    this.group.position.copy(p);
    this.group.quaternion.copy(turn);
    this.group.scale.setScalar(camera.position.distanceTo(p) * 0.085 * zoom);
    this.axes.forEach((a, k) => (a.visible = single || k === 3));
    this.mats.forEach((m, k) => m.color.set(hot === k ? HOT : COLORS[k]));
  }
  pick(mouse: THREE.Vector2, toScreen: (p: THREE.Vector3) => THREE.Vector2): number | null {
    const { position: p, quaternion: q, scale } = this.group, o = toScreen(p);
    if (o.distanceTo(mouse) < 11) return 3;
    if (!this.single) return null;
    let best: number | null = null, bestD = 9;
    AXES.forEach((a, k) => {
      const d = fromLine(mouse, o, toScreen(p.clone().addScaledVector(a.clone().applyQuaternion(q), scale.x)));
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    });
    return best;
  }
}

/** Dots on the points of a curve, and smaller ones between them, which add a point. */
export class Dots {
  readonly group = new THREE.Group();
  private at: THREE.Vector3[] = [];
  private mids: boolean[] = [];

  /** `mids` says which are the smaller ones; `zoom` makes them larger, for cameras with a narrow view. */
  show(points: THREE.Vector3[], mids: boolean[], camera: THREE.Camera, hot: number | null, zoom = 1) {
    this.at = points;
    this.mids = mids;
    while (this.group.children.length < points.length) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), new THREE.MeshBasicMaterial({ depthTest: false, transparent: true }));
      m.renderOrder = 955;
      this.group.add(m);
    }
    this.group.children.forEach((c, i) => {
      c.visible = i < points.length;
      if (!c.visible) return;
      const mid = mids[i], mat = (c as THREE.Mesh).material as THREE.MeshBasicMaterial;
      c.position.copy(points[i]);
      c.scale.setScalar(camera.position.distanceTo(points[i]) * (mid ? 0.0045 : 0.008) * zoom * (hot === i ? 1.4 : 1));
      mat.color.set(hot === i ? HOT : mid ? 0xffc78e : 0xff9a3c);
    });
  }

  pick(mouse: THREE.Vector2, toScreen: (p: THREE.Vector3) => THREE.Vector2): number | null {
    let best: number | null = null, bestD = 12;
    this.at.forEach((p, i) => {
      const d = toScreen(p).distanceTo(mouse) + (this.mids[i] ? 3 : 0);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  }
}
