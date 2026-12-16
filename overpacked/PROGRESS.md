# Overpacked: progress log

## Status
**Milestone 1 (Toy box): done, awaiting feedback.**

| Milestone | State |
|---|---|
| 1. Toy box | ✅ built and tested |
| 2. Full round (pack → drive → deliver) | not started (rider-in-van prototype comes first) |
| 3. Content and polish | not started |
| 4. Sharing | not started |
| 5. Online | needs a separate plan and cost estimate first |

## How to run
```
cd overpacked
npm install
npm run dev        # http://127.0.0.1:5173
npm test           # unit + headless physics tests
npm run e2e        # browser play-test (needs `npm run dev` running)
npm run build      # typecheck + production build
```

## Architecture (as built)
- `src/config/tuning.ts` holds every tunable number. The debug panel (backtick key) edits it live.
- `src/sim/` is the headless simulation (TypeScript + Rapier).
  - It is typechecked with `tsconfig.sim.json`, which has no DOM lib, so browser APIs can't creep in.
  - `Sim.step(inputs)` advances one fixed 1/60 s tick.
  - State is read from `sim.players` / `sim.items`, which keep `xf`/`prev` transforms for interpolation.
  - Events come out of `sim.drainEvents()`.
- `src/sim/items/defs.ts` defines items as pure data.
  - Parts with `collide !== false` become colliders.
  - Every part becomes a mesh.
- `src/sim/bot.ts` holds scripted simulated players, used by tests and the e2e run (and later solo mode).
- `src/client/` holds the browser side.
  - Three.js rendering with interpolation (`render/`).
  - Keyboard and gamepad input (`input/`).
  - Web Audio synth (`audio/`).
  - HUD and debug panel (`ui/`).
  - `main.ts` runs the fixed-step accumulator, capped at 5 steps per frame.
- Test hook: `window.__overpacked` exposes `sim`, `setInputOverride`, `restart`, `bots` and `stats`.

## Decisions
- **Rapier build:** `@dimforge/rapier3d-compat` 0.21 (WASM inlined), so the same code runs in browser, Vitest and Node.
- **Characters** are dynamic capsules with locked rotation. They chase a target velocity with capped acceleration, measured relative to the body they stand on, which prepares for the moving van. This makes bumping and shoving real.
  - Jumps get coyote time and input buffering (6 ticks each).
- **Holding:**
  - **Grip force.** A capped spring-damper force pulls on each holder's grab point, plus gravity compensation. Nothing is teleported.
  - **Reaction.** Each holder is pushed back by 60% of the horizontal force.
  - **Contact filtering.** A physics hook disables contact between a holder and the item they hold.
  - **Heavy items.** Per-holder strength caps make two-player items liftable only by two. One player can lift one end and drag (it emerges from torque, with no special case).
  - **Breaking.** The grip breaks when the grab point is more than `grab.breakDistance` from its target, which settles tug-of-war.
  - **Turning.** On grab, the item's pose relative to the player snaps to the nearest 90° orientation. Turn (yaw) and tip (pitch) work in 90° steps, which makes stacking line up.
  - **Facing during heavy carries.** Holders keep facing their grip and strafe, so a shared sofa isn't wrenched around when someone turns.
- **Throw:** hold to charge (0.8 s), release to throw.
  - Heavier items fly proportionally slower.
  - Empty-handed, the same button shoves; a fully charged shove makes the other player drop what they hold.
  - Two players can hold any item. Grabbing a light item someone else holds starts a tug-of-war.
- **Masses:** simulation mass is kept within 15:1 across items and players (unit-tested). `displayKg` is cosmetic.
- **Stability:** a global speed cap applies, plus CCD on items whose smallest dimension is under 0.6 m. Anything below `world.killY` or far outside the world is recovered.
- **Controls:**
  - P1 keyboard: WASD to move, Space jump, R grab, F throw, Q turn, E tip.
  - P2 keyboard: Arrows to move, Right Shift jump, `.` grab, `/` throw, `,` turn, `;` tip. The numpad also works.
  - Pads: stick or D-pad to move, A jump, X grab, B or RT throw, LB turn, RB tip, Start restart.
  - With one pad connected, it controls P2.
- **Readability:** P1 "Pip" is a round orange bean with an orange-red beanie. P2 "Bruno" is a teal block with a yellow cap. They differ by shape as well as colour.
- **Camera:** one shared camera keeps both players in frame, biased towards the van. The van roof fades out when someone is inside.

## Measurements (this container, headless Chromium with software WebGL)
- Physics: about 1.4 ms per step with 40 loose items in Node, and about 1 ms per frame for 5 items in the browser.
- CPU render time: about 1.4 ms per frame.
- The frame rate here is about 11–12 fps, because the sandbox renders WebGL in software (SwiftShader). This does **not** measure real GPU performance. It needs checking on a real laptop (open the debug panel to see fps).
- Restarting rebuilds the simulation in about 4 ms.

## Known issues / watch list
- The real-GPU frame rate is unmeasured (see above). Shadows use one 2048² map that follows the camera.
- With many items queued for spawn, extra items drop from higher up in the same 12 driveway slots. That's fine for the stress test; M3 needs proper layout.
- Bot path-finding is naive: the e2e script sets up the sofa carry by placing players. Real players don't need this.
- The item quirks (`quirk` field) are data only so far, implemented in M3.
- The packing timer and round flow arrive in M2. M1 is a free-play sandbox with an "in the van" counter.

## Next steps
1. Get feedback on M1 feel: grab, carry and throw tuning.
2. Milestone 2 starts with a standalone rider-in-moving-van prototype, as agreed.
