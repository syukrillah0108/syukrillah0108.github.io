// Hidup saat diam: berkedip, bernapas halus, dan badan bergoyang sedikit.
//
// Lapisan ini hanya untuk TAMPILAN: dipasang tepat sebelum frame digambar lalu langsung dilepas lagi, jadi pose yang
// disunting, disimpan, diekspor, atau dipakai Simulasi tidak pernah ikut berubah.
// Lengan ikut badan (diputar dari tulang punggung), sehingga letak tangan terhadap badan tetap sama.
import * as THREE from 'three';
import { cleanName } from './rig.js';

const DEG = Math.PI / 180;
// Besar gerakan (derajat).
const SWAY = { roll: 1.3, pitch: 0.6, yaw: 1.2 };   // seluruh punggung
const HEAD = { roll: 0.6, pitch: 0.7, yaw: 1.0 };   // kepala, di luar goyangan badan
const BREATH = { chest: 0.8, shoulder: 1.3, period: 3.9 };
const NEAR = [0.2, 0.4];                            // jarak tangan-kepala (m) saat gerak kepala mulai diredam
const BLINK = { close: 0.07, hold: 0.04, open: 0.13 };

const _q = new THREE.Quaternion(), _r = new THREE.Quaternion(), _a = new THREE.Vector3(), _b = new THREE.Vector3();
const smooth = (x, lo = 0, hi = 1) => { const k = Math.min(1, Math.max(0, (x - lo) / (hi - lo))); return k * k * (3 - 2 * k); };
// Gerakan lambat yang tidak terasa berulang (-1..1).
const drift = (t, seed) => 0.55 * Math.sin(0.71 * t + seed) + 0.3 * Math.sin(1.13 * t + seed * 2.3) + 0.15 * Math.sin(1.97 * t + seed * 4.1);

export class Idle {
  // active(): apakah lapisan ini sedang diinginkan. Muncul & hilangnya selalu bertahap.
  constructor(active) {
    this.active = active;
    this.weight = 0;
    this.calm = 1; // redaman gerak kepala saat tangan dekat wajah
    this.t = 0;
    this._blinkAt = 1.5;
    this.saved = [];
  }

  setRig(rig) {
    this.rig = rig;
    const name = (v) => cleanName(v.id), byBone = new Map(rig.vars.map((v) => [v.bone, v]));
    const head = rig.vars.filter((v) => /\bhead\b|kepala/.test(name(v)) && v.group === 'kepala' && !/eye|jaw|lip|nose|nostril|cheek|brow|mouth|tongue/.test(name(v))).sort((a, b) => b.depth - a.depth)[0];
    this.head = head || null;
    this.spine = []; this.neck = [];
    for (let b = head?.bone; b; b = b.parent) {
      const v = byBone.get(b);
      if (!v) continue;
      if (/\bneck\b|\bhead\b|leher|kepala/.test(name(v))) this.neck.unshift(v);
      else if (/spine|chest|torso|punggung|dada/.test(name(v))) this.spine.unshift(v);
    }
    const first = (side, re) => rig.vars.filter((v) => v.group === `tangan-${side}` && re.test(name(v))).sort((a, b) => a.depth - b.depth)[0];
    this.shoulders = ['kiri', 'kanan'].map((side) => ({ v: first(side, /clavicle|collar|shoulder|selangka|bahu/), sign: side === 'kiri' ? 1 : -1 })).filter((s) => s.v);
    this.hands = ['kiri', 'kanan'].map((side) => first(side, /hand|wrist|pergelangan/)).filter(Boolean);
    this.blinks = rig.morphs.filter((m) => /eyeblink/i.test(m.id));
    this.lids = this.blinks.length ? [] : rig.vars.filter((v) => /eyelid|kelopak/.test(name(v)) && !/lower|bawah/.test(name(v)));
    // Sumbu model (x kiri, y atas, z depan) dalam ruang induk tiap tulang, menurut rest pose.
    this.axes = new Map([...this.spine, ...this.neck, ...this.shoulders.map((s) => s.v), ...this.lids].map((v) => {
      const inv = v.restWQ.clone().multiply(v.restQ.clone().invert()).invert(); // induk saat rest
      return [v, [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)].map((a) => a.applyQuaternion(inv))];
    }));
  }

  _keep(o) { this.saved.push([o, o.quaternion.clone(), o.position.clone()]); }

  // Putar tulang v sebesar (pitch, yaw, roll) derajat terhadap sumbu model.
  _turn(v, pitch, yaw, roll) {
    const [x, y, z] = this.axes.get(v);
    _q.setFromAxisAngle(x, pitch * DEG).multiply(_r.setFromAxisAngle(y, yaw * DEG)).multiply(_r.setFromAxisAngle(z, roll * DEG));
    this._keep(v.bone);
    v.bone.quaternion.premultiply(_q);
  }

  // Seberapa tertutup mata (0..1); kedipan berikutnya diacak, sesekali dobel.
  _blink() {
    const k = this.t - this._blinkAt, { close, hold, open } = BLINK;
    if (k < 0) return 0;
    if (k < close) return smooth(k / close);
    if (k < close + hold) return 1;
    if (k < close + hold + open) return 1 - smooth((k - close - hold) / open);
    this._blinkAt = this.t + (Math.random() < 0.12 ? 0.12 : 2.2 + Math.random() * 3.6);
    return 0;
  }

  // Pasang gerakan untuk frame ini. true = ada yang diubah, panggil restore() setelah menggambar.
  apply(dt) {
    if (!this.rig) return false;
    const on = this.active();
    this.weight = Math.min(1, Math.max(0, this.weight + (on ? dt / 0.8 : -dt / 0.3)));
    if (!this.weight) return false;
    this.t += dt;
    const { t } = this, w = smooth(this.weight), n = this.spine.length;

    if (this.head) { // tangan di dekat wajah: kepala diam terhadap badan
      _a.setFromMatrixPosition(this.head.bone.matrixWorld);
      const d = Math.min(9, ...this.hands.map((v) => _b.setFromMatrixPosition(v.bone.matrixWorld).distanceTo(_a)));
      this.calm += (smooth(d, ...NEAR) - this.calm) * Math.min(1, dt * 8);
    }

    // Napas: tarik 40%, hembus 60% dari satu putaran.
    const p = (t / BREATH.period) % 1, breath = (p < 0.4 ? smooth(p / 0.4) : 1 - smooth((p - 0.4) / 0.6)) * w;
    const roll = SWAY.roll * drift(t, 1.3) * w, pitch = SWAY.pitch * drift(t, 4.2) * w, yaw = SWAY.yaw * drift(t * 0.8, 2.6) * w;
    this.spine.forEach((v, i) => this._turn(v, pitch / n - (i === n - 1 ? BREATH.chest * breath : 0), yaw / n, roll / n));
    // Kepala menahan sebagian goyangan badan agar pandangan tetap ke depan, ditambah gerak kecilnya sendiri.
    const c = this.calm, m = this.neck.length;
    for (const v of this.neck) {
      this._turn(v, (c * (BREATH.chest * breath - 0.6 * pitch + HEAD.pitch * drift(t, 7.7) * w)) / m,
        (c * (HEAD.yaw * drift(t * 0.7, 5.1) * w - 0.6 * yaw)) / m, (c * (HEAD.roll * drift(t * 0.9, 9.4) * w - 0.6 * roll)) / m);
    }
    // Bahu naik saat menarik napas; arah lengan dipertahankan, hanya terangkat beberapa milimeter.
    for (const { v, sign } of this.shoulders) {
      const before = v.bone.quaternion.clone();
      this._turn(v, 0, 0, sign * BREATH.shoulder * breath);
      _r.copy(v.bone.quaternion).invert().multiply(before);
      for (const child of v.bone.children) if (child.isBone) { this._keep(child); child.quaternion.premultiply(_r); }
    }

    const blink = this._blink() * w;
    this.shut = blink;
    if (blink) {
      for (const b of this.blinks) for (const x of b.targets) x.mesh.morphTargetInfluences[x.index] = Math.max(b.value, blink);
      for (const v of this.lids) { // kelopak berupa tulang: putar menutup & turun sedikit
        this._turn(v, 98 * blink, 0, 0);
        const [, y, z] = this.axes.get(v);
        v.bone.position.addScaledVector(y, -0.4 * blink * v.posUnit).addScaledVector(z, 0.1 * blink * v.posUnit);
      }
    }
    return true;
  }

  // Kembalikan pose asli persis seperti sebelum apply().
  restore() {
    for (let i = this.saved.length - 1; i >= 0; i--) { const [o, q, p] = this.saved[i]; o.quaternion.copy(q); o.position.copy(p); }
    this.saved.length = 0;
    for (const b of this.blinks) for (const x of b.targets) x.mesh.morphTargetInfluences[x.index] = b.value;
    this.rig.modelRoot.updateMatrixWorld(true);
  }
}
