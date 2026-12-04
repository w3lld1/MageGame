// End-to-end check of the online duel: a local PeerJS broker, a build that points at it, two browser pages.
// Run: npm run e2e (needs Playwright with Chromium installed). Not in CI yet: it needs a browser on the runner.
const { execSync, spawn } = require('node:child_process');
const { PeerServer } = require('peer');
const { chromium } = require('playwright');

(async () => {
  const broker = PeerServer({ port: 9000, host: '127.0.0.1', path: '/' });
  execSync('npx vite build --outDir .e2e-dist --emptyOutDir', { env: { ...process.env, VITE_PEER_HOST: '127.0.0.1:9000' }, stdio: 'ignore' });
  const preview = spawn('npx', ['vite', 'preview', '--outDir', '.e2e-dist', '--port', '4174', '--strictPort'], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 2500));
  const browser = await chromium.launch();
  let failed = '';
  try {
    const host = await browser.newPage();
    const errors = [];
    host.on('pageerror', (e) => errors.push(String(e)));
    await host.goto('http://localhost:4174/');
    await host.click('#online');
    await host.waitForFunction(() => document.querySelector('#status')?.textContent?.includes('Жду'), null, { timeout: 10000 });
    const url = await host.textContent('#url');
    const guest = await browser.newPage();
    guest.on('pageerror', (e) => errors.push(String(e)));
    await guest.goto(url);
    // Both sides are in the fight once the overlay is gone.
    await host.waitForSelector('#overlay.hidden', { state: 'attached', timeout: 15000 });
    await guest.waitForSelector('#overlay.hidden', { state: 'attached', timeout: 15000 });
    await guest.waitForTimeout(2000);
    await guest.mouse.move(100, 300);
    await guest.keyboard.down('KeyA');
    await guest.waitForTimeout(800);
    await guest.keyboard.up('KeyA');
    if (errors.length) failed = `page errors: ${errors.join('; ')}`;
  } catch (e) {
    failed = String(e);
  } finally {
    await browser.close();
    preview.kill();
    broker.close?.();
  }
  if (failed) { console.error(`FAIL ${failed}`); process.exit(1); }
  console.log('PASS online duel connects and runs');
  process.exit(0);
})();
