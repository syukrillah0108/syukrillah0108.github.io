// Ekspresi kalimat tanya di Simulasi: alis naik, mata melebar, kepala miring, badan condong ke depan.
//
// Sama seperti idle.js, lapisan ini hanya untuk TAMPILAN: dipasang sebelum frame digambar lalu dilepas lagi, jadi
// label dan pose yang tersimpan tidak pernah berubah. Tangan ikut badan, sehingga letaknya terhadap badan tetap.
import * as THREE from 'three';
import { Idle } from './idle.js';

const LEAN = { pitch: 7, roll: 3, extra: 5 };   // punggung (derajat); extra = tambahan miring saat tangan di wajah
const HEAD = { pitch: -9, roll: 9 };            // kepala: tetap menatap ke depan; diredam bila tangan dekat wajah
const FACE = { inner: 2.1, outer: 2.5, wide: 1.2, frown: 1.6 }; // alis dalam, alis luar, mata, kernyit; > 1 agar terbaca dari jauh
const NEAR = [0.2, 0.4];                        // jarak tangan-kepala (m) saat gerak kepala mulai diredam
const LOW = [-0.3, -0.42];                      // tinggi tangan terhadap bahu (m): di bawah ini lengan dibiarkan tergantung

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _line = new THREE.Line3();
const smooth = (x, lo, hi) => { const k = Math.min(1, Math.max(0, (x - lo) / (hi - lo))); return k * k * (3 - 2 * k); };

export class Ask extends Idle {
  // state(): { level: 0..1, wh: sedang di kata tanya, speed } atau null bila tidak bertanya.
  constructor(state) {
    super(state);
    this.level = this._l = 0;
    this.wh = 0;
  }

  setRig(rig) {
    super.setRig(rig);
    this.level = this._l = 0;
    const pick = (re) => rig.morphs.filter((m) => re.test(m.id));
    this.face = { inner: pick(/browInnerUp/i), outer: pick(/browOuterUp/i), down: pick(/browDown/i), wide: pick(/eyeWide/i), squint: pick(/eyeSquint/i) };
  }

  _set(m, value) { for (const x of m.targets) x.mesh.morphTargetInfluences[x.index] = value; }

  apply(dt) {
    if (!this.rig) return false;
    const s = this.active(), to = s?.level || 0, step = 1 - Math.exp(-dt * 9 * Math.max(1, s?.speed || 1));
    // Dua kali penghalusan: mulai dan berhentinya sama-sama lembut.
    this._l += (to - this._l) * step;
    this.level += (this._l - this.level) * step;
    if (to) this.wh += ((s.wh ? 1 : 0) - this.wh) * step;
    if (!to && this.level < 0.002) { this.level = this._l = 0; return false; }
    const k = this.level, n = this.spine.length, m = this.neck.length;

    // Lengan yang tergantung tetap tegak saat badan condong, kecuali sedang disentuh tangan sebelah.
    const at = this.hands.map((h) => new THREE.Vector3().setFromMatrixPosition(h.bone.matrixWorld));
    const drop = this.shoulders.map(({ v }, i) => {
      if (at.length < 2) return 0;
      _line.start.setFromMatrixPosition(v.bone.matrixWorld); _line.end.copy(at[i]);
      const other = at[1 - i];
      return smooth(at[i].y - _line.start.y, ...LOW) * smooth(_line.closestPointToPoint(other, true, _b).distanceTo(other), 0.15, 0.3);
    });
    if (this.head) {
      _a.setFromMatrixPosition(this.head.bone.matrixWorld);
      const d = Math.min(9, ...this.hands.map((v) => _b.setFromMatrixPosition(v.bone.matrixWorld).distanceTo(_a)));
      this.calm += (smooth(d, ...NEAR) - this.calm) * Math.min(1, dt * 8);
    }
    // Tangan di wajah: kepala tidak dimiringkan sendiri, jadi badan yang lebih miring (tangan & kepala bergerak bersama).
    const pitch = LEAN.pitch * k, roll = (LEAN.roll + LEAN.extra * (1 - this.calm)) * k;
    for (const v of this.spine) this._turn(v, pitch / n, 0, roll / n);
    // Miring hanya dikoreksi di sisi yang didekati pinggul; di sisi lain koreksi justru menekan lengan ke badan.
    this.shoulders.forEach(({ v, sign }, i) => { if (drop[i]) this._turn(v, -pitch * drop[i], 0, sign * roll < 0 ? -roll * drop[i] : 0); });
    for (const v of this.neck) this._turn(v, (HEAD.pitch * k * this.calm) / m, 0, (HEAD.roll * k * this.calm) / m);

    // Alis dinaikkan. Kecuali kata tanya yang memang mengernyit (mis. "kenapa"): kernyitnya dipertegas.
    const f = this.face, w = this.wh * Math.min(1, Math.max(0, ...f.down.map((x) => x.value)) / 0.3);
    const mix = (m, up, frown) => this._set(m, m.value + (up * (1 - w) + frown * w - m.value) * k);
    for (const x of f.inner) mix(x, FACE.inner, 0);
    for (const x of f.outer) mix(x, FACE.outer, 0.5);
    for (const x of f.down) mix(x, 0, FACE.frown);
    for (const x of f.wide) mix(x, FACE.wide, 0);
    for (const x of f.squint) mix(x, x.value * 0.3, x.value);
    return true;
  }

  restore() {
    for (let i = this.saved.length - 1; i >= 0; i--) { const [o, q, p] = this.saved[i]; o.quaternion.copy(q); o.position.copy(p); }
    this.saved.length = 0;
    for (const list of Object.values(this.face)) for (const m of list) this._set(m, m.value);
    this.rig.modelRoot.updateMatrixWorld(true);
  }
}
