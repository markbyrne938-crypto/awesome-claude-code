# Overpacked: progress log

## Status
**Milestone 1 (Toy box): done. Mobile browser support added. Waiting for approval of the online plan (ONLINE_PLAN.md).**

**Platform change (2026-12-16):** the main target is now the mobile browser, with **one player per phone**. Two-player play on phones therefore needs online play, so milestone 5 is proposed to move up (see ONLINE_PLAN.md). Desktop keyboard and gamepad play stays supported.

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
npm run e2e        # desktop browser play-test (needs `npm run dev` running)
npm run e2e:mobile # emulated phone, real multi-touch gestures (needs `npm run dev`)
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

## Mobile / touch (as built)
- **Direct touch, no virtual joystick.** The first joystick version felt clunky, so it was replaced.
  - Hold or drag a finger on the scene: walk towards it.
  - Tap a spot: walk there.
  - Tap an item: walk to it and pick it up.
  - Taps are under 300 ms and under 14 px of movement.
  - A ring marks the walk target.
- **Contextual buttons on the right edge:**
  - With empty hands: JUMP, plus SHOVE when your partner is close.
  - While holding: THROW (hold to charge, with a ring), DROP, TURN and TIP.
  - Multi-touch works, so you can walk with one finger while charging a throw with another.
- Touch drives player 1 on this device and produces the same `RawInput` as keyboards and pads. The simulation is unaware of it.
- Picking ray-casts the item meshes, then the van, then the ground plane.
- **Rendering for phones:**
  - Static geometry and each item are baked into single vertex-coloured meshes: about 46 draw calls in total, down from several hundred.
  - No MSAA on phones, a 1024² shadow map, and the pixel ratio capped at 1.5.
  - Adaptive resolution drops by 0.25 per second while below 55 fps (floor 0.75) and recovers after 4 good seconds.
- **Screen handling:**
  - `100dvh`, safe-area insets, visualViewport resize, and pinch, double-tap and long-press blocking.
  - Portrait camera pull-back.
  - Audio resumes on taps and when returning to the tab.
  - Light vibration on grab and big impacts (Android only).
- A top bar on touch devices has Restart and fullscreen (where supported). Add `?debug` to the URL for the tuning panel.

## Measurements (this container, headless Chromium with software WebGL)
- Physics: about 1.4 ms per step with 40 loose items in Node, and about 1 ms per frame for 5 items in the browser.
- CPU render time: about 1.4 ms per frame.
- The frame rate here is about 11–12 fps, because the sandbox renders WebGL in software (SwiftShader). This does **not** measure real GPU performance. It needs checking on a real laptop (open the debug panel to see fps).
- Restarting rebuilds the simulation in about 4 ms.
- Emulated phone (Pixel 7 landscape, software GL): 46 draw calls. Adaptive resolution settled at 0.75. Physics about 0.3–0.6 ms per frame.

## Known issues / watch list
- The real-GPU frame rate is unmeasured (see above). Shadows use one 2048² map that follows the camera.
- With many items queued for spawn, extra items drop from higher up in the same 12 driveway slots. That's fine for the stress test; M3 needs proper layout.
- Bot path-finding is naive: the e2e script sets up the sofa carry by placing players. Real players don't need this.
- The item quirks (`quirk` field) are data only so far, implemented in M3.
- The packing timer and round flow arrive in M2. M1 is a free-play sandbox with an "in the van" counter.

- Throw direction on touch is the way you last walked. Swipe-to-throw is a possible improvement if aiming feels vague.
- Not yet tested on a real phone: real GPU frame rate, iOS Safari audio unlock, and notch and safe-area layout.

## Next steps
1. Feedback on the touch controls on a real phone.
2. Approval of ONLINE_PLAN.md. The proposal is to build two-phone online play next, on the toy box, before the full round.
3. Then milestone 2 (full round). With one player per phone, the driver and rider each get their own full-screen view, so split screen is needed only for desktop local play. The rider-in-van prototype still comes first.
