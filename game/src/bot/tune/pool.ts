// A pool of long-lived worker processes (worker.ts), each playing one pair at a time. Workers load the
// card pool once, so a job costs only its games.
import { fork, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { PairJob, PairResult } from './worker';

const workerPath = fileURLToPath(new URL('./worker.ts', import.meta.url));

export class Pool {
  private idle: ChildProcess[] = [];
  private waiting: { job: PairJob; resolve: (r: PairResult) => void }[] = [];
  private all: ChildProcess[] = [];

  constructor(readonly size: number) {
    for (let i = 0; i < size; i++) {
      const c = fork(workerPath, [], { execArgv: ['--import', fileURLToPath(import.meta.resolve('tsx'))], stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
      this.all.push(c);
      this.idle.push(c);
    }
  }

  /** Play one pair on the next free worker. */
  run(job: PairJob): Promise<PairResult> {
    return new Promise((resolve) => { this.waiting.push({ job, resolve }); this.pump(); });
  }

  /** Jobs queued or running. */
  get busy(): number { return this.waiting.length + this.size - this.idle.length; }

  private pump(): void {
    while (this.idle.length && this.waiting.length) {
      const c = this.idle.pop()!, { job, resolve } = this.waiting.shift()!;
      c.once('message', (r: PairResult) => { this.idle.push(c); resolve(r); this.pump(); });
      c.send(job);
    }
  }

  close(): void { for (const c of this.all) c.kill(); }
}
