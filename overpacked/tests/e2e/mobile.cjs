// Mobile play-test: emulates a phone (touch, mobile UA, landscape then
// portrait), drives the on-screen controls with real multi-touch events via
// the Chrome DevTools Protocol, and fails on console errors.
// Usage: start `npm run dev`, then `npm run e2e:mobile`.
const { chromium, devices } = require('playwright');
const fs = require('fs');
const path = require('path');

const URL = process.env.OP_URL || 'http://127.0.0.1:5173/';
const OUT = path.join(__dirname, '../../test-output');
fs.mkdirSync(OUT, { recursive: true });
const fail = (msg) => { throw new Error(msg); };

(async () => {
  const phone = devices['Pixel 7'];
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ ...phone, viewport: { width: phone.viewport.height, height: phone.viewport.width }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y, id]) => ({ x, y, id })) });

  await page.goto(URL);
  await page.waitForFunction(() => window.__overpacked && window.__overpacked.sim, null, { timeout: 20000 });
  await page.waitForTimeout(800);
  const st = () => page.evaluate(() => {
    const o = window.__overpacked, s = o.sim;
    return { p: s.players.map((p) => ({ x: p.xf.px, y: p.xf.py, z: p.xf.pz, hold: p.hold ? p.hold.item : -1, charge: p.charge })), stats: o.stats };
  });

  // First touch reveals the controls.
  await touch('touchStart', [[420, 60, 1]]);
  await touch('touchEnd', []);
  await page.waitForTimeout(200);
  const visible = await page.evaluate(() => getComputedStyle(document.getElementById('touch')).display !== 'none');
  if (!visible) fail('touch controls did not appear after first touch');
  await page.screenshot({ path: path.join(OUT, 'm1-landscape.png') });

  // Thumbstick: drag up (towards the van) and, with a second finger, press JUMP.
  const jumpBox = await page.locator('.b-jump').boundingBox();
  const a = await st();
  await touch('touchStart', [[110, 300, 1]]);
  for (let i = 1; i <= 6; i++) { await touch('touchMove', [[110, 300 - i * 12, 1]]); await page.waitForTimeout(30); }
  await page.waitForTimeout(400);
  const mid = await st();
  await touch('touchStart', [[110, 228, 1], [jumpBox.x + jumpBox.width / 2, jumpBox.y + jumpBox.height / 2, 2]]);
  await page.waitForTimeout(150);
  const air = await st();
  await touch('touchEnd', []);
  console.log(`stick: P1 moved ${(a.p[0].z - mid.p[0].z).toFixed(2)} m towards van; jump while moving lifted ${(air.p[0].y - mid.p[0].y).toFixed(2)} m`);
  if (a.p[0].z - mid.p[0].z < 0.8) fail('thumbstick did not move player 1');
  if (air.p[0].y - mid.p[0].y < 0.2) fail('multi-touch jump did not register');
  if (Math.abs(a.p[1].x - mid.p[1].x) > 0.05) fail('touch moved player 2, should only drive player 1');

  // Grab the gnome with the GRAB button, then charge and throw with THROW.
  await page.evaluate(() => {
    const s = window.__overpacked.sim;
    const g = s.items.find((i) => i.def.id === 'gnome');
    const t = g.body.translation();
    s.placePlayer(0, t.x, t.z + 0.95, Math.PI);
  });
  await page.waitForTimeout(300);
  const tap = async (sel, holdMs = 80) => {
    const b = await page.locator(sel).boundingBox();
    await touch('touchStart', [[b.x + b.width / 2, b.y + b.height / 2, 3]]);
    await page.waitForTimeout(holdMs);
    await touch('touchEnd', []);
  };
  await tap('.b-grab');
  await page.waitForTimeout(400);
  const held = await st();
  if (held.p[0].hold < 0) fail('GRAB button did not pick up the gnome');
  const labels = await page.evaluate(() => ({
    grab: document.querySelector('.b-grab span').textContent,
    turnVisible: !document.querySelector('.b-rotate').classList.contains('hidden'),
  }));
  console.log(`grab: holding item ${held.p[0].hold}, button now says ${labels.grab}, turn button visible: ${labels.turnVisible}`);
  if (labels.grab !== 'DROP' || !labels.turnVisible) fail('context-sensitive buttons did not update');
  const tb = await page.locator('.b-throw').boundingBox();
  await touch('touchStart', [[tb.x + tb.width / 2, tb.y + tb.height / 2, 4]]);
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(OUT, 'm2-charging.png') });
  await touch('touchEnd', []);
  await page.waitForTimeout(300);
  const thrown = await st();
  if (thrown.p[0].hold >= 0) fail('THROW did not release the item');
  console.log('throw: released OK');

  const ls = await st();
  console.log(`landscape: ${ls.stats.fps} fps (software GL), ${ls.stats.drawCalls} draw calls, pixel ratio ${ls.stats.pixelRatio}, physics ${ls.stats.stepMs} ms`);

  // Portrait: both players still framed by the camera.
  await page.setViewportSize({ width: phone.viewport.width, height: phone.viewport.height });
  await page.evaluate(() => window.__overpacked.restart());
  await page.waitForTimeout(1200);
  await page.screenshot({ path: path.join(OUT, 'm3-portrait.png') });
  const framed = await page.evaluate(() => {
    const o = window.__overpacked;
    return o.sim.players.map((p) => o.project(p.xf.px, p.xf.py, p.xf.pz));
  });
  const vw = phone.viewport.width, vh = phone.viewport.height;
  console.log(`portrait: players on screen at ${framed.map((f) => `(${f.x.toFixed(0)},${f.y.toFixed(0)})`).join(' ')} in ${vw}x${vh}`);
  if (!framed.every((f) => f.visible && f.x > 0 && f.x < vw && f.y > 0 && f.y < vh)) fail('portrait camera does not frame both players');

  // Restart button in the top bar works by touch.
  const tickBefore = await page.evaluate(() => window.__overpacked.sim.tick);
  await tap('.topbar button:first-child');
  await page.waitForTimeout(100);
  const tickAfter = await page.evaluate(() => window.__overpacked.sim.tick);
  if (!(tickAfter < tickBefore)) fail('restart button did not restart');
  console.log('restart button: OK');

  await browser.close();
  const real = errors.filter((e) => !/GPU stall|swiftshader|Automatic fallback/i.test(e));
  if (real.length) { console.error('Console errors/warnings:\n' + real.join('\n')); process.exit(1); }
  console.log('MOBILE E2E OK');
})().catch((e) => { console.error(e); process.exit(1); });
