import * as THREE from 'three';
import type { Level } from './level';

/** The camera behind the character. Lengths in metres. */
export const FOLLOW = {
  back: 4, // behind the shoulder …
  side: 0.65, // … which is this far to the right
  up: [1.75, 1.3, 0.8], // of the shoulder point above the feet: standing, crouching, lying
  room: 0.25, // kept between the camera and walls
  fov: 60,
  lift: 1.0, // radians it looks up at most …
  down: 1.25, // … and down
  turn: 0.0022, // radians per pixel of mouse movement
  fog: [40, 90], // where the distance starts to fade, and where it is gone: nothing is drawn from there on
  shade: 40, // how far the sun's shadows reach, around a place this far ahead:
  ahead: 16,
};
const UP = new THREE.Vector3(0, 1, 0);

/** Looks over the character's right shoulder. The mouse turns it, and it stays out of walls and ground. */
export class Follow {
  /** Else the camera looks from above. The level sets it, and V changes it until the next level. */
  on = false;
  /** Where it looks: 0 is towards +Z, as with characters. */
  yaw = Math.PI;
  /** Radians downwards. */
  pitch = 0.2;
  /** How far the camera is from the character's head now. */
  away = FOLLOW.back;
  private y = 0; // height of the feet, smoothed over steps
  private high = FOLLOW.up[0];
  private back = FOLLOW.back;

  constructor(private readonly level: Level) {
    this.on = level.data.camera.behind;
  }

  look(dx: number, dy: number) {
    this.yaw -= dx * FOLLOW.turn;
    this.pitch = THREE.MathUtils.clamp(this.pitch + dy * FOLLOW.turn, -FOLLOW.lift, FOLLOW.down);
  }

  /** The way ahead over the ground. */
  ahead(out = new THREE.Vector3()) {
    return out.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }

  /** Input, x to the right and y backwards, turned to where the camera looks. */
  steer(mv: THREE.Vector2) {
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    return mv.set(-c * mv.x - s * mv.y, s * mv.x - c * mv.y);
  }

  /** Puts the camera right behind a player who was put somewhere else. */
  jump(at: THREE.Vector3) {
    this.y = at.y;
    this.back = FOLLOW.back;
  }

  /** Metres that are free from `from` along `way`, up to `max`. Trees don't count: they open up. */
  private free(from: THREE.Vector3, way: THREE.Vector3, max: number): number {
    const { level } = this, far = max + FOLLOW.room, { scenery } = level;
    scenery.hidden = () => true;
    let d = Math.min(far, level.raycastStatic(from, way, far));
    scenery.hidden = null;
    for (const t of level.targets) if (t.alive) d = Math.min(d, t.raycast(from, way, d)?.t ?? d);
    return Math.max(0, d - FOLLOW.room);
  }

  /** Call every frame after the character moved. */
  place(camera: THREE.PerspectiveCamera, pos: THREE.Vector3, low: number, air: boolean, dt: number) {
    this.y = air || Math.abs(pos.y - this.y) > 2 ? THREE.MathUtils.damp(this.y, pos.y, 30, dt) : THREE.MathUtils.damp(this.y, pos.y, 12, dt);
    this.high = THREE.MathUtils.damp(this.high, FOLLOW.up[low], 10, dt);
    const f = this.ahead(), right = new THREE.Vector3().crossVectors(f, UP);
    const head = new THREE.Vector3(pos.x, this.y + this.high, pos.z);
    // under a low ceiling it comes down too
    const from = new THREE.Vector3(pos.x, pos.y + Math.min(0.5, this.high), pos.z);
    head.y = from.y + this.free(from, UP, Math.max(0, head.y - from.y));
    const way = f.clone().multiplyScalar(Math.cos(this.pitch)).addScaledVector(UP, -Math.sin(this.pitch));
    const eye = head.clone().addScaledVector(right, this.free(head, right, FOLLOW.side)), behind = way.clone().negate();
    // in at once, out again smoothly
    const room = this.free(eye, behind, FOLLOW.back);
    this.back = Math.min(room, THREE.MathUtils.damp(this.back, room, 6, dt));
    camera.position.copy(eye).addScaledVector(behind, this.back);
    const water = this.level.waterAt(camera.position);
    if (water) {
      // it stays above the water, and rises and looks further down when someone dives
      camera.position.y = water.top + 0.15 + 0.9 * THREE.MathUtils.clamp(water.top - this.y - 1.1, 0, 3);
      const down = Math.atan2(camera.position.y - this.y - 0.7, Math.hypot(camera.position.x - pos.x, camera.position.z - pos.z)) - 0.16;
      if (down > this.pitch) way.copy(f).multiplyScalar(Math.cos(down)).addScaledVector(UP, -Math.sin(down));
    }
    this.away = camera.position.distanceTo(head);
    camera.up.copy(UP);
    camera.lookAt(camera.position.clone().add(way));
    camera.updateMatrixWorld();
  }
}
