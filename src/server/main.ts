// `npm run server`: the room server on PORT (8787 by default).
import { DEFAULT_PORT } from './limits.ts';
import { startServer, type RoomServer } from './server.ts';

const raw = process.env.PORT ?? String(DEFAULT_PORT);
const port = Number(raw);
// Number('') and Number(' ') are 0, a random port: accept digits only.
if (!/^\d{1,5}$/.test(raw) || port > 65535) {
  console.error(`glyph server: bad PORT "${raw}", expected a number from 0 to 65535`);
  process.exit(1);
}
let server: RoomServer;
try {
  server = await startServer({ port });
} catch (err) {
  console.error(`glyph server: cannot listen on ${port}: ${err instanceof Error ? err.message : String(err)}`);
  if (!(err instanceof Error && 'code' in err)) console.error(err); // an unexpected error keeps its stack
  process.exit(1);
}
console.log(`glyph server: listening on ${server.port}`);
// Close the rooms and the port on a stop signal: as PID 1 in a container node ignores SIGTERM otherwise.
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.once(sig, () => {
  server.close().catch((err: unknown) => {
    console.error('glyph server: close failed:', err);
    process.exitCode = 1;
  });
});
