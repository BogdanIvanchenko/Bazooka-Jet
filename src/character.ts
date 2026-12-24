import * as THREE from 'three';

export const PLAYER_RADIUS = 0.38;
/** Muzzle position per weapon slot, in the character's local space. */
const MUZZLES = [new THREE.Vector3(0.22, 1.12, 0.95), new THREE.Vector3(0.2, 1.2, 0.76)];

export interface Pose {
  moving: boolean;
  air: boolean;
  sprint: boolean;
  slide: boolean;
}

/** Primitive box-man with a rifle or a pistol. Faces +Z when yaw = 0. */
export class Character {
  readonly root = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly hipL = new THREE.Group();
  private readonly hipR = new THREE.Group();
  private readonly guns: THREE.Group[] = [];
  private walk = 0;
  private slideK = 0;
  private airK = 0;
  weapon = 0;
  /** Smooths walking over steps: how far the body is drawn from its real height, fades out. */
  stepOffset = 0;
  /** Recoil kick, decays every frame. */
  kick = 0;

  constructor(color: number) {
    const suit = new THREE.MeshLambertMaterial({ color });
    const dark = new THREE.MeshLambertMaterial({ color: 0x23262c });
    const skin = new THREE.MeshLambertMaterial({ color: 0xd8b48a });
    const gunMat = new THREE.MeshLambertMaterial({ color: 0x15171a });
    const steel = new THREE.MeshLambertMaterial({ color: 0x5a6068 });
    const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    };
    this.root.add(this.body);
    // legs pivot at the hip
    this.hipL.position.set(-0.14, 0.72, 0);
    this.hipR.position.set(0.14, 0.72, 0);
    this.body.add(this.hipL, this.hipR);
    box(0.18, 0.72, 0.22, dark, 0, -0.36, 0, this.hipL);
    box(0.18, 0.72, 0.22, dark, 0, -0.36, 0, this.hipR);
    box(0.56, 0.62, 0.34, suit, 0, 1.03, 0, this.body); // torso
    box(0.3, 0.3, 0.3, skin, 0, 1.52, 0, this.body); // head
    box(0.32, 0.1, 0.32, suit, 0, 1.7, 0, this.body); // helmet
    // arms reaching forward to the gun
    box(0.14, 0.14, 0.5, suit, 0.33, 1.12, 0.22, this.body);
    box(0.14, 0.14, 0.48, suit, -0.12, 1.1, 0.4, this.body);
    // slot 1: rifle
    const rifle = new THREE.Group();
    box(0.08, 0.12, 0.8, gunMat, 0.22, 1.12, 0.55, rifle);
    box(0.06, 0.16, 0.08, gunMat, 0.22, 1.01, 0.45, rifle); // magazine
    // slot 2: pistol, held out further
    const pistol = new THREE.Group();
    box(0.07, 0.09, 0.3, steel, 0.2, 1.2, 0.61, pistol); // slide
    box(0.06, 0.15, 0.08, gunMat, 0.2, 1.11, 0.52, pistol).rotation.x = -0.25; // grip
    this.guns.push(rifle, pistol);
    this.body.add(rifle, pistol);
    this.setWeapon(0);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.42, 0.52, 32).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.6, depthWrite: false }),
    );
    ring.position.y = 0.02;
    this.root.add(ring);
  }

  setWeapon(i: number) {
    this.weapon = i;
    this.guns.forEach((g, j) => (g.visible = i === j));
  }

  set yaw(v: number) {
    this.root.rotation.y = v;
  }
  get yaw() {
    return this.root.rotation.y;
  }

  /** World position of the current gun's muzzle. */
  muzzle(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(MUZZLES[this.weapon]).applyAxisAngle(THREE.Object3D.DEFAULT_UP, this.yaw).add(this.root.position);
  }

  animate(dt: number, p: Pose) {
    const ease = (cur: number, target: number, rate: number) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
    this.slideK = ease(this.slideK, p.slide ? 1 : 0, 18);
    this.airK = ease(this.airK, p.air && !p.slide ? 1 : 0, 14);
    const moving = p.moving && !p.air && !p.slide;
    this.walk = moving ? this.walk + dt * (p.sprint ? 16 : 11) : this.walk * Math.max(0, 1 - dt * 10);
    const swing = Math.sin(this.walk) * (p.sprint ? 0.85 : 0.6) * (moving ? 1 : 0.3);
    const s = this.slideK, a = this.airK;
    // walk swing → tucked legs in the air → legs out in front while sliding
    this.hipL.rotation.x = swing * (1 - a) * (1 - s) + a * -0.7 + s * -0.9;
    this.hipR.rotation.x = -swing * (1 - a) * (1 - s) + a * 0.35 + s * -0.9;
    this.body.rotation.x = s * -0.5 + (p.sprint && moving ? 0.12 : 0); // lean back to slide, forward to sprint
    this.body.position.y = (moving ? Math.abs(Math.cos(this.walk)) * 0.05 : 0) - s * 0.45 + this.stepOffset;
    this.stepOffset *= Math.exp(-14 * dt);
    this.kick = Math.max(0, this.kick - dt * 12);
    this.body.position.z = -this.kick * (this.weapon === 1 ? 0.1 : 0.06);
  }
}
