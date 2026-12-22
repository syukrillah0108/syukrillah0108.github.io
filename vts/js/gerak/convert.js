// Penerjemah pose antarrangka: label yang dibuat pada rangka A dipakai pada model B (file 3D asal A tidak diperlukan).
//
// Pose disimpan sebagai rotasi lokal per tulang, sedangkan nama tulang, arah sumbu, dan pose istirahat tiap
// GLB berbeda — angka yang sama menghasilkan gerakan yang salah di model lain. Karena itu:
//  1. Rotasi tiap ruas dibaca dalam ruang dunia lalu dipasang ke ruas yang setara (struktur dikenali Retargeter),
//     dengan koreksi beda pose istirahat (mis. lengan T-pose vs A-pose).
//  2. Ekspresi diterjemahkan lewat nama blendshape ARKit: morph <-> tulang wajah.
//  3. Posisi tangan dikoreksi untuk beda proporsi: sentuhan ke wajah dan antartangan dipertahankan.
//  4. Bila tangan/lengan menembus badan model baru, digeser secukupnya (memakai pengukur PathGuard).
import * as THREE from 'three';
import { cleanName } from './rig.js';
import { Retargeter } from './retarget.js';
import { PathGuard } from './guard.js';

const SIDES = ['right', 'left'];
const TOL = 0.006;   // kedalaman yang dianggap masih bersentuhan (m)
const BUDGET = 160;  // batas waktu perapian per pose (ms)
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const Q = () => new THREE.Quaternion();
const DEG = THREE.MathUtils.DEG2RAD;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// Nama tulang yang disamakan: "leg right ankle" & "foot_right" -> "foot right".
const ALIAS = { ankle: 'foot', calf: 'knee', shin: 'knee', upleg: 'thigh', toe: 'toes' };
const canon = (id) => cleanName(id).split(' ').filter((w) => !['arm', 'leg', 'head'].includes(w)).map((w) => ALIAS[w] || w).sort().join(' ') || cleanName(id);

const hasLeg = (v) => v.group === 'kaki' || v.childVars.some(hasLeg);

function analyse(rig) {
  const map = new Retargeter(rig);
  return { rig, map, pelvis: map.spine.filter(hasLeg), spine: map.spine.filter((v) => !hasLeg(v)), neck: map.neck };
}

export class PoseConverter {
  // src: Rig rangka label (skeletonRig()); dst: Rig model tujuan (dibuat saat pose istirahat).
  constructor(src, dst) {
    this.src = analyse(src);
    this.dst = analyse(dst);
    this.ok = SIDES.every((s) => this.src.map.arms[s]?.wristRest && this.dst.map.arms[s]?.wristRest);
    this.fix = new Map(); // tulang tujuan -> koreksi beda pose istirahat
    if (this.ok) for (const s of SIDES) this._alignArm(this.src.map.arms[s], this.dst.map.arms[s]);

    // Tulang lain dengan nama setara (kaki, dsb.) dipasangkan langsung.
    const a = this.src.map, b = this.dst.map;
    const used = new Set([...b.spine, ...b.neck, ...SIDES.flatMap((s) => this._armVars(b.arms[s]))]);
    const byName = new Map(src.vars.map((v) => [canon(v.id), v]));
    const skipSrc = new Set([...a.spine, ...a.neck, ...SIDES.flatMap((s) => this._armVars(a.arms[s]))]);
    this.pairs = [];
    for (const v of dst.vars) {
      const w = byName.get(canon(v.id));
      if (!w || used.has(v) || skipSrc.has(w) || v.group === 'kepala') continue;
      this.pairs.push([w, v]);
    }
    this.pairs.sort((x, y) => x[1].depth - y[1].depth);
  }

  _armVars(arm) { return arm ? [arm.clav, arm.upper, arm.fore, arm.wrist, ...arm.fingers.flat()].filter(Boolean) : []; }

  // Koreksi A: pose istirahat tujuan -> asal, sehingga arah ruas tujuan berimpit dengan arah ruas asal.
  _alignArm(a, b) {
    const step = (x, y, A) => {
      const C = Q().setFromUnitVectors(y.restDir.clone().applyQuaternion(A).normalize(), x.restDir).multiply(A);
      this.fix.set(y, C);
      return C;
    };
    step(a.fore, b.fore, step(a.upper, b.upper, Q()));
    const W = a.wristRest.clone().multiply(b.wristRestInv);
    this.fix.set(b.wrist, W);
    b.fingers.forEach((chain, f) => {
      let A = W;
      chain.forEach((v, k) => { if (a.fingers[f][k]) A = step(a.fingers[f][k], v, A); });
    });
  }

  convert(pose) {
    const { src, dst } = this, A = src.map, B = dst.map;
    src.rig.setPose(pose);
    src.rig.modelRoot.updateMatrixWorld(true);
    dst.rig.setPose(null);
    dst.rig.modelRoot.updateMatrixWorld(true);
    B.touched = new Set();

    const R = (v) => A._currentR(v);
    const put = (v, r) => B._setWorld(v, this.fix.has(v) ? r.clone().multiply(this.fix.get(v)) : r);
    // Rantai dengan jumlah ruas berbeda (tulang belakang, leher): rotasi diambil menurut letak relatifnya.
    const chain = (from, to, base) => {
      const at = (i) => (i < 0 ? base : R(from[i]));
      to.forEach((v, i) => {
        if (!from.length) { put(v, base); return; }
        const x = ((i + 1) / to.length) * from.length - 1, lo = Math.max(-1, Math.floor(x + 1e-6)), hi = Math.min(from.length - 1, lo + 1);
        put(v, at(lo).slerp(at(hi), clamp(x - lo, 0, 1)));
      });
      return from.length ? R(from.at(-1)) : base.clone();
    };
    const pelvis = src.pelvis.length ? R(src.pelvis.at(-1)) : Q();
    dst.pelvis.forEach((v) => put(v, pelvis));
    const chest = chain(src.spine, dst.spine, pelvis);
    chain(src.neck, dst.neck, chest);
    for (const s of SIDES) {
      const a = A.arms[s], b = B.arms[s];
      if (!a || !b) continue;
      if (b.clav) put(b.clav, a.clav ? R(a.clav) : chest);
      for (const k of ['upper', 'fore', 'wrist']) put(b[k], R(a[k]));
      b.fingers.forEach((c, f) => c.forEach((v, k) => { if (a.fingers[f][k]) put(v, R(a.fingers[f][k])); }));
    }
    for (const [a, b] of this.pairs) {
      put(b, R(a));
      if (a.pos.some((x) => Math.abs(x) > 0.005)) B._setOffset(b, Q(), this._offset(a));
    }
    if (B.neck.length) B._expressions(this._expressions(), B._currentR(B.neck.at(-1)), { exprGain: 1 });
    // Morph di luar standar ARKit yang kebetulan bernama sama.
    for (const m of src.rig.morphs) if (m.value) dst.rig.setMorph(m.id, m.value);
    dst.rig.modelRoot.updateMatrixWorld(true);

    if (this.ok) {
      this.guard ||= new PathGuard(dst.rig);
      if (this.guard.ok) { this._anchor(); this._clear(); }
    }
    for (const v of dst.rig.vars) dst.rig.syncFromBone(v);
    return dst.rig.getPose();
  }

  // Geseran sendi asal (cm) dalam sumbu model.
  _offset(v, R = Q()) {
    const root = this.src.rig.modelRoot.getWorldQuaternion(Q()).invert();
    return v.bone.position.clone().sub(v.restP).divideScalar(v.posUnit)
      .applyQuaternion(v.bone.parent.getWorldQuaternion(Q())).applyQuaternion(root).applyQuaternion(R.clone().invert());
  }

  // Ekspresi pose asal sebagai nilai blendshape; kebalikan dari Retargeter._expressions().
  _expressions() {
    const { map, rig, neck } = this.src, f = map.face, s = {};
    for (const [key, m] of map.morphLookup) if (m.value) s[key] = m.value;
    const max = (name, x) => { const k = name.toLowerCase(); if (x > 0.02) s[k] = Math.max(s[k] || 0, Math.min(1.2, x)); };
    const Rh = neck.length ? map._currentR(neck.at(-1)) : Q(), inv = Rh.clone().invert();
    const euler = (v) => new THREE.Euler().setFromQuaternion(inv.clone().multiply(map._currentR(v)), 'YXZ');
    const mean = (list, fn) => (list.length ? list.reduce((t, v) => t + fn(v), 0) / list.length : 0);
    if (f.jaw) max('jawOpen', euler(f.jaw).x / DEG / 24);
    for (const [side, S, sx] of [['L', 'Left', 1], ['R', 'Right', -1]]) {
      const off = (list) => list.reduce((t, v) => t.add(this._offset(v, Rh)), V()).divideScalar(list.length || 1);
      const lids = f.lids[side].length ? f.lids[side] : f.lids.C, lid = mean(lids, (v) => euler(v).x) / DEG;
      max(`eyeBlink${S}`, lid / 98); max(`eyeWide${S}`, -lid / 28);
      const yaw = mean(f.eyes[side], (v) => euler(v).y) / DEG * sx / 26, pitch = mean(f.eyes[side], (v) => euler(v).x) / DEG / 18;
      max(`eyeLookOut${S}`, yaw); max(`eyeLookIn${S}`, -yaw); max(`eyeLookDown${S}`, pitch); max(`eyeLookUp${S}`, -pitch);
      const inner = off(f.brow[side].inner).y, outer = off(f.brow[side].outer).y;
      max('browInnerUp', inner / 2); max(`browDown${S}`, -inner / 1.3);
      if (f.brow[side].outer !== f.brow[side].inner) max(`browOuterUp${S}`, (outer - Math.max(0, inner) * 0.2) / 1.6);
      const c = off(f.corner[side]);
      max(`mouthSmile${S}`, c.y / 1.2); max(`mouthFrown${S}`, -c.y / 1.2); max('mouthPucker', c.z / 0.8);
    }
    const names = new Map(EXPR.map((n) => [n.toLowerCase(), n]));
    return Object.entries(s).filter(([k]) => names.has(k)).map(([k, score]) => ({ categoryName: names.get(k), score }));
  }

  // Letak tangan pada model tujuan, menjaga sentuhan ke wajah dan antartangan meski proporsinya berbeda.
  _anchor() {
    const A = this.src.map, B = this.dst.map;
    const joints = (map, s) => [map.arms[s].wrist, ...map.arms[s].fingers.flatMap((c) => [0, 1, 2].map((k) => c[k]))].map((v) => v && map._modelPos(v));
    const mid = (map) => map._modelPos(map.arms.left.upper).add(map._modelPos(map.arms.right.upper)).multiplyScalar(0.5);
    const face = (map) => (map.noseVar ? map._modelPos(map.noseVar) : map.neck.length ? map._modelPos(map.neck.at(-1)).add(V(0, 0.03, 0.1)) : null);
    const len = (map) => map.arms.left.L1 + map.arms.left.L2;
    const k = len(B) / len(A), ma = mid(A), mb = mid(B), fa = face(A), fb = face(B), pa = {}, pb = {}, move = {};
    for (const s of SIDES) {
      pa[s] = joints(A, s); pb[s] = joints(B, s);
      const both = pa[s].map((p, i) => i).filter((i) => pa[s][i] && pb[s][i]);
      move[s] = mb.clone().add(pa[s][0].clone().sub(ma).multiplyScalar(k)).sub(pb[s][0]);
      if (!fa || !fb) continue;
      const i = both.reduce((m, j) => (pa[s][j].distanceTo(fa) < pa[s][m].distanceTo(fa) ? j : m), 0); // titik terdekat ke wajah
      const w = 1 - THREE.MathUtils.smoothstep(pa[s][i].distanceTo(fa), 0.09, 0.24);
      if (w > 0) move[s].lerp(fb.clone().add(pa[s][i]).sub(fa).sub(pb[s][i]), w);
    }
    let near = { d: 9 };
    pa.right.forEach((p, i) => pa.left.forEach((q, j) => {
      if (p && q && pb.right[i] && pb.left[j] && p.distanceTo(q) < near.d) near = { d: p.distanceTo(q), i, j };
    }));
    const w = 1 - THREE.MathUtils.smoothstep(near.d, 0.05, 0.16);
    if (w > 0) {
      const { i, j } = near;
      const now = pb.right[i].clone().add(move.right).sub(pb.left[j]).sub(move.left);
      const err = pa.right[i].clone().sub(pa.left[j]).sub(now).multiplyScalar(w / 2);
      move.right.add(err); move.left.sub(err);
    }
    for (const s of SIDES) if (move[s].length() > 0.001) this.guard._bend(s, [...move[s].toArray(), 0], 1, false);
  }

  // Hilangkan tembusan ke badan/kepala/kaki/tangan sebelah dengan geseran sekecil mungkin.
  _clear() {
    const { guard } = this, { rig } = this.dst;
    let m = guard.measure();
    if (m.max <= TOL) return;
    const bones = SIDES.flatMap((s) => ['upper', 'fore', 'wrist'].map((k) => guard.arms[s][k].bone)), start = bones.map((b) => b.quaternion.clone());
    const pose = (p) => {
      bones.forEach((b, i) => b.quaternion.copy(start[i]));
      for (const s of SIDES) if (p[s].some((x) => x)) guard._bend(s, p[s], 1, false);
    };
    const size2 = (p) => SIDES.reduce((t, s) => t + (p[s][0] ** 2 + p[s][1] ** 2 + p[s][2] ** 2) * 500 + (p[s][3] / 60) ** 2 * 0.2, 0);
    let best = { p: { right: [0, 0, 0, 0], left: [0, 0, 0, 0] }, max: m.max, cost: m.cost };
    const attempt = (p) => {
      pose(p);
      m = guard.measure();
      const cost = m.cost + size2(p);
      if (cost >= best.cost) return false;
      best = { p, max: m.max, cost };
      return true;
    };
    let seed = 7, size = 1;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647) * 2 - 1; };
    const limit = performance.now() + BUDGET;
    for (let n = 0; performance.now() < limit && !(best.max <= TOL && n > 60); n++) {
      const p = { right: [...best.p.right], left: [...best.p.left] };
      for (const s of SIDES) {
        if (rnd() < -0.3) continue;
        for (let i = 0; i < 3; i++) p[s][i] = clamp(p[s][i] + rnd() * 0.02 * size, -0.08, 0.08);
        p[s][3] = clamp(p[s][3] + rnd() * 15 * size, -45, 45);
      }
      size = attempt(p) ? Math.min(1.6, size * 1.4) : Math.max(0.15, size * 0.95);
    }
    // Tarik kembali tiap tangan sedekat mungkin ke letak semula, sampai tepat bersentuhan.
    if (best.max <= TOL) {
      for (const sides of [SIDES, ['right'], ['left'], SIDES]) {
        let lo = 0, hi = 1;
        const at = (t) => { const p = { ...best.p }; for (const s of sides) p[s] = best.p[s].map((x) => x * t); return p; };
        for (let n = 0; n < 6; n++) {
          const t = (lo + hi) / 2;
          pose(at(t));
          if (guard.measure().max <= TOL) hi = t; else lo = t;
        }
        best.p = at(hi);
      }
    }
    pose(best.p);
    rig.modelRoot.updateMatrixWorld(true);
  }
}

const both = (...names) => names.flatMap((n) => [`${n}Left`, `${n}Right`]);
const EXPR = [
  'browInnerUp', 'cheekPuff', 'jawForward', 'jawLeft', 'jawRight', 'jawOpen', 'mouthClose', 'mouthFunnel', 'mouthPucker', 'mouthLeft', 'mouthRight',
  'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower', 'mouthShrugUpper', 'tongueOut',
  ...both('browDown', 'browOuterUp', 'cheekSquint', 'eyeBlink', 'eyeLookDown', 'eyeLookIn', 'eyeLookOut', 'eyeLookUp', 'eyeSquint', 'eyeWide',
    'mouthDimple', 'mouthFrown', 'mouthLowerDown', 'mouthPress', 'mouthSmile', 'mouthStretch', 'mouthUpperUp', 'noseSneer'),
];
