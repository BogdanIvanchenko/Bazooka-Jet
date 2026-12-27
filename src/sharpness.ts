import * as THREE from 'three';
import { MINE } from './config';

const LOOK = 60; // frames between two decisions
const STEP = 0.86; // one step less sharp

/**
 * Keeps the game fluent on displays with very fine pixels, like those of MacBooks: if the graphics
 * card can't keep up with the display, the picture is drawn with fewer pixels, step by step, and
 * with more again once there is time. Never with fewer than an ordinary display has.
 */
export class Sharpness {
  private last = 0;
  private times: number[] = [];
  private slow = 0; // looks in a row that were too slow
  private calm = 0; // seconds without trouble
  private patience = 20; // seconds of calm before it tries to be sharper
  private tried: { was: number; time: number } | null = null; // the last step: the ratio before, and seconds per frame then
  private rest = 0; // time until which it doesn't try to be faster: that didn't help

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    this.fit();
  }

  private get full() {
    return Math.min(devicePixelRatio, 2);
  }
  private get least() {
    return Math.max(Math.min(1, this.full), this.full * MINE.sharp);
  }

  /** The window or the display changed. */
  fit() {
    this.set(this.full);
    this.renderer.setSize(innerWidth, innerHeight);
    this.tried = null;
  }

  private set(ratio: number) {
    if (ratio !== this.renderer.getPixelRatio()) this.renderer.setPixelRatio(ratio);
    this.times = [];
    this.slow = this.calm = 0;
  }

  /** Call for every frame with its time, milliseconds. */
  frame(now: number) {
    const dt = now - this.last, ratio = this.renderer.getPixelRatio();
    this.last = now;
    if (ratio < this.least - 1e-3) this.set(this.least); // the setting was changed
    if (dt <= 0 || dt > 100) return; // it was hidden, or something was loaded
    if (this.times.push(dt) < LOOK) return;
    const sorted = this.times.sort((a, b) => a - b), mean = sorted.reduce((a, b) => a + b) / LOOK, beat = sorted[LOOK / 10]; // the display's own
    this.times = [];
    const slow = mean > beat * 1.12 || mean > 17.5;
    if (this.tried) {
      const { was, time } = this.tried;
      this.tried = null;
      if (was > ratio && mean > time * 0.96) { // it isn't the graphics card
        this.rest = now + 60000;
        return this.set(was);
      }
      if (was < ratio && slow) {
        this.patience = Math.min(600, this.patience * 2);
        return this.set(was);
      }
    }
    this.slow = slow ? this.slow + 1 : 0;
    this.calm = slow ? 0 : this.calm + (mean * LOOK) / 1000;
    const to = this.slow > 1 && now > this.rest ? Math.max(this.least, ratio * STEP) : this.calm > this.patience ? Math.min(this.full, ratio / STEP) : ratio;
    if (Math.abs(to - ratio) < 1e-3) return;
    this.set(to);
    this.tried = { was: ratio, time: mean };
  }
}
