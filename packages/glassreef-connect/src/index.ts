export * from './crypto.js';
export * from './kms.js';
export * from './store.js';
export * from './postgres-store.js';
export * from './jwks.js';
export * from './approval-tokens.js';
export * from './metering.js';
export * from './oauth.js';
export * from './webhooks.js';
export * from './gateway-sync.js';
export * from './server.js';

import { createGlassReefConnectServer } from './server.js';

const isDirectRun =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  (process.argv[1].endsWith('/glassreef-connect/src/index.ts') ||
    process.argv[1].endsWith('/dist/index.js') ||
    process.argv[1].endsWith('/glassreef-connect/index.js'));

if (isDirectRun) {
  let instance: ReturnType<typeof createGlassReefConnectServer>;
  try {
    instance = createGlassReefConnectServer();
  } catch (err) {
    console.error('[glassreef-connect] refusing to start:', err instanceof Error ? err.message : err);
    process.exit(1);
  }
  instance
    .start()
    .then(({ port, baseUrl }) => {
      console.log(`[glassreef-connect] listening on :${port} (public=${baseUrl})`);
    })
    .catch((err) => {
      console.error('[glassreef-connect] startup failed:', err);
      process.exit(1);
    });
}
