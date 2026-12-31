import { CONFIG } from './config';

/** What hurts this player: falls and fire. Everyone's own computer works that out. */
export class Harm {
  /** Share of the health that is left, 0–1: so it stays right when the role or its health changes. */
  health = 1;
  /** Seconds it still burns after leaving a fire. */
  burning = 0;
  /** Seconds until it is back, once its health is gone. */
  dead: number | null = null;
  private hot = false; // it is in a fire
  /** How much the edges of the picture show that something hurt, 0–1. */
  flash = 0;

  /** `most` tells how much health the role has. */
  constructor(private readonly most: () => number) {}

  get points() {
    return Math.ceil(this.health * this.most() - 1e-6);
  }

  heal() {
    this.health = 1;
    this.burning = this.flash = 0;
    this.dead = null;
    this.hot = false;
  }

  hurt(points: number) {
    if (points <= 0 || this.dead !== null) return;
    this.health = Math.max(0, this.health - points / this.most());
    if (this.health * this.most() < 0.01) {
      this.health = this.burning = 0;
      this.dead = CONFIG.harm.back.time;
    }
  }

  /** It landed after a fall of `far` metres, in water `deep` metres deep, which softens it. Returns the damage. */
  fell(far: number, deep: number): number {
    const { from, damage, more } = CONFIG.harm.fall;
    if (far <= from || this.dead !== null) return 0;
    const points = (damage + more * (far - from)) * (1 - Math.min(1, Math.max(0, deep)));
    if (points > 0) this.flash = 1;
    this.hurt(points);
    return points;
  }

  /** `hot`: it touches a fire. `wet`: water puts it out. `damage`: of that fire, per second. Returns true once when it is time to come back. */
  update(dt: number, hot: boolean, wet: boolean, damage = CONFIG.harm.fire.damage): boolean {
    const { after, burn } = CONFIG.harm.fire;
    this.hot = hot && !wet && this.dead === null;
    if (this.dead !== null) {
      this.flash = Math.max(this.flash - dt, 0.6);
      return (this.dead -= dt) <= 0;
    }
    if (this.hot) {
      this.hurt(damage * dt);
      if (this.dead === null) this.burning = after;
    } else if (this.burning > 0) {
      this.hurt(burn * Math.min(dt, this.burning));
      this.burning = wet ? 0 : Math.max(0, this.burning - dt);
    }
    this.flash = Math.max(0, this.flash - dt * 1.6);
    return false;
  }

  /** Is it on fire? */
  get alight() {
    return this.dead === null && (this.hot || this.burning > 0);
  }
}
