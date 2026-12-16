import { TUNING } from '../../config/tuning';
import type { RawInput } from './devices';

type Btn = 'grab' | 'throw' | 'jump' | 'rotate' | 'tilt';

/**
 * On-screen controls for one player per phone.
 *  - Left side: a floating thumbstick that appears wherever the thumb lands.
 *  - Right side: big GRAB and THROW buttons, JUMP, and TURN / TIP (only shown
 *    while holding something, to keep the screen clear).
 * Multi-touch via pointer events; each finger is tracked by pointerId.
 * Produces the same RawInput as a keyboard or gamepad.
 */
export class TouchControls {
  readonly el: HTMLDivElement;
  private stickBase: HTMLDivElement;
  private stickKnob: HTMLDivElement;
  private stickId: number | null = null;
  private origin = { x: 0, y: 0 };
  private vec = { x: 0, y: 0 };
  private held = new Map<number, Btn>(); // pointerId -> button
  private buttons = new Map<Btn, HTMLDivElement>();
  private chargeRing: HTMLDivElement;
  /** True once the player has touched the screen; until then the overlay stays hidden on desktop. */
  active = false;
  onFirstTouch: () => void = () => {};

  constructor(color: string) {
    const el = document.createElement('div');
    el.id = 'touch';
    el.style.setProperty('--c', color);
    el.innerHTML = `
      <div class="stick-zone"></div>
      <div class="stick-base"><div class="stick-knob"></div></div>
      <div class="tbtn b-throw" data-b="throw"><div class="ring"></div><span>THROW</span></div>
      <div class="tbtn b-grab" data-b="grab"><span>GRAB</span></div>
      <div class="tbtn b-jump" data-b="jump"><span>JUMP</span></div>
      <div class="tbtn b-rotate small" data-b="rotate"><span>↻</span><small>turn</small></div>
      <div class="tbtn b-tilt small" data-b="tilt"><span>⤵</span><small>tip</small></div>`;
    document.body.appendChild(el);
    this.el = el;
    this.stickBase = el.querySelector('.stick-base')!;
    this.stickKnob = el.querySelector('.stick-knob')!;
    this.chargeRing = el.querySelector('.b-throw .ring')!;
    el.querySelectorAll<HTMLDivElement>('.tbtn').forEach((b) => this.buttons.set(b.dataset.b as Btn, b));

    el.addEventListener('pointerdown', (e) => this.down(e));
    el.addEventListener('pointermove', (e) => this.move(e));
    el.addEventListener('pointerup', (e) => this.up(e));
    el.addEventListener('pointercancel', (e) => this.up(e));
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    // Reveal the controls the first time the screen is touched.
    window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') this.activate(); }, { capture: true });
    this.applyScale();
  }

  activate() {
    if (this.active) return;
    this.active = true;
    document.body.classList.add('touch-on');
    this.onFirstTouch();
  }

  applyScale() {
    this.el.style.setProperty('--s', String(TUNING.touch.buttonScale));
  }

  private down(e: PointerEvent) {
    e.preventDefault();
    this.activate();
    const target = (e.target as HTMLElement).closest<HTMLDivElement>('.tbtn');
    if (target && !target.classList.contains('hidden')) {
      this.held.set(e.pointerId, target.dataset.b as Btn);
      target.classList.add('down');
      this.el.setPointerCapture(e.pointerId);
      navigator.vibrate?.(8);
      return;
    }
    // Anywhere else on the left 55% of the screen starts the stick.
    if (this.stickId === null && e.clientX < window.innerWidth * 0.55) {
      this.stickId = e.pointerId;
      this.origin = { x: e.clientX, y: e.clientY };
      this.vec = { x: 0, y: 0 };
      this.el.setPointerCapture(e.pointerId);
      this.el.classList.add('sticking');
      this.placeStick(e.clientX, e.clientY, 0, 0);
    }
  }

  private move(e: PointerEvent) {
    if (e.pointerId !== this.stickId) return;
    e.preventDefault();
    const r = TUNING.touch.stickRadius;
    let dx = e.clientX - this.origin.x, dy = e.clientY - this.origin.y;
    const d = Math.hypot(dx, dy);
    if (d > r) {
      // Drag the base along so the thumb never "runs off" the stick.
      const over = d - r;
      this.origin.x += (dx / d) * over;
      this.origin.y += (dy / d) * over;
      dx = (dx / d) * r;
      dy = (dy / d) * r;
    }
    const m = Math.min(1, d / r);
    const dz = TUNING.touch.deadZone;
    const k = m < dz ? 0 : (m - dz) / (1 - dz) / (m || 1);
    this.vec = { x: (dx / r) * k, y: (-dy / r) * k };
    this.placeStick(this.origin.x, this.origin.y, dx, dy);
  }

  private up(e: PointerEvent) {
    if (e.pointerId === this.stickId) {
      this.stickId = null;
      this.vec = { x: 0, y: 0 };
      this.el.classList.remove('sticking');
      this.stickBase.style.transform = '';
      this.stickKnob.style.transform = '';
    }
    const b = this.held.get(e.pointerId);
    if (b) {
      this.held.delete(e.pointerId);
      if (![...this.held.values()].includes(b)) this.buttons.get(b)?.classList.remove('down');
    }
  }

  private placeStick(x: number, y: number, dx: number, dy: number) {
    this.stickBase.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
    this.stickKnob.style.transform = `translate(${dx}px, ${dy}px)`;
  }

  /** Current input in camera space, or null before the first touch. */
  read(): RawInput | null {
    if (!this.active) return null;
    const pressed = (b: Btn) => [...this.held.values()].includes(b);
    return {
      x: this.vec.x, y: this.vec.y,
      jump: pressed('jump'), grab: pressed('grab'), throw: pressed('throw'),
      rotate: pressed('rotate'), tilt: pressed('tilt'),
    };
  }

  /** Context-sensitive labels: DROP while holding, SHOVE with empty hands; charge ring on THROW. */
  update(holding: boolean, charge: number, canGrab: boolean) {
    if (!this.active) return;
    const grab = this.buttons.get('grab')!;
    const label = holding ? 'DROP' : 'GRAB';
    if (grab.textContent !== label) grab.querySelector('span')!.textContent = label;
    grab.classList.toggle('ready', canGrab && !holding);
    const thr = this.buttons.get('throw')!.querySelector('span')!;
    const tl = holding ? 'THROW' : 'SHOVE';
    if (thr.textContent !== tl) thr.textContent = tl;
    this.chargeRing.style.setProperty('--p', `${Math.round(charge * 100)}%`);
    this.buttons.get('rotate')!.classList.toggle('hidden', !holding);
    this.buttons.get('tilt')!.classList.toggle('hidden', !holding);
  }
}
