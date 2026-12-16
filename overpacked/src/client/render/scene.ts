import * as THREE from 'three';
import { TUNING } from '../../config/tuning';
import type { Sim, Xf } from '../../sim/sim';
import { yardFence } from '../../sim/sim';
import { vanParts, rampPart } from '../../sim/van';
import { partsGroup, partMesh, material } from './meshes';
import { CharacterView } from './characters';
import { Fx } from './fx';

const _p = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();

function applyXf(obj: THREE.Object3D, prev: Xf, cur: Xf, alpha: number) {
  obj.position.set(
    prev.px + (cur.px - prev.px) * alpha,
    prev.py + (cur.py - prev.py) * alpha,
    prev.pz + (cur.pz - prev.pz) * alpha,
  );
  _q1.set(prev.qx, prev.qy, prev.qz, prev.qw);
  _q2.set(cur.qx, cur.qy, cur.qz, cur.qw);
  obj.quaternion.slerpQuaternions(_q1, _q2, alpha);
}

/**
 * Everything visual. Reads simulation state (never writes it) and
 * interpolates between the last two physics ticks.
 */
export class GameView {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly fx: Fx;
  private sun: THREE.DirectionalLight;
  private items: { group: THREE.Group; pulse: number; highlight: THREE.Mesh[] }[] = [];
  readonly chars: CharacterView[] = [];
  private roofMats: THREE.MeshStandardMaterial[] = [];
  private camTarget = new THREE.Vector3(0, 0, 1);
  private camDist = 14;
  private sim: Sim | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.scene.background = new THREE.Color('#9fd8f5');
    this.scene.fog = new THREE.Fog('#9fd8f5', 35, 80);

    this.camera = new THREE.PerspectiveCamera(TUNING.camera.fov, 1, 0.1, 200);

    const hemi = new THREE.HemisphereLight('#dff4ff', '#7b9a5a', 1.3);
    this.scene.add(hemi);
    this.sun = new THREE.DirectionalLight('#fff4dd', 2.4);
    this.sun.castShadow = true;
    const sm = TUNING.render.shadowMapSize;
    this.sun.shadow.mapSize.set(sm, sm);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.02;
    this.sun.shadow.radius = 4;
    this.scene.add(this.sun, this.sun.target);
    this.setShadowArea(TUNING.render.shadowArea);

    this.fx = new Fx(this.scene);
    this.buildEnvironment();
    this.resize();
  }

  private setShadowArea(a: number) {
    const c = this.sun.shadow.camera;
    c.left = -a; c.right = a; c.top = a; c.bottom = -a; c.near = 1; c.far = 60;
    c.updateProjectionMatrix();
  }

  private buildEnvironment() {
    const s = this.scene;
    const grass = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), material('#86c65a'));
    grass.rotation.x = -Math.PI / 2;
    grass.receiveShadow = true;
    s.add(grass);

    const drive = new THREE.Mesh(new THREE.PlaneGeometry(13, 14), material('#d9d0c1'));
    drive.rotation.x = -Math.PI / 2;
    drive.position.set(0, 0.005, 3);
    drive.receiveShadow = true;
    s.add(drive);
    // Paving lines for scale
    for (let i = -6; i <= 6; i += 1.5) {
      const l = new THREE.Mesh(new THREE.PlaneGeometry(0.04, 14), material('#c7bca9'));
      l.rotation.x = -Math.PI / 2;
      l.position.set(i, 0.01, 3);
      s.add(l);
    }
    const road = new THREE.Mesh(new THREE.PlaneGeometry(160, 9), material('#555b66'));
    road.rotation.x = -Math.PI / 2;
    road.position.set(0, 0.006, -10.5);
    road.receiveShadow = true;
    s.add(road);
    for (let x = -70; x < 70; x += 4) {
      const dash = new THREE.Mesh(new THREE.PlaneGeometry(2, 0.18), material('#f4f1e6'));
      dash.rotation.x = -Math.PI / 2;
      dash.position.set(x, 0.012, -10.5);
      s.add(dash);
    }

    // Picket fence matching the physics fence.
    for (const [x, z, hx, hz] of yardFence()) {
      const rail = partMesh({ shape: 'box', size: [hx * 2, 0.12, hz * 2], pos: [x, 0.55, z], color: '#ffffff' });
      s.add(rail);
      const along = hx > hz ? 'x' : 'z';
      const n = Math.floor((along === 'x' ? hx : hz) * 2 / 0.45);
      for (let i = 0; i <= n; i++) {
        const o = -(along === 'x' ? hx : hz) + i * 0.45;
        s.add(partMesh({ shape: 'box', size: [0.12, 1.0, 0.12], pos: along === 'x' ? [x + o, 0.5, z] : [x, 0.5, z + o], color: '#fbfbf5' }));
      }
    }

    // House to the left, trees, hedges: simple props for a sense of place.
    const house = partsGroup([
      { shape: 'box', size: [7, 4.5, 6], pos: [0, 2.25, 0], color: '#f2d7b6' },
      { shape: 'cone', size: [7.2, 2.6, 7.2], pos: [0, 5.8, 0], rot: [0, Math.PI / 4, 0], color: '#c4553a' },
      { shape: 'box', size: [1.2, 2.2, 0.1], pos: [3.51, 1.1, 0.5], rot: [0, Math.PI / 2, 0], color: '#5b3a29' },
      { shape: 'box', size: [1.4, 1.1, 0.1], pos: [3.51, 3.1, -1.5], rot: [0, Math.PI / 2, 0], color: '#a8dcf0' },
      { shape: 'box', size: [1.4, 1.1, 0.1], pos: [3.51, 3.1, 1.8], rot: [0, Math.PI / 2, 0], color: '#a8dcf0' },
    ]);
    house.position.set(-14, 0, 3);
    s.add(house);
    const treeSpots: [number, number, number][] = [[12, -2, 1.1], [13, 6, 1.4], [-12, 12, 1.2], [11, 13, 1], [-16, -4, 1.3], [16, 2, 0.9]];
    for (const [x, z, k] of treeSpots) {
      const tree = partsGroup([
        { shape: 'cyl', size: [0.35, 1.6, 0.35], pos: [0, 0.8, 0], color: '#7a5434' },
        { shape: 'ball', size: [2.4, 2.4, 2.4], pos: [0, 2.6, 0], color: '#4fa64a' },
        { shape: 'ball', size: [1.6, 1.6, 1.6], pos: [0.6, 3.4, 0.3], color: '#5cb655' },
      ]);
      tree.position.set(x, 0, z);
      tree.scale.setScalar(k);
      s.add(tree);
    }
  }

  /** (Re)build meshes for a new simulation instance. */
  attach(sim: Sim) {
    this.sim = sim;
    for (const it of this.items) this.scene.remove(it.group);
    for (const c of this.chars) this.scene.remove(c.root);
    this.items = [];
    this.chars.length = 0;
    this.roofMats = [];
    const old = this.scene.getObjectByName('van');
    if (old) this.scene.remove(old);

    const van = new THREE.Group();
    van.name = 'van';
    const parts = vanParts();
    const roofY = TUNING.van.floorHeight + TUNING.van.cargoHeight;
    for (const p of [...parts, rampPart()]) {
      const m = partMesh(p);
      // The roof fades when someone is inside so the camera can see in.
      if ((p.pos?.[1] ?? 0) > roofY - 0.01 && p.size[1] < 0.2) {
        const mat = (m.material as THREE.MeshStandardMaterial).clone();
        mat.transparent = true;
        m.material = mat;
        m.castShadow = true;
        this.roofMats.push(mat);
      }
      van.add(m);
    }
    van.position.set(sim.vanXf.px, sim.vanXf.py, sim.vanXf.pz);
    this.scene.add(van);

    for (const it of sim.items) {
      const group = partsGroup(it.def.parts);
      const highlight: THREE.Mesh[] = [];
      group.traverse((o) => { if ((o as THREE.Mesh).isMesh) highlight.push(o as THREE.Mesh); });
      // Per-item material clones so the grab highlight can glow this item alone.
      for (const m of highlight) m.material = (m.material as THREE.MeshStandardMaterial).clone();
      this.scene.add(group);
      this.items.push({ group, pulse: 0, highlight });
    }
    for (const p of sim.players) {
      const c = new CharacterView(p.id);
      this.scene.add(c.root);
      this.chars.push(c);
    }
    this.snapCamera();
  }

  pulseItem(id: number, amount: number) {
    const it = this.items[id];
    if (it) it.pulse = Math.min(0.12, it.pulse + amount);
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, TUNING.render.pixelRatioMax));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private framing(): { target: THREE.Vector3; dist: number } {
    const sim = this.sim!;
    const a = sim.players[0].xf, b = sim.players[1].xf;
    const c = TUNING.camera;
    const target = new THREE.Vector3((a.px + b.px) / 2, 0, (a.pz + b.pz) / 2);
    const vanCentre = new THREE.Vector3(0, 0, TUNING.van.posZ - TUNING.van.cargoLength / 2);
    target.lerp(vanCentre, c.vanBias);
    const spread = Math.hypot(a.px - b.px, a.pz - b.pz);
    const vanSpread = Math.max(target.distanceTo(vanCentre) - 3, 0);
    return { target, dist: c.minDistance + Math.max(spread, vanSpread) * c.distancePerMetre };
  }

  snapCamera() {
    const f = this.framing();
    this.camTarget.copy(f.target);
    this.camDist = f.dist;
  }

  render(alpha: number, dt: number, charges: number[]) {
    const sim = this.sim;
    if (!sim) return;
    const c = TUNING.camera;
    if (this.camera.fov !== c.fov) { this.camera.fov = c.fov; this.camera.updateProjectionMatrix(); }

    // Items
    let anyInside = false;
    const candidates = new Set(sim.players.map((p) => p.candidate));
    sim.items.forEach((it, i) => {
      const v = this.items[i];
      applyXf(v.group, it.prev, it.xf, alpha);
      v.pulse = Math.max(0, v.pulse - dt * 0.6);
      v.group.scale.setScalar(1 + v.pulse);
      const glow = candidates.has(i) ? 0.25 + 0.12 * Math.sin(performance.now() / 120) : it.holders.length ? 0.08 : 0;
      for (const m of v.highlight) (m.material as THREE.MeshStandardMaterial).emissive.setScalar(glow);
    });

    // Players
    sim.players.forEach((p, i) => {
      const view = this.chars[i];
      applyXf(view.root, p.prev, p.xf, alpha);
      const lv = p.vel;
      view.update(dt, Math.hypot(lv.x - p.groundVel.x, lv.z - p.groundVel.z), lv.y, p.grounded, !!p.hold, charges[i] ?? 0);
      if (p.xf.pz < TUNING.van.posZ + 1.2 && p.xf.py > TUNING.van.floorHeight + 0.2 && Math.abs(p.xf.px) < 2) anyInside = true;
    });

    for (const m of this.roofMats) {
      m.opacity += ((anyInside ? 0 : 1) - m.opacity) * Math.min(1, dt * 8);
      m.depthWrite = m.opacity > 0.9;
      m.visible = m.opacity > 0.03;
    }

    // Camera: keep both players framed, smoothly.
    const f = this.framing();
    const k = 1 - Math.exp(-c.follow * dt);
    this.camTarget.lerp(f.target, k);
    this.camDist += (f.dist - this.camDist) * k;
    _p.set(0, Math.sin(c.pitch), Math.cos(c.pitch)).multiplyScalar(this.camDist).add(this.camTarget);
    this.fx.update(dt);
    if (this.fx.shake > 0) {
      const s = this.fx.shake * this.fx.shake;
      _p.x += (Math.random() - 0.5) * s;
      _p.y += (Math.random() - 0.5) * s;
    }
    this.camera.position.copy(_p);
    this.camera.lookAt(this.camTarget.x, 0.8, this.camTarget.z);

    this.sun.position.set(this.camTarget.x + 8, 18, this.camTarget.z + 6);
    this.sun.target.position.set(this.camTarget.x, 0, this.camTarget.z);

    this.renderer.render(this.scene, this.camera);
  }

  /** Project a world point to CSS pixels (for HUD prompts). */
  toScreen(x: number, y: number, z: number): { x: number; y: number; visible: boolean } {
    _p.set(x, y, z).project(this.camera);
    return {
      x: (_p.x * 0.5 + 0.5) * window.innerWidth,
      y: (-_p.y * 0.5 + 0.5) * window.innerHeight,
      visible: _p.z < 1,
    };
  }
}
