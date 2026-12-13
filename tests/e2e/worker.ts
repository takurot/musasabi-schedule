import { createApp } from '../../src/server/index';
import { e2eNow } from './clock';
import { e2eWorkerIp } from './worker-ip';

// Exclusive local Playwright entry. No untrusted header is promoted to client IP.
export default createApp({
  ip: () => e2eWorkerIp,
  now: () => e2eNow,
});
