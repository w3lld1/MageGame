// End-to-end check of the online duel: a local PeerJS broker, a build that points at it, two browser pages.
// Run: npm run e2e (Playwright is a dev dependency; the first time run `npx playwright install chromium`). CI runs it
// when a PR touches the online code (.github/workflows/ci.yml).
const { execSync, spawn } = require('node:child_process');
const { PeerServer } = require('peer');
const { chromium } = require('playwright');

// A small window: CI draws the 3D picture without a GPU, and the timing checks below need a steady frame rate.
const PAGE = { viewport: { width: 480, height: 270 } };

(async () => {
  const broker = PeerServer({ port: 9000, host: '127.0.0.1', path: '/' });
  execSync('npx vite build --outDir .e2e-dist --emptyOutDir', { env: { ...process.env, VITE_PEER_HOST: '127.0.0.1:9000', VITE_NET_DELAY: '60' }, stdio: 'ignore' });
  // Its own process group, so the whole group (npx and the vite child) can be stopped on every way out.
  const preview = spawn('npx', ['vite', 'preview', '--outDir', '.e2e-dist', '--port', '4174', '--strictPort'], { stdio: 'ignore', detached: true });
  preview.on('error', (e) => console.error('cannot start the preview server', e));
  const stopPreview = () => {
    try { process.kill(-preview.pid); } catch (e) { if (e.code !== 'ESRCH') console.error('cannot stop the preview server', e); }
  };
  process.on('exit', stopPreview);
  process.on('SIGINT', () => process.exit(130));
  let browser = null;
  let failed = '';
  try {
    // Wait until the preview server answers instead of a fixed sleep.
    for (let i = 0; ; i++) {
      try { if ((await fetch('http://localhost:4174/')).ok) break; } catch { /* not up yet */ }
      if (i > 50) throw new Error('preview server did not start');
      await new Promise((r) => setTimeout(r, 200));
    }
    browser = await chromium.launch();
    const host = await browser.newPage(PAGE);
    const errors = [];
    const watch = (page, who) => {
      page.on('pageerror', (e) => errors.push(`${who}: ${e}`));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(`${who} console: ${m.text()}`); });
    };
    watch(host, 'host');
    await host.goto('http://localhost:4174/');
    await host.click('#online');
    await host.waitForFunction(() => document.querySelector('#status')?.textContent?.includes('Жду'), null, { timeout: 10000 });
    const url = await host.textContent('#url');
    const guest = await browser.newPage(PAGE);
    watch(guest, 'guest');
    await guest.goto(url);
    // Both sides are in the fight once the overlay is gone.
    await host.waitForSelector('#overlay.hidden', { state: 'attached', timeout: 15000 });
    await guest.waitForSelector('#overlay.hidden', { state: 'attached', timeout: 15000 });
    // The guest's key press must move the guest's mage on the host, and the host's snapshots must show it to the guest.
    const guestX = (page) => page.evaluate(() => window.__glyph()?.state.mages[1].x);
    await host.waitForFunction(() => window.__glyph()?.state.phase === 'fight', null, { timeout: 10000 });
    // The HUD names both players and shows the host's own keys.
    const texts = (sel) => host.$$eval(sel, (els) => els.map((e) => e.firstChild.textContent).join());
    const hud = [await texts('#hud:not(.hidden) .who b'), await texts('#hud .p1 kbd'), await texts('#hud .round')].join(' | ');
    if (hud !== 'Ты,Гость | ЛКМ,ПКМ,Q,E | Раунд 1') throw new Error(`HUD shows: ${hud}`);
    const before = await guestX(host);
    const arenas = [await host.evaluate(() => window.__glyph().state.arena), await guest.evaluate(() => window.__glyph().state.arena)];
    if (arenas[0] !== arenas[1]) throw new Error(`host and guest play different arenas: ${arenas}`);
    await guest.mouse.move(100, 200);
    await guest.keyboard.down('KeyA');
    await guest.waitForTimeout(400);
    // Each message waits 60 ms (VITE_NET_DELAY), so the host's view of the guest is two delays behind the keys;
    // the guest's prediction of its own mage must run ahead of the last snapshot while the key is held.
    const lead = await guest.evaluate(() => { const g = window.__glyph(); return g.state.mages[1].x - g.predicted.mages[1].x; });
    console.log(`prediction lead ${lead.toFixed(1)} wu`);
    if (!(lead > 3)) throw new Error(`guest prediction does not run ahead of the snapshot: lead ${lead}`);
    await guest.waitForTimeout(400);
    await guest.keyboard.up('KeyA');
    await guest.waitForTimeout(600);
    const [onHost, onGuest] = [await guestX(host), await guestX(guest)];
    if (!(onHost < before - 5)) throw new Error(`guest mage did not move on the host: ${before} -> ${onHost}`);
    if (Math.abs(onGuest - onHost) > 10) throw new Error(`guest view is out of sync: host ${onHost}, guest ${onGuest}`);
    // The guest's prediction of its own mage agrees with the host once the keys are released.
    const predicted = await guest.evaluate(() => window.__glyph()?.predicted?.mages[1].x);
    if (typeof predicted !== 'number' || Math.abs(predicted - onHost) > 10) throw new Error(`guest prediction is off: host ${onHost}, predicted ${predicted}`);
    // Every open page draws 3D on the CPU: close what is done.
    await guest.close();
    await host.close();
    // A friend's build link opens the builder with that build, then the address is the plain page again.
    const friend = await browser.newPage(PAGE);
    watch(friend, 'friend');
    await friend.goto('http://localhost:4174/?build=05za017e0');
    await friend.waitForSelector('.builder');
    const code = await friend.textContent('#code');
    if (code !== '05za017e0' || !(await friend.textContent('.msg'))?.includes('по ссылке') || new URL(friend.url()).search !== '') {
      throw new Error(`build link did not open: code ${code}, url ${friend.url()}`);
    }
    await friend.goto('http://localhost:4174/?build=bad');
    await friend.waitForSelector('.builder');
    if (!(await friend.textContent('.msg'))?.includes('не подходит')) throw new Error('a broken build link shows no error');
    // A lost GPU stops a local fight with a note, and the fight goes on when the GPU is back.
    await friend.goto('http://localhost:4174/');
    await friend.click('#vsbot');
    await friend.waitForFunction(() => window.__glyph()?.state.tick > 5);
    await friend.evaluate(() => { const gl = document.getElementById('screen').getContext('webgl2'); window.__lose = gl.getExtension('WEBGL_lose_context'); window.__lose.loseContext(); });
    await friend.waitForFunction(() => document.getElementById('tips').textContent.includes('Картинка пропала'));
    const stopped = await friend.evaluate(() => window.__glyph().state.tick);
    await friend.waitForTimeout(500);
    if ((await friend.evaluate(() => window.__glyph().state.tick)) !== stopped) throw new Error('the fight goes on without a picture');
    await friend.evaluate(() => window.__lose.restoreContext());
    await friend.waitForFunction((t) => window.__glyph().state.tick > t, stopped, { timeout: 10000 });
    await friend.close();
    // Without WebGL the page says what to do.
    const old = await browser.newPage(PAGE);
    await old.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; });
    await old.goto('http://localhost:4174/');
    if (!(await old.textContent('#overlay')).includes('нужен WebGL 2')) throw new Error('no message without WebGL');
    if (errors.length) failed = `page errors: ${errors.join('; ')}`;
  } catch (e) {
    failed = String(e);
  } finally {
    stopPreview();
    broker.close?.();
    await browser?.close().catch((e) => console.error('cannot close the browser', e));
  }
  if (failed) { console.error(`FAIL ${failed}`); process.exit(1); }
  console.log('PASS online duel connects and runs; build links open');
  process.exit(0);
})().catch((e) => { console.error(`FAIL ${e}`); process.exit(1); });
