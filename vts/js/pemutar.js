// Model 3D dan antrean gerakannya. Kata yang belum punya gerakan ditampilkan sebagai tulisan di depan model.
import * as THREE from 'three';
import { Viewer, mergeSettings } from './gerak/viewer.js';
import { Rig } from './gerak/rig.js';
import { Simulator } from './gerak/sim.js';
import { Idle } from './gerak/idle.js';
import { Ask } from './gerak/tanya.js';
import { PoseConverter } from './gerak/convert.js';
import { describe, isRangka, skeletonRig } from './gerak/rangka.js';

const HP = matchMedia('(pointer: coarse)').matches;
const BINGKAI = { tengah: 1.33, tinggi: 1.24, lebar: 1.02 }; // ruang isyarat yang harus selalu terlihat (m)
const SANTAI = 1.2;    // jeda tanpa ucapan sebelum tangan turun (detik)
const TERTINGGAL = 12; // sisa antrean yang dianggap terlalu jauh dari ucapan (detik) ...
const KEJAR = 5;       // ... lalu dipotong menjadi sekian

const JEDA = { kind: 'word', diam: true, wait: 0.02 }; // memberi waktu mencari jalur sebelum gerakan pertama

export class Pemutar {
  // saatKata(token | null): kata yang sedang diperagakan
  constructor(wadah, papan, saatKata) {
    Object.assign(this, { wadah, papan, saatKata });
    this.viewer = new Viewer(wadah, { orbit: false });
    const { renderer, key } = this.viewer;
    renderer.setPixelRatio(Math.min(devicePixelRatio, HP ? 1.5 : 2));
    if (HP) key.shadow.mapSize.set(1024, 1024);
    const s = mergeSettings();
    Object.assign(s.scene, { background: getComputedStyle(wadah).backgroundColor, floor: false });
    this.viewer.applySettings(s);
    this.viewer.setView = () => this._bingkai();
    new ResizeObserver(() => { this.viewer.resize(); this._bingkai(); }).observe(wadah);
  }

  async muat(url) {
    const { viewer } = this;
    await viewer.load(url);
    this.rangka = describe(viewer.model, viewer.modelRoot);
    this.rig = new Rig(viewer.model, viewer.modelRoot);
    this.sim = new Simulator(this.rig, {
      onToken: (i) => this._tampil(this.sim.tokens[i]),
      onFrame() {},
      onEnd: () => { this._tampil(null); this.diam = this.turun ? null : 0; this.turun = false; },
    });
    viewer.idle = new Idle(() => true); viewer.idle.setRig(this.rig);
    viewer.ask = new Ask(() => this.sim.ask); viewer.ask.setRig(this.rig);
    viewer.frameCallbacks.add((dt) => {
      this.sim.update(dt);
      if (!this.sim.playing && this.diam !== null && (this.diam += dt) > SANTAI) { this.diam = null; this._santai(); }
    });
    this.diam = null;
  }

  // Ganti berkas label. Bila dibuat untuk rangka lain, posenya diterjemahkan ke model ini saat dipakai.
  pakai(data) {
    this.sim.stop();
    this.penerjemah = new Map();
    this.jadi = new WeakMap();
    this.berkas = data;
    this.rig.reset(); // penerjemah harus dibuat dari pose istirahat
    for (const r of Object.values(data.rangka || {})) {
      if (isRangka(r) && r.id !== this.rangka.id) this.penerjemah.set(r.id, new PoseConverter(skeletonRig(r), new Rig(this.viewer.model, this.viewer.modelRoot)));
    }
    this.dasar = data.basePose ? this._terjemah(data.basePose.pose, data.basePose.rangka) : null;
    this.pulang = { frames: [{ pose: this.dasar }] };
    this.rig.setPose(this.dasar);
    this._tampil(null);
    this.sim.ask = null;
    this.turun = false;
    this.diam = null;
    this._panaskan(data.entries.filter((e) => e.frames.length > 2).slice(0, 3));
  }

  // Hitung beberapa jalur saat halaman masih memuat, supaya kata pertama nanti tidak tersendat.
  _panaskan(entri) {
    const { sim } = this;
    sim.tokens = []; sim.steps = []; sim.idx = -1; sim._job = null;
    sim.tambah(entri.map((e) => ({ kind: 'word', entry: this._entri(e) })), { hold: 0, transition: 0.4, natural: true });
    for (let n = 0; n < entri.length * 4; n++) sim._work(60);
    sim._job = null;
  }

  _terjemah(pose, rangka) {
    const p = this.penerjemah.get(rangka);
    if (!p) return pose;
    const kini = this.rig.snapshot(), hasil = p.convert(pose);
    this.rig.blend(kini, kini, 1);
    return hasil;
  }

  _entri(e) {
    if (!this.penerjemah.has(e.meta?.rangka)) return e;
    if (!this.jadi.has(e)) this.jadi.set(e, { ...e, frames: e.frames.map((f) => ({ duration: f.duration, hold: f.hold, pose: this._terjemah(f.pose, e.meta.rangka) })) });
    return this.jadi.get(e);
  }

  // Tambahkan token ke antrean. Makin tertinggal dari ucapan, makin cepat.
  tambah(token) {
    if (!this.sim || !token.length) return;
    const isi = gabung(token).map((t) => (t.entry ? { ...t, entry: this._entri(t.entry) } : t));
    const { sim } = this, jalan = sim.playing && !this.turun, sisa = jalan ? sim.sisa() : 0;
    const opsi = { hold: 0.08, transition: 0.4, natural: true, speed: sisa > 6 ? 1.5 : sisa > 2.5 ? 1.25 : 1 };
    this.turun = false;
    this.diam = null;
    if (!jalan) sim.play([JEDA, ...isi], opsi);
    else {
      sim.tambah(isi, opsi);
      if (sim.sisa() > TERTINGGAL) sim.lompat(KEJAR);
    }
  }

  _santai() {
    this.turun = true;
    this.sim.play([JEDA, { kind: 'word', diam: true, entry: this.pulang }], { hold: 0, transition: 0.7, natural: true, speed: 1 });
  }

  _tampil(token) {
    const t = token?.diam ? null : token, tulis = t && !t.entry ? t.text : '';
    if (tulis) this.papan.textContent = tulis;
    this.papan.classList.toggle('ada', !!tulis);
    this.saatKata(t);
  }

  // Kamera lurus dari depan; jaraknya disesuaikan agar tangan tidak terpotong di layar sempit.
  _bingkai() {
    const { camera } = this.viewer, tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const jarak = Math.max(BINGKAI.tinggi, BINGKAI.lebar / camera.aspect) / 2 / tan;
    camera.position.set(0, BINGKAI.tengah + 0.06, jarak + 0.15);
    camera.lookAt(0, BINGKAI.tengah, 0);
  }
}

// Kata berurutan yang sama-sama belum punya gerakan tampil bersama, paling banyak tiga.
function gabung(token) {
  const hasil = [];
  for (const t of token) {
    const a = hasil.at(-1);
    if (!t.entry && a && !a.entry && a.jumlah < 3) {
      hasil[hasil.length - 1] = { ...a, text: `${a.text} ${t.text}`, banyak: t.kata + t.banyak - a.kata, jumlah: a.jumlah + 1, wait: a.wait + 0.35 };
    } else hasil.push(t.entry ? t : { ...t, jumlah: 1, wait: 0.9 });
  }
  return hasil;
}
