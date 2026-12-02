import { createApp } from '../../src/server/index';
import { e2eNow } from './clock';

// Exclusive local Playwright entry. No untrusted header is promoted to client IP.
export default createApp({
  ip: () => '192.0.2.40',
  now: () => e2eNow,
});
