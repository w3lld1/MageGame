// End-to-end check of the online duel: a local room server, a build that points at it, two browser pages.
// Run: npm run e2e (Playwright is a dev dependency; the first time run `npx playwright install chromium`). CI runs it
// when a PR touches the online code (.github/workflows/ci.yml).
const { execSync, spawn } = require('node:child_process');
const { chromium } = require('playwright');

const SERVER_PORT = '8790';

(async () => {
  execSync('npx vite build --outDir .e2e-dist --emptyOutDir', {
    env: { ...process.env, VITE_ROOM_SERVER: `ws://127.0.0.1:${SERVER_PORT}`, VITE_NET_DELAY: '60', VITE_E2E: '1' }, stdio: ['ignore', 'ignore', 'inherit'],
  });
  // Each in its own process group, so the whole group (npm or npx and the node child) can be stopped on every way out.
  const start = (name, cmd, args, env) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'], detached: true, env: { ...process.env, ...env } });
    child.on('error', (e) => console.error(`cannot start the ${name}`, e));
    const stop = () => {
      if (child.pid === undefined) return; // never started: the error handler said why
      try { process.kill(-child.pid); } catch (e) { if (e.code !== 'ESRCH') console.error(`cannot stop the ${name}`, e); }
    };
    process.on('exit', stop);
    return { child, stop };
  };
  const server = start('room server', 'npm', ['run', 'server'], { PORT: SERVER_PORT });
  const preview = start('preview server', 'npx', ['vite', 'preview', '--outDir', '.e2e-dist', '--port', '4174', '--strictPort']);
  preview.child.stdout.resume();
  process.on('SIGINT', () => process.exit(130));
  process.on('SIGTERM', () => process.exit(143));
  // Set when the room server dies, so a later timeout names the real cause.
  let serverGone = '';
  server.child.on('exit', (code, signal) => { serverGone = `room server exited with ${code ?? signal}`; });
  let browser = null;
  let failed = '';
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('room server did not start')), 10000);
      let out = '';
      const onData = (d) => {
        out += d;
        if (!out.includes(`glyph server: listening on ${SERVER_PORT}`)) return;
        clearTimeout(timer);
        server.child.stdout.off('data', onData).resume();
        resolve();
      };
      server.child.stdout.on('data', onData);
      server.child.once('exit', () => { clearTimeout(timer); reject(new Error(serverGone)); });
    });
    // Wait until the preview server answers instead of a fixed sleep.
    for (let i = 0; ; i++) {
      try { if ((await fetch('http://localhost:4174/')).ok) break; } catch { /* not up yet */ }
      if (i > 50) throw new Error('preview server did not start');
      await new Promise((r) => setTimeout(r, 200));
    }
    browser = await chromium.launch();
    const host = await browser.newPage();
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
    const guest = await browser.newPage();
    watch(guest, 'guest');
    await guest.goto(url);
    // Both sides are in the fight once the overlay is gone.
    await host.waitForSelector('#overlay.hidden', { state: 'attached', timeout: 15000 });
    await guest.waitForSelector('#overlay.hidden', { state: 'attached', timeout: 15000 });
    // The creator plays seat 0, the friend seat 1, each sees itself as «Ты».
    const seats = [await host.evaluate(() => window.__glyph().seat), await guest.evaluate(() => window.__glyph().seat)];
    if (seats[0] !== 0 || seats[1] !== 1) throw new Error(`wrong seats: ${seats}`);
    // The guest's key press must move the guest's mage on the host, through the server's snapshots.
    const mageX = (page, i) => page.evaluate((n) => window.__glyph()?.state.mages[n].x, i);
    const guestX = (page) => mageX(page, 1);
    await host.waitForFunction(() => window.__glyph()?.state.phase === 'fight', null, { timeout: 10000 });
    await guest.waitForFunction(() => window.__glyph()?.state.phase === 'fight', null, { timeout: 10000 });
    const before = await guestX(host);
    const arenas = [await host.evaluate(() => window.__glyph().state.arena), await guest.evaluate(() => window.__glyph().state.arena)];
    if (arenas[0] !== arenas[1]) throw new Error(`host and guest play different arenas: ${arenas}`);
    await guest.mouse.move(100, 300);
    await guest.keyboard.down('KeyA');
    // Each message waits 60 ms (VITE_NET_DELAY), so the host's view of the guest is two delays behind the keys;
    // the guest's prediction of its own mage must run ahead of the last snapshot while the key is held. The lead is
    // the largest seen over 800 ms of frames from the key press: it saws with every snapshot, and on a slow CI runner
    // one sample could land right after a burst of late snapshots (2.8 wu seen there, 4.8-7 locally).
    const lead = await guest.evaluate(() => new Promise((done) => {
      let best = -Infinity;
      const t0 = performance.now();
      const sample = () => {
        const g = window.__glyph();
        best = Math.max(best, g.state.mages[1].x - g.predicted.mages[1].x);
        if (performance.now() - t0 < 800) requestAnimationFrame(sample); else done(best);
      };
      sample();
    }));
    console.log(`prediction lead ${lead.toFixed(1)} wu, arena ${arenas[0]}`);
    if (!(lead > 3)) throw new Error(`guest prediction does not run ahead of the snapshot: lead ${lead}`);
    await guest.keyboard.up('KeyA');
    await guest.waitForTimeout(600);
    const [onHost, onGuest] = [await guestX(host), await guestX(guest)];
    if (!(onHost < before - 5)) throw new Error(`guest mage did not move on the host: ${before} -> ${onHost}`);
    if (Math.abs(onGuest - onHost) > 10) throw new Error(`guest view is out of sync: host ${onHost}, guest ${onGuest}`);
    // The guest's prediction of its own mage agrees with the host once the keys are released.
    const predicted = await guest.evaluate(() => window.__glyph()?.predicted?.mages[1].x);
    if (typeof predicted !== 'number' || Math.abs(predicted - onHost) > 10) throw new Error(`guest prediction is off: host ${onHost}, predicted ${predicted}`);
    // And the other way: the creator's key press moves mage 0 on the friend's screen.
    const hostBefore = await mageX(guest, 0);
    await host.mouse.move(100, 300);
    await host.keyboard.down('KeyA');
    await host.waitForTimeout(600);
    await host.keyboard.up('KeyA');
    await host.waitForTimeout(600);
    const hostAfter = await mageX(guest, 0);
    if (!(hostAfter < hostBefore - 5)) throw new Error(`creator mage did not move on the friend's screen: ${hostBefore} -> ${hostAfter}`);
    // An opponent who leaves in the intro (1.5 s) sends the one who stays to the waiting screen with the same link,
    // in seat 0; the next opponent starts a new fight. First the friend leaves, then the creator.
    const fresh = async (who, url = 'http://localhost:4174/') => { const p = await browser.newPage(); watch(p, who); await p.goto(url); return p; };
    const fighting = (page) => page.waitForSelector('#overlay.hidden', { state: 'attached', timeout: 15000 });
    const waiting = (page, url) => page.waitForFunction((u) => document.querySelector('#overlay')?.textContent?.includes('Соперник вышел')
      && document.querySelector('#overlay code')?.textContent === u, url, { timeout: 10000 });
    const seatOf = (page) => page.evaluate(() => window.__glyph()?.seat);
    const creator = await fresh('creator');
    await creator.click('#online');
    await creator.waitForFunction(() => document.querySelector('#status')?.textContent?.includes('Жду'), null, { timeout: 10000 });
    const room = await creator.textContent('#url');
    if (!room) throw new Error('no room link on the creator page');
    const quitter = await fresh('quitter', room);
    await fighting(creator);
    await quitter.close();
    await waiting(creator, room);
    const second = await fresh('second', room);
    await fighting(creator);
    await fighting(second);
    await creator.close();
    await waiting(second, room);
    const third = await fresh('third', room);
    await fighting(second);
    if ((await seatOf(second)) !== 0 || (await seatOf(third)) !== 1) throw new Error(`wrong seats after the creator left: ${await seatOf(second)}, ${await seatOf(third)}`);
    // The friend moved to seat 0: its keys move mage 0 on the new opponent's screen (input numbers still accepted).
    await second.waitForFunction(() => window.__glyph()?.state.phase === 'fight', null, { timeout: 10000 });
    const movedBefore = await mageX(third, 0);
    await second.mouse.move(100, 300);
    await second.keyboard.down('KeyA');
    await second.waitForTimeout(600);
    await second.keyboard.up('KeyA');
    await second.waitForTimeout(600);
    const movedAfter = await mageX(third, 0);
    if (!(movedAfter < movedBefore - 5)) throw new Error(`seat 0 after the move did not move on the opponent's screen: ${movedBefore} -> ${movedAfter}`);
    const own = await second.evaluate(() => window.__glyph()?.predicted?.mages[0].x);
    if (typeof own !== 'number' || Math.abs(own - movedAfter) > 10) throw new Error(`seat 0 prediction is off: ${own} vs ${movedAfter}`);
    // Esc on the waiting screen leaves the room for the menu.
    await third.close();
    await second.close();
    const lone = await fresh('lone');
    await lone.click('#online');
    await lone.waitForFunction(() => document.querySelector('#status')?.textContent?.includes('Жду'), null, { timeout: 10000 });
    const loneRoom = await lone.textContent('#url');
    if (!loneRoom) throw new Error('no room link on the lone page');
    const visitor = await fresh('visitor', loneRoom);
    await fighting(lone);
    await visitor.close();
    await waiting(lone, loneRoom);
    await lone.keyboard.press('Escape');
    await lone.waitForSelector('#online', { timeout: 5000 });
    // A friend's build link opens the builder with that build, then the address is the plain page again.
    const friend = await browser.newPage();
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
    if (errors.length) failed = `page errors: ${errors.join('; ')}`;
  } catch (e) {
    failed = serverGone ? `${serverGone}; ${e}` : String(e);
  } finally {
    preview.stop();
    server.stop();
    await browser?.close().catch((e) => console.error('cannot close the browser', e));
  }
  if (failed) { console.error(`FAIL ${failed}`); process.exit(1); }
  console.log('PASS online duel connects and runs; a leaving opponent frees the room; build links open');
  process.exit(0);
})().catch((e) => { console.error(`FAIL ${e}`); process.exit(1); });
