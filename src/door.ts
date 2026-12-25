import * as THREE from 'three';
import { PLAYER_RADIUS } from './character';
import type { WallDef } from './leveldata';
import type { VoxelWall } from './wall';

/** Where a door slides to. Left and right are along its longer side. */
export type DoorWay = 'down' | 'up' | 'left' | 'right';
export const DOOR_WAYS: DoorWay[] = ['down', 'up', 'left', 'right'];
export interface DoorDef {
  way: DoorWay;
  secs: number; // from closed to open
  open?: true; // at the start
}
export const DOOR_SECS = [0.2, 30] as const;
export const defaultDoor = (): DoorDef => ({ way: 'down', secs: 1 });

export type DoorState = 'open' | 'closed' | 'moving' | null; // null: it is gone, or no door

const FASTEST = 0.2; // metres per frame, so that players on top of it go along

/** From closed to open, metres. `tall` is its height with what is under the ground. */
export function doorMove(d: Pick<WallDef, 'sx' | 'sz'>, way: DoorWay, tall: number): THREE.Vector3 {
  if (way === 'down') return new THREE.Vector3(0, -tall - 0.03, 0);
  if (way === 'up') return new THREE.Vector3(0, tall, 0);
  const sign = way === 'left' ? -1 : 1;
  return d.sx >= d.sz ? new THREE.Vector3(sign * d.sx, 0, 0) : new THREE.Vector3(0, 0, sign * d.sz);
}

/** The same door after a quarter turn, which takes x to -z and z to x. Call before its sides are swapped. */
export function turnDoor(d: WallDef) {
  const way = d.door?.way;
  if (d.door && d.sx >= d.sz && (way === 'left' || way === 'right')) d.door = { ...d.door, way: way === 'left' ? 'right' : 'left' };
}

/** A wall that slides. It waits for players in its way. */
export class Door {
  opening: boolean;
  private k: number; // 0 = closed, 1 = open
  private readonly travel: THREE.Vector3;

  constructor(readonly wall: VoxelWall, d: WallDef, private readonly def: DoorDef) {
    this.travel = doorMove(d, def.way, wall.box.max.y - wall.box.min.y);
    this.opening = !!def.open;
    this.k = Number(this.opening);
    if (this.k) wall.moveTo(this.travel);
  }

  get state(): DoorState {
    return this.k === 1 ? 'open' : this.k === 0 ? 'closed' : 'moving';
  }

  /** Opens or closes it at once. */
  jump(open: boolean) {
    this.opening = open;
    this.k = Number(open);
    this.wall.moveTo(this.travel.clone().multiplyScalar(this.k));
  }

  /** Returns whether it moved. */
  update(dt: number, players: { x: number; y: number; z: number }[], step: number, body: number): boolean {
    const to = Number(this.opening);
    if (this.k === to) return false;
    const most = Math.min(dt / this.def.secs, FASTEST / this.travel.length());
    const k = Math.abs(to - this.k) <= most ? to : this.k + Math.sign(to - this.k) * most;
    const hits = () => players.map((p) => this.wall.blocksCircle(p.x, p.z, PLAYER_RADIUS, p.y + step, p.y + body));
    const before = hits();
    this.wall.moveTo(this.travel.clone().multiplyScalar(k));
    if (hits().some((h, i) => h && !before[i])) {
      this.wall.moveTo(this.travel.clone().multiplyScalar(this.k));
      return false;
    }
    this.k = k;
    return true;
  }
}
