import { useEffect, useMemo, useReducer, useRef } from 'react';
import { routeJob, type RouteInput, type RouteJob, type RouteResult, type Routes } from './routing';

/** Routing a diagram takes time that grows with its size. When the last routing took longer than
 *  this (ms), the next one runs in a worker so the canvas stays responsive; until it is done the
 *  canvas shows the routes it has. */
const SYNC_BUDGET = 20;

let nextSeq = 0;

/** A routing worker that runs one job at a time. Jobs requested meanwhile collapse into the
 *  newest, so a drag never queues up routings of positions already left behind. */
class RouteWorker {
  private worker: Worker | null = null;
  private broken = false;
  private current: RouteJob | null = null;
  private queued: RouteJob | null = null;
  private readonly done: (result: RouteResult) => void;

  constructor(done: (result: RouteResult) => void) {
    this.done = done;
  }

  request(job: RouteJob) {
    if (this.current) this.queued = job;
    else this.run(job);
  }

  private run(job: RouteJob) {
    this.current = job;
    // Without a worker (it failed to load or threw), route here: slow, but correct.
    if (this.broken) queueMicrotask(() => this.finish(routeJob(job)));
    else (this.worker ??= this.start()).postMessage(job);
  }

  private start(): Worker {
    const worker = new Worker(new URL('./routing.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<RouteResult>) => this.finish(data);
    worker.onerror = (e) => {
      e.preventDefault();
      worker.terminate();
      this.worker = null;
      this.broken = true;
      if (this.current) this.run(this.current);
    };
    return worker;
  }

  private finish(result: RouteResult) {
    this.current = null;
    this.done(result);
    const next = this.queued;
    this.queued = null;
    if (next) this.run(next);
  }

  /** Stops the worker and drops its jobs; the next request starts a new one. */
  terminate() {
    this.worker?.terminate();
    this.worker = null;
    this.current = this.queued = null;
  }
}

/** Edge routes for `input`, routed again whenever `input` changes. */
export function useRoutes(input: RouteInput): Routes {
  const job = useMemo((): RouteJob => ({ ...input, seq: nextSeq++ }), [input]);
  const shown = useRef<RouteResult>({ seq: -1, routes: new Map(), ms: 0 });
  const [, arrived] = useReducer((n: number) => n + 1, 0);
  // Keeps the newest result; false when a newer one is already shown.
  const accept = (result: RouteResult) => {
    if (result.seq <= shown.current.seq) return false;
    shown.current = result;
    return true;
  };

  const sync = useMemo(() => (shown.current.ms > SYNC_BUDGET ? null : routeJob(job)), [job]);

  const worker = useRef<RouteWorker | null>(null);
  useEffect(() => () => worker.current?.terminate(), []);
  useEffect(() => {
    if (sync) accept(sync);
    // The worker's callback is the first render's `accept`; it only touches refs.
    else (worker.current ??= new RouteWorker((result) => accept(result) && arrived())).request(job);
  }, [job, sync]);

  return sync?.routes ?? shown.current.routes;
}
