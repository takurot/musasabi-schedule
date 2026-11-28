import { createApp } from '../../src/server/index';

// Exclusive local Playwright entry. No untrusted header is promoted to client IP.
export default createApp({
  ip: () => '192.0.2.40',
  now: () => Date.parse('2026-11-30T15:30:00Z'),
});
