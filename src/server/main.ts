// `npm run server`: the room server on PORT (8787 by default).
import { startServer } from './server.ts';

const raw = process.env.PORT ?? '8787';
const port = Number(raw);
// Number('') and Number(' ') are 0, a random port: accept digits only.
if (!/^\d{1,5}$/.test(raw) || port > 65535) {
  console.error(`glyph server: bad PORT "${raw}", expected a number from 0 to 65535`);
  process.exit(1);
}
const server = await startServer({ port });
console.log(`glyph server: listening on ${server.port}`);
