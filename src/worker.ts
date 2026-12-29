import { memoryOf, work, type Job } from './jobs';

/** Runs on a processor core of its own: takes one job after the other from pool.ts. */
onmessage = ({ data }: MessageEvent<Job>) => {
  const made = work(data);
  postMessage(made, { transfer: memoryOf(made) });
};
postMessage(null); // it is there
