// `npm run server`: the room server on PORT (8787 by default).
import { startServer } from './server.ts';

const raw = process.env.PORT ?? '8787';
const port = Number(raw);
// Number('') and Number(' ') are 0, a random port: accept digits only.
if (!/^\d{1,5}$/.test(raw) || port > 65535) {
  console.error(`glyph server: bad PORT "${raw}", expected a number from 0 to 65535`);
  process.exit(1);
}
try {
  const server = await startServer({ port });
  console.log(`glyph server: listening on ${server.port}`);
} catch (err) {
  console.error(`glyph server: cannot listen on ${port}: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
