// Viewer three.js: renderer, kamera, pencahayaan realistis, lantai, dan pemuatan model GLB.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export const MODEL_HEIGHT = 1.7; // semua model dinormalisasi ke tinggi ini (satuan meter)

export const LIGHT_PRESETS = {
  studio: {
    exposure: 1.0, envIntensity: 0.55,
    hemi: { intensity: 0.35, sky: '#dfe9ff', ground: '#3b3631' },
    key: { intensity: 2.6, color: '#fff3e3', azimuth: 35, elevation: 38 },
    fill: { intensity: 0.9, color: '#d3e2ff', azimuth: -55, elevation: 12 },
    rim: { intensity: 1.8, color: '#ffffff', azimuth: 155, elevation: 40 },
    cam: { intensity: 0.35, color: '#ffffff' },
  },
  lembut: {
    exposure: 1.1, envIntensity: 0.9,
    hemi: { intensity: 0.8, sky: '#ffffff', ground: '#5a544d' },
    key: { intensity: 1.4, color: '#ffffff', azimuth: 20, elevation: 45 },
    fill: { intensity: 1.0, color: '#ffffff', azimuth: -40, elevation: 20 },
    rim: { intensity: 0.6, color: '#ffffff', azimuth: 170, elevation: 30 },
    cam: { intensity: 0.5, color: '#ffffff' },
  },
  kontras: {
    exposure: 1.0, envIntensity: 0.2,
    hemi: { intensity: 0.12, sky: '#9fb4ff', ground: '#1a1714' },
    key: { intensity: 3.6, color: '#ffe7c7', azimuth: 55, elevation: 30 },
    fill: { intensity: 0.25, color: '#7f9cff', azimuth: -70, elevation: 5 },
    rim: { intensity: 3.0, color: '#bcd4ff', azimuth: -150, elevation: 35 },
    cam: { intensity: 0.15, color: '#ffffff' },
  },
  siang: {
    exposure: 1.05, envIntensity: 0.7,
    hemi: { intensity: 0.9, sky: '#bcdcff', ground: '#6b5a44' },
    key: { intensity: 3.2, color: '#fff6dc', azimuth: 40, elevation: 60 },
    fill: { intensity: 0.4, color: '#bcdcff', azimuth: -60, elevation: 20 },
    rim: { intensity: 0.8, color: '#fff2d8', azimuth: 170, elevation: 45 },
    cam: { intensity: 0.2, color: '#ffffff' },
  },
};

export function defaultSettings() {
  return {
    lighting: { preset: 'studio', shadows: true, shadowSoftness: 4, ...structuredClone(LIGHT_PRESETS.studio) },
    scene: { background: '#151a21', floor: true, floorColor: '#262c35', grid: false, modelYaw: 0, fov: 30 },
  };
}

// Gabungkan pengaturan tersimpan dengan default (agar kunci baru selalu ada).
export function mergeSettings(saved) {
  const d = defaultSettings();
  const deep = (a, b) => {
    for (const k of Object.keys(b || {})) {
      if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k] && typeof a[k] === 'object') deep(a[k], b[k]);
      else if (b[k] !== undefined) a[k] = b[k];
    }
    return a;
  };
  return deep(d, saved || {});
}

const sph = (azDeg, elDeg, r) => {
  const az = THREE.MathUtils.degToRad(azDeg), el = THREE.MathUtils.degToRad(elDeg);
  return new THREE.Vector3(Math.sin(az) * Math.cos(el) * r, Math.sin(el) * r, Math.cos(az) * Math.cos(el) * r);
};

export class Viewer {
  constructor(container, { orbit = true } = {}) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.autoClear = false;
    container.append(this.renderer.domElement);
    this.renderer.domElement.tabIndex = 0;

    this.scene = new THREE.Scene();
    this.overlay = new THREE.Scene(); // dirender di atas (titik sendi, garis tulang)
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.01, 100);
    this.camera.position.set(0, 1.3, 4.2);
    this.scene.add(this.camera);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.envMap;

    this.target = new THREE.Vector3(0, 1.1, 0);
    if (orbit) {
      this.controls = new OrbitControls(this.camera, this.renderer.domElement);
      this.controls.enableDamping = true;
      this.controls.dampingFactor = 0.12;
      this.controls.target.copy(this.target);
      this.controls.minDistance = 0.15;
      this.controls.maxDistance = 15;
      this.controls.zoomToCursor = true;
    }

    this._buildLights();
    this._buildFloor();

    this.modelRoot = new THREE.Group(); // rotasi yaw pengguna
    this.modelRoot.name = '__modelRoot';
    this.scene.add(this.modelRoot);

    this.frameCallbacks = new Set();
    this.timer = new THREE.Timer();
    this._ro = new ResizeObserver(() => this.resize());
    this._ro.observe(container);
    this.resize();
    this.renderer.setAnimationLoop(() => this._tick());
  }

  _buildLights() {
    this.hemi = new THREE.HemisphereLight('#ffffff', '#444444', 0.4);
    this.key = new THREE.DirectionalLight('#ffffff', 2);
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.02;
    const c = this.key.shadow.camera;
    c.left = -1.4; c.right = 1.4; c.top = 2.2; c.bottom = -0.4; c.near = 0.5; c.far = 12;
    this.fill = new THREE.DirectionalLight('#ffffff', 1);
    this.rim = new THREE.DirectionalLight('#ffffff', 1);
    this.camLight = new THREE.DirectionalLight('#ffffff', 0.3); // mengikuti kamera — membantu melihat jari
    this.camLight.position.set(0, 0, 1);
    this.camera.add(this.camLight);
    this.camLight.target.position.set(0, 0, -1);
    this.camera.add(this.camLight.target);
    for (const l of [this.key, this.fill, this.rim]) {
      l.target.position.set(0, 1.1, 0);
      this.scene.add(l, l.target);
    }
    this.scene.add(this.hemi);
  }

  _buildFloor() {
    this.floor = new THREE.Mesh(
      new THREE.CircleGeometry(6, 64).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: '#262c35', roughness: 0.9, metalness: 0 }),
    );
    this.floor.receiveShadow = true;
    this.grid = new THREE.GridHelper(6, 30, 0x4a5563, 0x2c333d);
    this.grid.position.y = 0.001;
    this.scene.add(this.floor, this.grid);
  }

  applySettings(s) {
    const L = s.lighting, S = s.scene;
    this.renderer.toneMappingExposure = L.exposure;
    this.scene.environmentIntensity = L.envIntensity;
    this.hemi.intensity = L.hemi.intensity;
    this.hemi.color.set(L.hemi.sky);
    this.hemi.groundColor.set(L.hemi.ground);
    for (const [light, cfg, r] of [[this.key, L.key, 5], [this.fill, L.fill, 5], [this.rim, L.rim, 5]]) {
      light.intensity = cfg.intensity;
      light.color.set(cfg.color);
      light.position.copy(sph(cfg.azimuth, cfg.elevation, r)).add(new THREE.Vector3(0, 1.1, 0));
    }
    this.camLight.intensity = L.cam.intensity;
    this.camLight.color.set(L.cam.color);
    this.key.castShadow = !!L.shadows;
    this.key.shadow.radius = L.shadowSoftness;
    this.scene.background = new THREE.Color(S.background);
    this.floor.visible = !!S.floor;
    this.floor.material.color.set(S.floorColor);
    this.grid.visible = !!S.grid;
    this.modelRoot.rotation.y = THREE.MathUtils.degToRad(S.modelYaw || 0);
    if (this.camera.fov !== S.fov) { this.camera.fov = S.fov; this.camera.updateProjectionMatrix(); }
  }

  async load(url, onProgress) {
    const gltf = await new GLTFLoader().loadAsync(url, (e) => onProgress?.(e.total ? e.loaded / e.total : 0));
    this.modelRoot.clear();
    const model = gltf.scene;
    model.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
        if (o.isSkinnedMesh) o.frustumCulled = false; // bounding box tidak ikut bergerak saat pose berubah
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) if (m && m.map) m.map.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
      }
    });

    this.orient = placeModel(model, this.modelRoot);
    this.model = model;
    this.setView('front');
    return gltf;
  }

  // Preset kamera. "point" opsional untuk fokus pada titik dunia tertentu (mis. tangan).
  setView(name, point) {
    const views = {
      front: [new THREE.Vector3(0, 1.15, 0), new THREE.Vector3(0, 0.05, 1), 4.0],
      upper: [new THREE.Vector3(0, 1.3, 0), new THREE.Vector3(0, 0.05, 1), 2.3],
      left: [new THREE.Vector3(0, 1.2, 0), new THREE.Vector3(1, 0.05, 0), 3.2],
      right: [new THREE.Vector3(0, 1.2, 0), new THREE.Vector3(-1, 0.05, 0), 3.2],
      back: [new THREE.Vector3(0, 1.2, 0), new THREE.Vector3(0, 0.05, -1), 3.6],
      top: [new THREE.Vector3(0, 1.2, 0), new THREE.Vector3(0, 1.5, 0.6), 3.2],
    };
    let [t, dir, dist] = views[name] || views.front;
    if (point) {
      t = point.clone();
      dir = new THREE.Vector3(0.25, 0.25, 1);
      dist = name === 'face' ? 0.75 : 0.55;
    }
    this.flyTo(t, dir.normalize().multiplyScalar(dist).add(t));
  }

  flyTo(target, position, ms = 450) {
    const t0 = performance.now();
    const fromT = (this.controls ? this.controls.target : this.target).clone();
    const fromP = this.camera.position.clone();
    this._fly = (now) => {
      const k = Math.min(1, (now - t0) / ms);
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      this.camera.position.lerpVectors(fromP, position, e);
      const tt = new THREE.Vector3().lerpVectors(fromT, target, e);
      if (this.controls) this.controls.target.copy(tt); else this.camera.lookAt(tt);
      if (k >= 1) this._fly = null;
    };
  }

  resize() {
    const w = this.container.clientWidth, hgt = this.container.clientHeight;
    if (!w || !hgt) return;
    this.renderer.setSize(w, hgt, false);
    this.camera.aspect = w / hgt;
    this.camera.updateProjectionMatrix();
  }

  _tick() {
    this.timer.update();
    const dt = Math.min(this.timer.getDelta(), 0.1);
    const now = performance.now();
    if (this._fly) this._fly(now);
    for (const cb of this.frameCallbacks) cb(dt, now);
    if (this.controls) this.controls.update();
    // Gerakan khusus tampilan (tanya.js, idle.js), dilepas lagi setelah digambar.
    const asked = this.ask?.apply(dt), moved = this.idle?.apply(dt);
    this.kain?.apply(dt); // kain & rambut mengikuti pose akhir (kain.js)
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    if (moved) this.idle.restore();
    if (asked) this.ask.restore();
    if (this.overlay.children.length) {
      this.renderer.clearDepth();
      this.renderer.render(this.overlay, this.camera);
    }
  }

  dispose() {
    this.renderer.setAnimationLoop(null);
    this._ro.disconnect();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}

// Muat model tanpa menampilkannya (mis. hanya untuk membaca rangkanya).
export async function loadModel(url) {
  const { scene: model } = await new GLTFLoader().loadAsync(url), root = new THREE.Group();
  placeModel(model, root);
  return { model, root };
}

// Pasang model ke root: menghadap kamera (+Z), diskalakan ke MODEL_HEIGHT, dan menapak di lantai.
export function placeModel(model, root) {
  const turned = root.rotation.y; // diukur tanpa putaran pengguna ("Putar model"), lalu dikembalikan
  root.rotation.y = 0;
  const orient = new THREE.Group();
  orient.name = '__orient';
  orient.add(model);
  root.add(orient);
  root.updateMatrixWorld(true);

  const yaw = detectFacingYaw(model);
  orient.rotation.y = -yaw;
  orient.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model, true);
  const size = box.getSize(new THREE.Vector3());
  const scale = MODEL_HEIGHT / (size.y || 1);
  orient.scale.setScalar(scale);
  orient.updateMatrixWorld(true);
  box.setFromObject(model, true);
  const center = box.getCenter(new THREE.Vector3());
  orient.position.set(-center.x, -box.min.y, -center.z);
  root.rotation.y = turned;
  root.updateMatrixWorld(true);
  return orient;
}

// Perkirakan arah hadap model dari pasangan tulang kiri/kanan: forward = (Kiri − Kanan) × Atas.
function detectFacingYaw(model) {
  const bones = [];
  model.traverse((o) => { if (o.isBone) bones.push(o); });
  const norm = (n) => n.toLowerCase().replace(/[_\-.\s]+/g, ' ');
  const keys = ['shoulder', 'upperarm', 'upper arm', 'arm', 'clavicle', 'hand', 'wrist', 'thigh', 'upleg', 'eye'];
  for (const key of keys) {
    const L = bones.find((b) => /\bleft\b|left/.test(norm(b.name)) && norm(b.name).includes(key) && !/unused|twist|end/.test(norm(b.name)));
    if (!L) continue;
    const target = norm(L.name).replace('left', 'right');
    const R = bones.find((b) => norm(b.name) === target) ||
      bones.find((b) => /right/.test(norm(b.name)) && norm(b.name).includes(key) && !/unused|twist|end/.test(norm(b.name)));
    if (!R) continue;
    const pl = L.getWorldPosition(new THREE.Vector3());
    const pr = R.getWorldPosition(new THREE.Vector3());
    const side = pl.sub(pr);
    side.y = 0;
    if (side.lengthSq() < 1e-10) continue;
    const fwd = new THREE.Vector3().crossVectors(side, new THREE.Vector3(0, 1, 0)).normalize();
    return Math.atan2(fwd.x, fwd.z);
  }
  return 0;
}
