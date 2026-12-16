import './style.css';
import { TUNING } from '../config/tuning';
import { Sim, initPhysics, DT, type SimEvent } from '../sim/sim';
import { emptyInput, type PlayerInput } from '../sim/input';
import { GameView } from './render/scene';
import { Devices, toWorld } from './input/devices';
import { Synth } from './audio/synth';
import { Hud } from './ui/hud';
import { DebugPanel } from './ui/debug-panel';
import * as bots from '../sim/bot';
import { TouchControls } from './input/touch';
import { PLAYER_STYLE } from './render/characters';

const MAX_STEPS_PER_FRAME = 5; // avoid the spiral of death after a stall

async function boot() {
  const canvas = document.getElementById('game') as HTMLCanvasElement;
  await initPhysics();

  const view = new GameView(canvas);
  const devices = new Devices();
  const synth = new Synth();
  const hud = new Hud();
  let seed = 1;
  let sim = new Sim({ seed });
  view.attach(sim);

  const onRestart: (() => void)[] = [];
  const restart = () => {
    const t0 = performance.now();
    onRestart.forEach((f) => f());
    sim.free();
    seed++;
    sim = new Sim({ seed });
    view.attach(sim);
    hud.showToast(`Fresh load! (${Math.round(performance.now() - t0)} ms)`, 1.5);
  };
  const debug = new DebugPanel(restart);
  devices.onCommand = (cmd) => {
    if (cmd === 'restart') restart();
    if (cmd === 'debug') debug.toggle();
    if (cmd === 'help') hud.toggleHelp();
  };
  devices.onFirstGesture = () => synth.start();
  const onResize = () => view.resize();
  window.addEventListener('resize', onResize);
  window.visualViewport?.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', () => setTimeout(onResize, 250));
  // Mobile browsers suspend audio in the background; resume on return and on taps.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) synth.resume(); });
  window.addEventListener('pointerup', () => synth.resume());
  // iOS: block pinch-zoom gestures over the game.
  document.addEventListener('gesturestart', (e) => e.preventDefault());

  // Touch controls drive player 1 on this device (one player per phone).
  const touch = new TouchControls(view, () => sim, 0, PLAYER_STYLE[0].color);
  devices.touch = touch;
  touch.onFirstTouch = () => synth.start();
  onRestart.push(() => touch.reset());
  buildTopBar(restart, () => debug.toggle());

  // Test hook: lets automated tests drive "simulated players" through the same
  // input path as real devices, and read the state.
  let override: ((sim: Sim) => PlayerInput[]) | null = null;
  const hook = {
    get sim() { return sim; },
    setInputOverride(fn: ((sim: Sim) => PlayerInput[]) | null) { override = fn; },
    restart,
    stats: { fps: 0, stepMs: 0, renderMs: 0, drawCalls: 0, pixelRatio: 0 },
    TUNING,
    bots,
    project: (x: number, y: number, z: number) => view.toScreen(x, y, z),
  };
  (window as unknown as { __overpacked: typeof hook }).__overpacked = hook;

  let acc = 0;
  let last = performance.now();
  let fpsFrames = 0, fpsTime = 0;

  const frame = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    acc += dt;

    const raw = devices.poll();
    const camYaw = 0; // shared packing camera always looks along -Z
    const inputs: PlayerInput[] = override ? override(sim) : raw.map((r) => toWorld(r, camYaw));
    if (debug.open && !override) inputs.forEach((_, i) => (inputs[i] = emptyInput()));

    const tStep = performance.now();
    let steps = 0;
    while (acc >= DT && steps < MAX_STEPS_PER_FRAME) {
      sim.step(inputs);
      acc -= DT;
      steps++;
    }
    if (steps === MAX_STEPS_PER_FRAME) acc = 0;
    const stepMs = performance.now() - tStep;

    handleEvents(sim.drainEvents(), view, synth);

    const tRender = performance.now();
    view.render(acc / DT, dt, sim.players.map((p) => (p.charging ? p.charge : 0)));
    const p1 = sim.players[0];
    const p2 = sim.players[1];
    const partnerNear = Math.hypot(p1.xf.px - p2.xf.px, p1.xf.pz - p2.xf.pz) < TUNING.throw.shoveRange + 0.6;
    touch.update(!!p1.hold, p1.charging ? p1.charge : 0, partnerNear);
    hud.update(dt, sim, view, devices.padOwner, touch.active);
    const renderMs = performance.now() - tRender;

    fpsFrames++;
    fpsTime += dt;
    if (fpsTime >= 0.5) {
      hook.stats.fps = Math.round(fpsFrames / fpsTime);
      hook.stats.stepMs = +stepMs.toFixed(2);
      hook.stats.renderMs = +renderMs.toFixed(2);
      hook.stats.drawCalls = view.renderer.info.render.calls;
      hook.stats.pixelRatio = view.pixelRatio;
      debug.setStats(`${hook.stats.fps} fps · physics ${hook.stats.stepMs} ms · render ${hook.stats.renderMs} ms · ${hook.stats.drawCalls} draws · res ×${view.pixelRatio} · ${sim.items.length} items`);
      fpsFrames = 0;
      fpsTime = 0;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/** Touch-only buttons: restart, fullscreen (where supported), tuning (with ?debug in the URL). */
function buildTopBar(restart: () => void, toggleDebug: () => void) {
  const bar = document.createElement('div');
  bar.className = 'topbar';
  const add = (label: string, fn: () => void) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.addEventListener('click', fn);
    bar.appendChild(b);
  };
  add('⟲ Restart', restart);
  const root = document.documentElement;
  if (root.requestFullscreen) {
    add('⛶', () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else root.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
    });
  }
  if (location.search.includes('debug')) add('⚙', toggleDebug);
  document.body.appendChild(bar);
}

function handleEvents(events: SimEvent[], view: GameView, synth: Synth) {
  const t = TUNING.impacts;
  for (const e of events) {
    switch (e.type) {
      case 'impact': {
        const s = Math.min(1, e.force / (t.shakeForce * 1.5));
        synth.thud(s);
        view.pulseItem(e.item, 0.02 + s * 0.06);
        if (s > 0.15) view.fx.dust(e.x, Math.max(0, e.y - 0.4), e.z, s);
        if (e.force > t.shakeForce) { view.fx.addShake(0.15 + s * 0.25); navigator.vibrate?.(25); }
        break;
      }
      case 'grab': synth.grab(); view.chars[e.player]?.kick(-1.2); if (e.player === 0) navigator.vibrate?.(15); break;
      case 'release': if (e.reason === 'break') synth.strain(); else if (e.reason === 'drop') synth.drop(); break;
      case 'throw': synth.throwWhoosh(e.power); view.chars[e.player]?.kick(1.5 * e.power); break;
      case 'shove': synth.shove(); view.chars[e.player]?.kick(1.2); break;
      case 'jump': synth.jump(); view.chars[e.player]?.kick(2.2); break;
      case 'land': {
        const s = Math.min(1, e.speed / 12);
        synth.land(s);
        view.chars[e.player]?.kick(-2 - s * 3);
        const p = view.chars[e.player]?.root.position;
        if (p) view.fx.dust(p.x, p.y - 0.7, p.z, s * 0.6);
        break;
      }
      case 'respawn': synth.pop(); break;
    }
  }
}

boot().catch((err) => {
  console.error(err);
  document.body.insertAdjacentHTML('beforeend', `<pre class="fatal">${String(err)}</pre>`);
});
