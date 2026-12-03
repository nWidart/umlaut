// Routes off the main thread for diagrams too big to route within a frame (see useRoutes.ts).
import { routeJob, type RouteJob } from './routing';

self.onmessage = ({ data }: MessageEvent<RouteJob>) => self.postMessage(routeJob(data));
