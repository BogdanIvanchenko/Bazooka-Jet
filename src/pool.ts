/// <reference types="vite/client" />
import { work, type Job, type Result } from './jobs';
import Hand from './worker?worker&inline'; // inline, as the demo is one file

/** One for each thread of the processor, but for the one the game runs on. More would hardly find work, and each takes memory. */
const MOST = Math.min(16, Math.max(1, (navigator.hardwareConcurrency || 4) - 1));

interface Task {
  job: Job;
  away: ArrayBuffer[];
  done(r: never): void;
  fail(e: unknown): void;
}

/**
 * Lets the other cores of the processor work. They are started when there is something to do for them. Each gets its jobs
 * at once, not one after the other, so that all of them stay busy while the game itself has no time to hand out more.
 */
class Crew {
  private readonly hands: { worker: Worker; tasks: Task[]; up: Promise<void> }[] = [];
  private alone = false; // the browser doesn't let us have any: then the jobs are done here, between two frames

  /** Would a job begin at once? */
  get free(): boolean {
    return this.alone || this.hands.length < MOST || this.hands.some((h) => !h.tasks.length);
  }

  /** Gets all of them there, which takes a moment: the browser can't start them while the game itself is busy. */
  async wake() {
    while (!this.alone && this.hands.length < MOST) this.start();
    await Promise.all(this.hands.map((h) => h.up));
  }

  /** `away`: memory of the job that is handed over instead of copied, so nobody else may need it. */
  run<J extends Job>(job: J, away: ArrayBuffer[] = []): Promise<Result<J>> {
    return new Promise((done, fail) => this.give({ job, away, done, fail }));
  }

  private give(t: Task) {
    let to = this.hands.find((h) => !h.tasks.length);
    if (!to && !this.alone && this.hands.length < MOST) to = this.start();
    if (this.alone) return void setTimeout(() => this.here(t));
    to ??= this.hands.reduce((a, b) => (b.tasks.length < a.tasks.length ? b : a));
    to.tasks.push(t);
    to.worker.postMessage(t.job, t.away.splice(0));
  }

  private start() {
    try {
      const worker = new Hand(), tasks: Task[] = [];
      let up = () => {};
      const hand = { worker, tasks, up: new Promise<void>((r) => (up = r)) };
      worker.onmessage = ({ data }) => (data ? tasks.shift()!.done(data as never) : up()); // its first word is that it is there; then the jobs come back in the same order
      worker.onerror = (e) => {
        console.warn('Another processor core can’t help:', e.message);
        this.alone = true;
        // what it didn't finish is done here, and the others finish theirs
        worker.terminate();
        for (const t of tasks.splice(0)) this.give(t);
        up();
      };
      this.hands.push(hand);
      return hand;
    } catch {
      this.alone = true;
    }
  }

  private here({ job, done, fail }: Task) {
    try {
      done(work(job) as never);
    } catch (e) {
      fail(e);
    }
  }
}
export const crew = new Crew();
