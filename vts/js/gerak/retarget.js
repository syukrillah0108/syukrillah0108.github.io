// Retargeting landmark MediaPipe Holistic -> tulang model 3D.
//
// Optimasi koordinat:
//  • Memakai worldLandmarks (meter, 3D, berpusat di pinggul / tengah tangan) — tidak terpengaruh jarak ke
//    kamera maupun resolusi video.
//  • Konversi sumbu MediaPipe (x kanan-gambar, y ke bawah, z menjauhi kamera) -> ruang model (y ke atas, +Z ke kamera).
//  • Berbasis ARAH ruas (bukan posisi) -> perbedaan proporsi tubuh orang vs model tidak berpengaruh.
//  • Rotasi hierarkis: tiap ruas diputar relatif terhadap induknya (jari relatif ke telapak, dst) -> tanpa puntiran aneh.
//  • Telapak memakai basis penuh (arah jari + arah telunjuk→kelingking) sehingga orientasi tangan tepat;
//    puntiran telapak dibagi ke lengan bawah agar pergelangan tidak "terpelintir".
//  • Tangan kiri/kanan ditentukan ulang dari kedekatan ke pergelangan pose -> tidak pernah tertukar.
//  • Filter One-Euro (anti-getar tetapi tetap responsif), skala kedalaman Z (kedalaman kamera tunggal kurang akurat),
//    kalibrasi kemiringan kamera, dan "hold" (pose terakhir dipertahankan) bila bagian tubuh tidak terdeteksi.
import * as THREE from 'three';
import { cleanName } from './rig.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const Q = () => new THREE.Quaternion();
const _m = new THREE.Matrix4();
const DEG = THREE.MathUtils.DEG2RAD;

// Basis ortonormal dari sumbu utama a dan sumbu bantu b -> quaternion.
function basisQ(a, b) {
  const x = a.clone().normalize();
  const z = V().crossVectors(x, b).normalize();
  const y = V().crossVectors(z, x);
  return Q().setFromRotationMatrix(_m.makeBasis(x, y, z));
}

/* ---------------- One-Euro filter ---------------- */
class OneEuro {
  constructor() { this.x = null; this.dx = 0; this.t = 0; }
  filter(v, t, minCutoff, beta) {
    if (this.x === null) { this.x = v; this.t = t; return v; }
    const dt = Math.max(1e-3, (t - this.t) / 1000);
    this.t = t;
    const a = (c) => 1 / (1 + 1 / (2 * Math.PI * c * dt));
    this.dx += a(1) * ((v - this.x) / dt - this.dx);
    this.x += a(minCutoff + beta * Math.abs(this.dx)) * (v - this.x);
    return this.x;
  }
}
class PointFilter {
  constructor(n) { this.f = Array.from({ length: n * 3 }, () => new OneEuro()); }
  apply(points, t, minCutoff, beta) {
    return points.map((p, i) => V(
      this.f[i * 3].filter(p.x, t, minCutoff, beta),
      this.f[i * 3 + 1].filter(p.y, t, minCutoff, beta),
      this.f[i * 3 + 2].filter(p.z, t, minCutoff, beta),
    ));
  }
  reset() { for (const f of this.f) f.x = null; }
}

/* ---------------- Indeks landmark ---------------- */
// Pose: 11/12 bahu, 13/14 siku, 15/16 pergelangan, 23/24 pinggul (kiri/kanan ORANG).
const POSE = { left: { sh: 11, el: 13, wr: 15 }, right: { sh: 12, el: 14, wr: 16 } };
// Indeks pasangan kiri<->kanan untuk mode cermin.
const POSE_SWAP = [0, 4, 5, 6, 1, 2, 3, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15, 18, 17, 20, 19, 22, 21, 24, 23, 26, 25, 28, 27, 30, 29, 32, 31];
// Ruas jari: jempol, telunjuk, tengah, manis, kelingking.
const FINGER_SEGS = [
  [[1, 2], [2, 3], [3, 4]],
  [[5, 6], [6, 7], [7, 8]],
  [[9, 10], [10, 11], [11, 12]],
  [[13, 14], [14, 15], [15, 16]],
  [[17, 18], [18, 19], [19, 20]],
];
const FINGER_NAMES = [/thumb|jempol|pollex/, /index|telunjuk|pointer/, /middle|tengah/, /ring|manis/, /pinky|little|kelingking/];

export class Retargeter {
  constructor(rig) {
    this.rig = rig;
    this.calibInv = null;     // koreksi kemiringan kamera (badan)
    this.headCalibInv = null; // koreksi pose kepala netral
    this.poseFilter = new PointFilter(33);
    this.imgFilter = new PointFilter(33);
    this.wristImgFilter = { left: new PointFilter(1), right: new PointFilter(1) };
    this.handFilter = { left: new PointFilter(21), right: new PointFilter(21) };
    this.headQ = null;
    this._map();
  }

  /* ---------- Deteksi struktur rig secara otomatis ---------- */
  _map() {
    const vars = this.rig.vars;
    const isAnc = (a, b) => { for (let p = b.parentVar; p; p = p.parentVar) if (p === a) return true; return false; };
    const nDesc = (v) => vars.filter((x) => isAnc(v, x)).length;
    this.arms = {};
    for (const side of ['left', 'right']) {
      const sid = side === 'left' ? 'kiri' : 'kanan';
      // Pergelangan = sendi tangan/lengan dengan anak jari terbanyak.
      const best = vars.filter((v) => v.group === `tangan-${sid}`)
        .map((v) => [v, v.childVars.filter((c) => c.group === `jari-${sid}`).length])
        .sort((a, b) => b[1] - a[1])[0];
      if (!best || best[1] < 2) continue;
      const wrist = best[0];
      const fore = wrist.parentVar;
      const upper = fore?.parentVar;
      if (!fore || !upper) continue;
      const chains = wrist.childVars.filter((c) => c.group === `jari-${sid}`).map((a) => {
        const ch = [a];
        while (ch.length < 3 && ch.at(-1).childVars.length) {
          ch.push([...ch.at(-1).childVars].sort((x, y) => nDesc(y) - nDesc(x))[0]);
        }
        return ch;
      });
      const fingers = this._orderFingers(wrist, chains);
      for (const v of [upper, fore, ...fingers.flat()]) this._restDir(v);
      const arm = { upper, fore, wrist, fingers };
      // Selangka (mis. "Bahu 1") = induk lengan atas di grup yang sama.
      if (upper.parentVar && upper.parentVar.group === upper.group) {
        arm.clav = upper.parentVar;
        this._restDir(arm.clav);
      }
      arm.L1 = fore.restWP.distanceTo(upper.restWP);
      arm.L2 = wrist.restWP.distanceTo(fore.restWP);
      if (fingers[1].length && fingers[2].length && fingers[4].length) {
        const base = (i) => fingers[i][0].restWP;
        arm.wristRest = basisQ(base(2).clone().sub(wrist.restWP), base(1).clone().sub(base(4)));
        arm.wristRestInv = arm.wristRest.clone().invert();
      }
      this.arms[side] = arm;
    }

    // Tulang belakang = leluhur lengan di grup badan.
    const upper = this.arms.right?.upper || this.arms.left?.upper;
    this.spine = [];
    for (let p = upper?.parentVar; p; p = p.parentVar) if (p.group === 'badan') this.spine.unshift(p);

    // Kepala = sendi grup kepala dengan anak langsung terbanyak; leher = leluhurnya di grup kepala.
    const head = vars.filter((v) => v.group === 'kepala')
      .sort((a, b) => b.childVars.length - a.childVars.length || b.depth - a.depth)[0];
    this.neck = [];
    for (let p = head; p && p.group === 'kepala'; p = p.parentVar) this.neck.unshift(p);

    const cn = (v) => cleanName(v.id);
    const faceVars = vars.filter((v) => v.group === 'kepala');
    const sideOf = (v) => (/\bleft\b|kiri/.test(cn(v)) ? 'L' : /\bright\b|kanan/.test(cn(v)) ? 'R' : '');
    const pick = (re) => faceVars.filter((v) => re.test(cn(v)));
    const bySide = (list) => ({ L: list.filter((v) => sideOf(v) === 'L'), R: list.filter((v) => sideOf(v) === 'R'), C: list.filter((v) => !sideOf(v)) });
    // Alis: per sisi, yang lebih dekat ke tengah wajah = alis dalam.
    const brows = bySide(pick(/brow|alis/));
    const splitBrow = (list) => {
      const sorted = [...list].sort((a, b) => Math.abs(a.restWP.x) - Math.abs(b.restWP.x));
      return sorted.length > 1 ? { inner: sorted.slice(0, Math.ceil(sorted.length / 2)), outer: sorted.slice(Math.ceil(sorted.length / 2)) } : { inner: sorted, outer: sorted };
    };
    const lids = bySide(pick(/eyelid|eye lid|kelopak|blink/).filter((v) => !/lower|bawah/.test(cn(v))));
    this.face = {
      jaw: pick(/jaw|rahang|chin/)[0],
      lids,
      eyes: bySide(pick(/eyeball|eye ball|\beye\b|bola mata/).filter((v) => !/lid|brow|corner/.test(cn(v)))),
      brow: { L: splitBrow(brows.L), R: splitBrow(brows.R) },
      corner: bySide(pick(/corner|sudut/)),
      lipUpper: pick(/lip upper|upper lip|bibir atas/),
      lipLower: pick(/lip lower|lower lip|bibir bawah/),
      cheek: bySide(pick(/cheek|pipi/)),
      nostril: bySide(pick(/nostril|lubang hidung|nose wing/)),
    };
    this.noseVar = vars.find((v) => v.group === 'kepala' && /\bnose\b|hidung/.test(cn(v)) && !/nostril|lubang|bridge/.test(cn(v)));
    this.modelShoulderW = this.arms.left && this.arms.right
      ? this.arms.left.upper.restWP.distanceTo(this.arms.right.upper.restWP) : 0.32;
    this.armLen = {};
    this.shrugAcc = { left: [], right: [] };
    this.morphLookup = new Map(this.rig.morphs.map((m) => [m.id.toLowerCase().replace(/[^a-z]/g, ''), m]));
  }

  // Ringkasan pemetaan (ditampilkan di UI agar mudah dicek).
  describe() {
    const f = (v) => v?.label || '—';
    const out = [];
    for (const [side, a] of Object.entries(this.arms)) {
      out.push(`${side === 'left' ? 'Kiri' : 'Kanan'}: ${f(a.upper)} → ${f(a.fore)} → ${f(a.wrist)}; jari: ${a.fingers.map((c) => f(c[0])).join(', ')}`);
    }
    out.push(`Badan: ${this.spine.map(f).join(' → ') || '—'}`);
    out.push(`Leher/kepala: ${this.neck.map(f).join(' → ') || '—'}`);
    return out;
  }

  _orderFingers(wrist, chains) {
    const out = [null, null, null, null, null];
    const rest = [...chains];
    FINGER_NAMES.forEach((re, i) => { // 1) dari nama tulang
      const k = rest.findIndex((c) => re.test(cleanName(c[0].id)));
      if (k >= 0) out[i] = rest.splice(k, 1)[0];
    });
    if (rest.length) { // 2) heuristik geometri: jempol = pangkal terdekat ke pergelangan
      if (!out[0]) {
        rest.sort((a, b) => a[0].restWP.distanceTo(wrist.restWP) - b[0].restWP.distanceTo(wrist.restWP));
        out[0] = rest.shift();
      }
      const t = out[0][0].restWP; // lalu urut dari yang terdekat ke jempol: telunjuk, tengah, manis, kelingking
      rest.sort((a, b) => a[0].restWP.distanceTo(t) - b[0].restWP.distanceTo(t));
      for (let i = 1; i < 5 && rest.length; i++) if (!out[i]) out[i] = rest.shift();
    }
    return out.map((c) => c || []);
  }

  _restDir(v) {
    const child = v.childVars.find((c) => c.group === v.group) || v.childVars[0];
    v.restDir = child
      ? child.restWP.clone().sub(v.restWP).normalize()
      : v.parentVar ? v.restWP.clone().sub(v.parentVar.restWP).normalize() : V(0, 1, 0);
  }

  /* ---------- Penerapan rotasi ---------- */
  // R = rotasi delta dalam ruang modelRoot (relatif rest pose).
  _setWorld(v, R) {
    const w = this.rig.modelRoot.getWorldQuaternion(Q()).multiply(R).multiply(v.restWQ);
    v.bone.quaternion.copy(v.bone.parent.getWorldQuaternion(Q()).invert().multiply(w));
    v.bone.updateMatrixWorld(true);
    this.touched.add(v);
  }

  _swing(v, parentR, dir) {
    if (dir.lengthSq() < 1e-12) return parentR;
    const d = dir.clone().normalize().applyQuaternion(parentR.clone().invert());
    const R = parentR.clone().multiply(Q().setFromUnitVectors(v.restDir, d));
    this._setWorld(v, R);
    return R;
  }

  // Rotasi delta (ruang modelRoot) sebuah sendi saat ini.
  _currentR(v) {
    const rootQi = this.rig.modelRoot.getWorldQuaternion(Q()).invert();
    return rootQi.multiply(v.bone.getWorldQuaternion(Q())).multiply(v.restWQ.clone().invert());
  }

  // Geser sendi (cm) dalam kerangka R (mis. kepala) -> ruang lokal induk.
  _setOffset(v, R, cm) {
    const off = cm.clone().applyQuaternion(R).applyQuaternion(this.rig.modelRoot.getWorldQuaternion(Q()));
    off.applyQuaternion(v.bone.parent.getWorldQuaternion(Q()).invert()).multiplyScalar(v.posUnit);
    v.bone.position.copy(v.restP).add(off);
    this.touched.add(v);
  }

  _modelPos(v) {
    return this.rig.modelRoot.worldToLocal(v.bone.getWorldPosition(V()));
  }

  // Bahu naik/turun (shrug): jarak telinga→bahu searah sumbu atas badan, dibanding posisi netral pemeraga.
  _shrug(arm, side, P, vis, Rt, opts) {
    const ear = side === 'left' ? 7 : 8, sh = POSE[side].sh;
    if (vis[ear] < 0.5) return;
    const up = V(0, 1, 0).applyQuaternion(Rt);
    const sw = P[11].distanceTo(P[12]) || 0.3;
    const h = P[ear].clone().sub(P[sh]).dot(up) / sw;
    this.shrugNeutral ||= {};
    if (this.shrugNeutral[side] === undefined) {
      const acc = this.shrugAcc[side];
      acc.push(h);
      if (acc.length < 25) return;
      this.shrugNeutral[side] = acc.reduce((a, b) => a + b, 0) / acc.length;
    }
    const delta = this.shrugNeutral[side] - h; // + = bahu naik mendekati telinga
    const angle = THREE.MathUtils.clamp(delta / 0.2, -0.35, 1) * 26 * (opts.shrugGain ?? 1);
    const sign = side === 'left' ? 1 : -1; // selangka kiri model mengarah +X, naik = putar +Z
    this._setWorld(arm.clav, Rt.clone().multiply(Q().setFromAxisAngle(V(0, 0, 1), sign * angle * DEG)));
  }

  // IK 2-ruas berbasis POSISI tangan: menjaga jarak tangan ke wajah/badan seperti pemeraga.
  // Selisih kedalaman tangan terhadap wajah dari PERSPEKTIF (meter, + = tangan lebih dekat ke kamera).
  // Skala piksel/meter tangan (landmark tangan 3D vs gambar) dibanding skala wajah (jarak mata pose 3D vs gambar):
  // objek lebih dekat tampak lebih besar. Lebih andal daripada z dari pose untuk tangan di dekat wajah.
  _handFaceDepth(res, hImg, hWorld, opts, t, side) {
    const pw = res.poseWorldLandmarks?.[0], pi = res.poseLandmarks?.[0];
    if (!pw || !pi) return null;
    const a = opts.aspect || 1;
    const imgD = (A, B) => Math.hypot((A.x - B.x) * a, A.y - B.y);           // satuan: tinggi gambar
    const wD = (A, B) => Math.hypot(A.x - B.x, A.y - B.y, A.z - B.z);         // meter
    // Wajah: jarak telinga (7,8) — titik mata pada pose-3D tidak berskala benar. Cadangan: lebar wajah
    // dari face mesh (234–454) dengan asumsi ±14 cm. Keduanya berada kira-kira di bidang telinga.
    const ks = [];
    if ((pi[7].visibility ?? 1) > 0.5 && (pi[8].visibility ?? 1) > 0.5 && wD(pw[7], pw[8]) > 0.06) ks.push(imgD(pi[7], pi[8]) / wD(pw[7], pw[8]));
    const fm = res.faceLandmarks?.[0];
    if (fm?.length > 454) ks.push(imgD(fm[234], fm[454]) / 0.14);
    if (!ks.length) return null;
    const kFace = ks.reduce((x, y) => x + y, 0) / ks.length;
    // Tangan: rata-rata 3 skala ruas telapak terbesar (ruas yang mengarah ke kamera tampak memendek).
    const segs = [[0, 5], [0, 17], [5, 17], [0, 9], [5, 9], [9, 13], [13, 17]];
    const kh = segs.map(([i, j]) => imgD(hImg[i], hImg[j]) / (wD(hWorld[i], hWorld[j]) || 1)).sort((x, y) => y - x);
    const kHand = (kh[0] + kh[1] + kh[2]) / 3;
    if (!(kFace > 0) || !(kHand > 0)) return null;
    // Jarak wajah ke kamera dari fokus kamera (perkiraan FOV horizontal webcam).
    const f = (a * 0.5) / Math.tan(((opts.camHfov || 60) * DEG) / 2);
    const dFace = f / kFace, dHand = f / kHand;
    this.depthFilter ||= { left: new OneEuro(), right: new OneEuro() };
    return this.depthFilter[side].filter(dFace - dHand, t, 1.0, 0.3);
  }

  _armIK(arm, side, idx, P, vis, Rpar, opts, I, wImg, dzFace = null) {
    const S = this._modelPos(arm.upper); // sendi bahu model (setelah selangka)
    const { L1, L2 } = arm;
    const uSh = P[idx.sh], uEl = P[idx.el], uWr = P[idx.wr];
    // Skala lengan: panjang lengan model / panjang lengan pemeraga (dihaluskan, karena estimasi berfluktuasi).
    const uArm = uSh.distanceTo(uEl) + uEl.distanceTo(uWr);
    if (vis[idx.el] > 0.6 && vis[idx.wr] > 0.6) {
      this.armLen[side] = this.armLen[side] ? this.armLen[side] * 0.95 + uArm * 0.05 : uArm;
    }
    // Belum pernah terukur: perkirakan dari lebar bahu (lengan ≈ 1,6× lebar bahu pada orang dewasa).
    this.armLen[side] ||= (P[11].distanceTo(P[12]) || 0.33) * 1.6;
    // Selisih posisi pemeraga (meter): X/Y dari GAMBAR (presisi), Z dari estimasi 3D (dikoreksi kalibrasi).
    // k = skala gambar->meter dari lebar bahu (sama-sama terpendekkan bila badan berputar).
    let k = 0;
    if (I && wImg) {
      const iw = I[11].distanceTo(I[12]), ww = Math.hypot(P[11].x - P[12].x, P[11].y - P[12].y);
      if (iw > 1e-4 && ww > 1e-3) k = iw / ww;
    }
    // Kedalaman pergelangan dari pose kurang dapat dipercaya bila titiknya tidak terlihat -> diredam.
    const zTrust = THREE.MathUtils.clamp((vis[idx.wr] - 0.2) / 0.5, 0, 1);
    const offset = (fromIdx) => {
      const z = (uWr.z - P[fromIdx].z) * zTrust;
      if (!k) return uWr.clone().sub(P[fromIdx]);
      const o = wImg.clone().sub(I[fromIdx]).divideScalar(k);
      const v = V(o.x, o.y, 0);
      if (this.calibInv) v.applyQuaternion(this.calibInv);
      v.z = z;
      return v;
    };
    let T = S.clone().add(offset(idx.sh).multiplyScalar((L1 + L2) / this.armLen[side]));
    // Dekat wajah: posisi tangan diukur dari HIDUNG (skala lebar bahu) -> tangan di mulut tetap di mulut.
    if (vis[0] > 0.5 && opts.faceAnchor !== false) {
      const uSw = P[11].distanceTo(P[12]) || 0.3;
      const dn = uWr.distanceTo(P[0]) / uSw;
      const w = 1 - THREE.MathUtils.smoothstep(dn, 0.45, 1.15);
      if (w > 0) {
        const N = this.noseVar ? this._modelPos(this.noseVar) : this._modelPos(this.neck.at(-1)).add(V(0, 0.06, 0.1));
        const o = offset(0);
        // Kedalaman relatif wajah dari perspektif (bila tangan terdeteksi). dzFace diukur dari bidang telinga;
        // hidung ±10 cm di depannya.
        if (dzFace !== null) o.z = dzFace - 0.10;
        T.lerp(N.add(o.multiplyScalar(this.modelShoulderW / uSw)), w);
      }
    }
    const D = T.sub(S);
    const d = THREE.MathUtils.clamp(D.length(), Math.abs(L1 - L2) + 1e-3, (L1 + L2) * 0.999);
    const dir = D.normalize();
    const a = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
    const hh = Math.sqrt(Math.max(0, L1 * L1 - a * a));
    // Arah siku mengikuti siku pemeraga; bila siku di luar frame, asumsikan ke bawah-samping-belakang.
    const sideX = side === 'left' ? 1 : -1;
    let pole = vis[idx.el] > 0.5 ? uEl.clone().sub(uSh.clone().add(uWr).multiplyScalar(0.5)) : V(0.35 * sideX, -1, -0.25);
    pole.sub(dir.clone().multiplyScalar(pole.dot(dir)));
    if (pole.lengthSq() < 1e-8) {
      pole = V(0.35 * sideX, -1, -0.25);
      pole.sub(dir.clone().multiplyScalar(pole.dot(dir)));
    }
    pole.normalize();
    const E = S.clone().add(dir.clone().multiplyScalar(a)).add(pole.multiplyScalar(hh));
    const W = S.clone().add(dir.multiplyScalar(d));
    const Ru = this._swing(arm.upper, Rpar, E.clone().sub(S));
    return this._swing(arm.fore, Ru, W.sub(E));
  }

  /* ---------- Konversi koordinat ---------- */
  _conv(l, opts) {
    return V(opts.mirror ? -l.x : l.x, -l.y, -l.z * opts.depthScale);
  }

  _posePoints(res, opts) {
    const pw = res.poseWorldLandmarks?.[0];
    if (!pw || pw.length < 33) return null;
    const src = opts.mirror ? POSE_SWAP.map((i) => pw[i]) : pw;
    const img = res.poseLandmarks?.[0];
    const inFrame = (i) => !img || (img[i].y > 0.02 && img[i].y < 0.97 && img[i].x > 0.02 && img[i].x < 0.98);
    const imgSrc = img ? (opts.mirror ? POSE_SWAP.map((i) => img[i]) : img) : null;
    const a = opts.aspect || 1;
    return {
      img: imgSrc && imgSrc.map((l) => V((opts.mirror ? -l.x : l.x) * a, -l.y, 0)),
      hips: (src[23].visibility ?? 1) > 0.75 && (src[24].visibility ?? 1) > 0.75 && inFrame(23) && inFrame(24),
      P: src.map((l) => { const v = this._conv(l, opts); return this.calibInv ? v.applyQuaternion(this.calibInv) : v; }),
      vis: src.map((l) => l.visibility ?? 1),
    };
  }

  // Tentukan tangan mana milik sisi kiri/kanan ORANG berdasarkan jarak ke pergelangan pose (gambar 2D).
  _assignHands(res) {
    const pose = res.poseLandmarks?.[0];
    const hands = [
      { img: res.leftHandLandmarks?.[0], world: res.leftHandWorldLandmarks?.[0], label: 'left' },
      { img: res.rightHandLandmarks?.[0], world: res.rightHandWorldLandmarks?.[0], label: 'right' },
    ].filter((h) => h.img?.length && h.world?.length);
    const out = { left: null, right: null };
    for (const h of hands) {
      let side = h.label;
      if (pose) {
        const d = (i) => Math.hypot(pose[i].x - h.img[0].x, pose[i].y - h.img[0].y);
        side = d(15) <= d(16) ? 'left' : 'right';
      }
      if (!out[side]) out[side] = h.world, out[`${side}Img`] = h.img;
      else if (!out[side === 'left' ? 'right' : 'left']) out[side === 'left' ? 'right' : 'left'] = h.world, out[`${side === 'left' ? 'right' : 'left'}Img`] = h.img;
    }
    return out;
  }

  // Basis kepala dari face mesh (koordinat ternormalisasi; x & z diskalakan rasio aspek video).
  _faceQ(face, opts) {
    const a = opts.aspect || 1;
    const P = (i) => V((opts.mirror ? -1 : 1) * face[i].x * a, -face[i].y, -face[i].z * a * opts.depthScale);
    const lat = opts.mirror ? P(234).sub(P(454)) : P(454).sub(P(234)); // pipi kiri orang − pipi kanan orang
    return basisQ(lat, P(10).sub(P(152)));                             // dahi − dagu
  }

  /* ---------- Kalibrasi (duduk/berdiri tegak menghadap kamera, lengan santai) ---------- */
  calibrate(res, opts) {
    const saved = this.calibInv;
    this.calibInv = null;
    const pp = this._posePoints(res, opts);
    if (!pp || pp.vis[11] < 0.5 || pp.vis[12] < 0.5) { this.calibInv = saved; return false; }
    const { P } = pp;
    const up = pp.hips ? P[11].clone().add(P[12]).sub(P[23].clone().add(P[24])) : V(0, 1, 0);
    this.calibInv = basisQ(P[11].clone().sub(P[12]), up).invert();
    const face = res.faceLandmarks?.[0];
    this.headCalibInv = face ? this._faceQ(face, opts).invert() : null;
    if (face?.length > 454) this.setFaceNeutral(face, opts);
    this.shrugNeutral = null;
    this.shrugAcc = { left: [], right: [] }; // netral bahu diambil ulang dari frame-frame berikutnya
    this.headQ = null;
    return true;
  }

  resetCalibration() {
    this.calibInv = null; this.headCalibInv = null; this.headQ = null; this.faceNeutral = null;
    this.shrugNeutral = null; this.shrugAcc = { left: [], right: [] };
  }

  getCalibration() {
    const a = (q) => q && q.toArray();
    return { body: a(this.calibInv), head: a(this.headCalibInv), face: this.faceNeutral || null, shrug: this.shrugNeutral || null };
  }

  setCalibration(c) {
    this.calibInv = c?.body ? Q().fromArray(c.body) : null;
    this.headCalibInv = c?.head ? Q().fromArray(c.head) : null;
    this.faceNeutral = c?.face || null;
    this.shrugNeutral = c?.shrug || null;
  }

  resetFilters() {
    this.poseFilter.reset();
    this.imgFilter.reset();
    this.wristImgFilter.left.reset();
    this.wristImgFilter.right.reset();
    this.handFilter.left.reset();
    this.handFilter.right.reset();
    this.headQ = null;
  }

  /* ---------- Langkah utama per frame ---------- */
  // opts: { arms, hands, torso, head, face, mirror, depthScale, smoothing (0..1), torsoAmount (0..1), aspect }
  apply(res, t, opts) {
    this.touched = new Set();
    const status = { pose: false, left: false, right: false, face: false };
    const minCutoff = THREE.MathUtils.lerp(6, 0.3, opts.smoothing);
    const beta = THREE.MathUtils.lerp(1.0, 0.04, opts.smoothing);

    // --- Badan ---
    let P = null, vis = null, hips = false, I = null;
    const pp = this._posePoints(res, opts);
    if (pp) {
      P = this.poseFilter.apply(pp.P, t, minCutoff, beta);
      vis = pp.vis;
      hips = pp.hips;
      I = pp.img && this.imgFilter.apply(pp.img, t, minCutoff, beta);
      status.pose = true;
    }
    let Rt = this.spine.length ? this._currentR(this.spine.at(-1)) : Q();
    if (P && opts.torso && vis[11] > 0.5 && vis[12] > 0.5 && this.spine.length) {
      // Tanpa pinggul (duduk): kemiringan & putaran badan diambil dari garis bahu saja.
      const up = hips ? P[11].clone().add(P[12]).sub(P[23].clone().add(P[24])) : V(0, 1, 0);
      Rt = Q().slerp(basisQ(P[11].clone().sub(P[12]), up), opts.torsoAmount);
      const n = this.spine.length;
      this.spine.forEach((v, i) => this._setWorld(v, Q().slerp(Rt, (i + 1) / n)));
    }

    // --- Kepala (lebih dulu: posisi hidung model jadi acuan IK tangan) ---
    const face = res.faceLandmarks?.[0];
    let Rhead = this.neck.length ? this._currentR(this.neck.at(-1)) : Rt;
    if (face?.length > 454) {
      status.face = true;
      let q = this._faceQ(face, opts);
      if (this.headCalibInv) q = q.multiply(this.headCalibInv);
      const alpha = THREE.MathUtils.lerp(1, 0.18, opts.smoothing);
      this.headQ = this.headQ ? this.headQ.slerp(q, alpha) : q;
      if (opts.head && this.neck.length) {
        Rhead = this.headQ.clone();
        const n = this.neck.length;
        this.neck.forEach((v, i) => this._setWorld(v, Rt.clone().slerp(Rhead, (i + 1) / n)));
      }
    }

    // --- Bahu (selangka), lengan, telapak, jari ---
    const hands = opts.hands ? this._assignHands(res) : {};
    for (const side of ['left', 'right']) {
      const arm = this.arms[side];
      if (!arm) continue;
      const idx = POSE[side];
      let Rfore = null;
      if (P && opts.arms && arm.clav && vis[idx.sh] > 0.5) this._shrug(arm, side, P, vis, Rt, opts);
      // Pergelangan di gambar: dari landmark tangan (lebih presisi) bila ada, jika tidak dari pose.
      const hImg = hands[`${opts.mirror ? (side === 'left' ? 'right' : 'left') : side}Img`];
      let wImg = null;
      if (I) {
        wImg = hImg ? V((opts.mirror ? -hImg[0].x : hImg[0].x) * (opts.aspect || 1), -hImg[0].y, 0) : I[idx.wr];
        if (hImg) wImg = this.wristImgFilter[side].apply([wImg], t, minCutoff, beta)[0];
      }
      if (P && opts.arms) {
        const Rpar = this._currentR(arm.upper.parentVar);
        if (opts.ik !== false && vis[idx.sh] > 0.3 && (hImg || vis[idx.wr] > 0.3)) {
          // IK cukup butuh bahu + pergelangan; siku boleh di luar frame (umum saat duduk dekat webcam).
          const hWorld = hands[opts.mirror ? (side === 'left' ? 'right' : 'left') : side];
          const dz = hImg && hWorld ? this._handFaceDepth(res, hImg, hWorld, opts, t, side) : null;
          Rfore = this._armIK(arm, side, idx, P, vis, Rpar, opts, I, wImg, dz);
        } else if (vis[idx.el] > 0.5 && vis[idx.wr] > 0.3) {
          const Ru = this._swing(arm.upper, Rpar, P[idx.el].clone().sub(P[idx.sh]));
          Rfore = this._swing(arm.fore, Ru, P[idx.wr].clone().sub(P[idx.el]));
        }
      }
      // Mode cermin: tangan kanan orang menggerakkan tangan kiri model, dst.
      const hw = hands[opts.mirror ? (side === 'left' ? 'right' : 'left') : side];
      if (!hw || !arm.wristRest) continue; // tangan tidak terdeteksi -> jari & telapak dipertahankan (hold)
      status[side] = true;
      const H = this.handFilter[side].apply(hw.map((l) => {
        const v = this._conv(l, opts);
        return this.calibInv ? v.applyQuaternion(this.calibInv) : v;
      }), t, minCutoff * 1.6, beta);
      const Rh = basisQ(H[9].clone().sub(H[0]), H[5].clone().sub(H[17])).multiply(arm.wristRestInv);
      if (Rfore) {
        const rel = Rfore.clone().invert().multiply(Rh);
        const axis = arm.fore.restDir;
        const p = V(rel.x, rel.y, rel.z).projectOnVector(axis);
        const twist = Q().set(p.x, p.y, p.z, rel.w);
        if (twist.lengthSq() > 1e-10) {
          twist.normalize();
          this._setWorld(arm.fore, Rfore.clone().multiply(Q().slerp(twist, 0.5)));
        }
      }
      this._setWorld(arm.wrist, Rh);
      arm.fingers.forEach((chain, fi) => {
        let R = Rh;
        chain.forEach((v, k) => {
          const seg = FINGER_SEGS[fi][k];
          if (seg) R = this._swing(v, R, H[seg[1]].clone().sub(H[seg[0]]));
        });
      });
    }

    // --- Ekspresi ---
    if (opts.face) {
      // Blendshape dari model bila tersedia; jika tidak (mis. GPU tanpa blendshape), hitung dari face mesh.
      const bs = res.faceBlendshapes?.[0]?.categories;
      const cats = bs?.length ? bs : face?.length > 400 ? this._meshExpressions(face, opts) : null;
      if (cats) this._expressions(cats, Rhead, opts);
    }

    for (const v of this.touched) this.rig.syncFromBone(v);
    return status;
  }

  /* ---------- Ekspresi dari face mesh (bila model tidak mengeluarkan blendshape) ----------
   Semua ukuran berupa rasio terhadap tinggi/lebar wajah, lalu dibandingkan dengan wajah NETRAL
   pemeraga sendiri (dari kalibrasi, atau otomatis dari ±1 detik pertama wajah terdeteksi). */
  _faceMetrics(f, opts) {
    const a = opts.aspect || 1;
    // Kerangka wajah 2D: sumbu-x dari sudut mata kanan-orang (33) ke kiri-orang (263) -> ukuran tidak
    // terpengaruh kepala miring (roll) maupun jarak ke kamera.
    const ex0 = (f[263].x - f[33].x) * a, ey0 = f[263].y - f[33].y;
    const el = Math.hypot(ex0, ey0) || 1;
    const ux = [ex0 / el, ey0 / el], uy = [-ux[1], ux[0]]; // uy mengarah ke "bawah wajah"
    const P = (i) => [f[i].x * a * ux[0] + f[i].y * ux[1], f[i].x * a * uy[0] + f[i].y * uy[1]];
    const d = (i, j) => Math.hypot((f[i].x - f[j].x) * a, f[i].y - f[j].y, (f[i].z - f[j].z) * a);
    const H = d(10, 152) || 1, W = d(234, 454) || 1;
    const midY = (P(13)[1] + P(14)[1]) / 2;
    const m = {
      // indeks: 159/145 kelopak kanan-orang atas/bawah, 33/133 sudut mata kanan; 386/374, 362/263 mata kiri
      earR: d(159, 145) / (d(33, 133) || 1),
      earL: d(386, 374) / (d(362, 263) || 1),
      // alis dalam (107/336) & luar (70/300) terhadap sudut mata
      browInR: d(107, 133) / H, browInL: d(336, 362) / H,
      browOutR: d(70, 33) / H, browOutL: d(300, 263) / H,
      browGap: d(107, 336) / W,
      // mulut: 13/14 bibir atas/bawah, 61/291 sudut bibir kanan/kiri orang
      open: d(13, 14) / H,
      width: d(61, 291) / W,
      cornerR: (midY - P(61)[1]) / H, cornerL: (midY - P(291)[1]) / H,
      lipFwd: (((f[234].z + f[454].z) / 2) - f[0].z) * a / W,
      sneerR: d(129, 159) / H, sneerL: d(358, 386) / H,
    };
    if (f.length >= 478) {
      // Iris (468 kanan-orang, 473 kiri-orang): posisi relatif antara sudut mata (0..1) & tinggi.
      const rel = (iris, c1, c2, up, lo) => [
        ((f[iris].x - f[c1].x) * a) / (((f[c2].x - f[c1].x) * a) || 1e-6),
        (f[iris].y - f[up].y) / ((f[lo].y - f[up].y) || 1e-6),
      ];
      [m.irisRX, m.irisRY] = rel(468, 33, 133, 159, 145);
      [m.irisLX, m.irisLY] = rel(473, 362, 263, 386, 374);
    }
    return m;
  }

  _meshExpressions(f, opts) {
    const m = this._faceMetrics(f, opts);
    // Netral: dari kalibrasi, atau rata-rata otomatis ~25 frame pertama.
    if (!this.faceNeutral) {
      (this._neutralAcc ||= []).push(m);
      if (this._neutralAcc.length < 25) return null;
      const keys = Object.keys(m);
      this.faceNeutral = Object.fromEntries(keys.map((k) => [k, this._neutralAcc.reduce((s, x) => s + (x[k] ?? 0), 0) / this._neutralAcc.length]));
      this._neutralAcc = null;
    }
    const n = this.faceNeutral;
    const c = (v) => Math.min(1, Math.max(0, v));
    const rel = (k) => m[k] / (n[k] || 1e-6) - 1;
    const out = {
      jawOpen: c((m.open - n.open) / 0.13),
      eyeBlinkRight: c(-rel('earR') / 0.6), eyeBlinkLeft: c(-rel('earL') / 0.6),
      eyeWideRight: c(rel('earR') / 0.3), eyeWideLeft: c(rel('earL') / 0.3),
      browInnerUp: c(((rel('browInR') + rel('browInL')) / 2) / 0.16),
      browOuterUpRight: c(rel('browOutR') / 0.15), browOuterUpLeft: c(rel('browOutL') / 0.15),
      browDownRight: c(Math.max(-rel('browInR') / 0.12, -rel('browGap') / 0.1)),
      browDownLeft: c(Math.max(-rel('browInL') / 0.12, -rel('browGap') / 0.1)),
      mouthSmileRight: c((m.cornerR - n.cornerR) / 0.03), mouthSmileLeft: c((m.cornerL - n.cornerL) / 0.03),
      mouthFrownRight: c((n.cornerR - m.cornerR) / 0.022), mouthFrownLeft: c((n.cornerL - m.cornerL) / 0.022),
      mouthStretchRight: c(rel('width') / 0.14), mouthStretchLeft: c(rel('width') / 0.14),
      mouthPucker: c(-rel('width') / 0.14),
      noseSneerRight: c(-rel('sneerR') / 0.08), noseSneerLeft: c(-rel('sneerL') / 0.08),
    };
    // Senyum juga melebarkan mulut -> jangan dihitung dua kali sebagai "stretch".
    const sm = Math.max(out.mouthSmileLeft, out.mouthSmileRight);
    out.mouthStretchLeft = c(out.mouthStretchLeft - sm);
    out.mouthStretchRight = c(out.mouthStretchRight - sm);
    out.cheekSquintLeft = out.mouthSmileLeft * 0.7;
    out.cheekSquintRight = out.mouthSmileRight * 0.7;
    out.eyeSquintLeft = Math.max(out.mouthSmileLeft * 0.4, out.browDownLeft * 0.5);
    out.eyeSquintRight = Math.max(out.mouthSmileRight * 0.4, out.browDownRight * 0.5);
    if (m.irisRX !== undefined && n.irisRX !== undefined) {
      // Iris bergerak ke arah sudut luar/dalam; untuk mata kanan-orang, x kecil = ke arah luar (kanan orang).
      const hx = ((m.irisRX - n.irisRX) + (m.irisLX - n.irisLX)) / 2;  // + = ke kiri orang
      const vy = ((m.irisRY - n.irisRY) + (m.irisLY - n.irisLY)) / 2;  // + = ke bawah
      out.eyeLookOutLeft = c(hx / 0.15); out.eyeLookInRight = c(hx / 0.15);
      out.eyeLookInLeft = c(-hx / 0.15); out.eyeLookOutRight = c(-hx / 0.15);
      out.eyeLookDownLeft = out.eyeLookDownRight = c(vy / 0.25);
      out.eyeLookUpLeft = out.eyeLookUpRight = c(-vy / 0.25);
    }
    return Object.entries(out).map(([categoryName, score]) => ({ categoryName, score }));
  }

  setFaceNeutral(f, opts) {
    this.faceNeutral = f ? this._faceMetrics(f, opts) : null;
    this._neutralAcc = null;
  }

  /* ---------- Blendshape -> tulang wajah ----------
   Amplitudo (cm / derajat) diukur dari uji visual pada model; "Intensitas ekspresi" mengalikannya. */
  _expressions(cats, Rhead, opts) {
    const s = Object.fromEntries(cats.map((c) => [c.categoryName, c.score]));
    // Mode cermin: ekspresi sisi kiri orang -> morph sisi kanan model (sama seperti tulang di bawah).
    const side = (n) => (opts.mirror ? n.replace(/Left|Right/, (x) => (x === 'Left' ? 'Right' : 'Left')) : n);
    for (const [name, val] of Object.entries(s)) { // morph target ARKit/MediaPipe langsung dipakai
      const m = this.morphLookup.get(side(name).toLowerCase());
      if (m) this.rig.setMorph(m.id, Math.min(1, val * (opts.exprGain || 1)));
    }
    const g = opts.exprGain || 1;
    const k = (name) => Math.min(1.2, (s[name] || 0) * g);
    // Sisi blendshape = sisi ORANG. Model sisi L (+X) dikendalikan sisi kiri orang (atau kanan bila mode cermin).
    const SN = opts.mirror ? { L: 'Right', R: 'Left' } : { L: 'Left', R: 'Right' };
    const sx = { L: 1, R: -1 };
    const f = this.face;
    const off = (v, x, y, z) => v && this._setOffset(v, Rhead, V(x, y, z));
    const rot = (v, axis, deg) => v && this._setWorld(v, Rhead.clone().multiply(Q().setFromAxisAngle(axis, deg * DEG)));
    const rot2 = (v, yaw, pitch) => v && this._setWorld(v, Rhead.clone().multiply(Q().setFromEuler(new THREE.Euler(pitch * DEG, yaw * DEG, 0, 'YXZ'))));

    // Rahang
    if (f.jaw) rot(f.jaw, V(1, 0, 0), Math.min(1, k('jawOpen')) * 24);

    // Kelopak mata (+X = menutup, −X = membelalak)
    const lid = (S) => {
      const blink = k(`eyeBlink${S}`), squint = k(`eyeSquint${S}`), wide = k(`eyeWide${S}`);
      return { angle: Math.min(1, blink) * 98 + squint * 30 - wide * 28, down: Math.min(1, blink) * 0.4 };
    };
    const lidL = lid(SN.L), lidR = lid(SN.R);
    const applyLid = (v, l) => { rot(v, V(1, 0, 0), l.angle); off(v, 0, -l.down, l.down * 0.25); };
    if (f.lids.L.length || f.lids.R.length) {
      f.lids.L.forEach((v) => applyLid(v, lidL));
      f.lids.R.forEach((v) => applyLid(v, lidR));
    }
    // Satu tulang untuk kedua kelopak: pakai rata-rata.
    f.lids.C.forEach((v) => applyLid(v, { angle: (lidL.angle + lidR.angle) / 2, down: (lidL.down + lidR.down) / 2 }));

    // Lirikan bola mata
    const gaze = (S, side) => {
      const out = k(`eyeLookOut${S}`), inn = k(`eyeLookIn${S}`);
      const yaw = (out - inn) * 26 * sx[side];
      const pitch = (k(`eyeLookDown${S}`) - k(`eyeLookUp${S}`)) * 18;
      return [yaw, pitch];
    };
    for (const side of ['L', 'R']) for (const v of f.eyes[side]) rot2(v, ...gaze(SN[side], side));

    // Alis (dalam & luar)
    for (const side of ['L', 'R']) {
      const S = SN[side];
      const inUp = k('browInnerUp'), down = k(`browDown${S}`), outUp = k(`browOuterUp${S}`);
      for (const v of f.brow[side].inner) off(v, -sx[side] * down * 0.7, inUp * 2.0 - down * 1.3, down * 0.2);
      for (const v of f.brow[side].outer) off(v, 0, outUp * 1.6 + inUp * 0.4 - down * 0.4, 0);
    }

    // Sudut bibir: senyum, cemberut, melebar, monyong, geser kiri/kanan
    const shift = (k('mouthLeft') - k('mouthRight')) * (opts.mirror ? -0.8 : 0.8);
    const pucker = Math.max(k('mouthPucker'), k('mouthFunnel'));
    for (const side of ['L', 'R']) {
      const S = SN[side];
      const smile = k(`mouthSmile${S}`), frown = k(`mouthFrown${S}`), stretch = k(`mouthStretch${S}`);
      const x = sx[side] * (smile * 1.0 + stretch * 1.2 + frown * 0.2 - pucker * 1.0) + shift;
      const y = smile * 1.2 - frown * 1.2;
      const z = -smile * 0.3 + pucker * 0.8;
      for (const v of f.corner[side]) off(v, x, y, z);
    }
    for (const v of f.lipUpper) off(v, shift * 0.5, k(`noseSneer${SN.L}`) * 0.2 + k(`noseSneer${SN.R}`) * 0.2 - k('mouthPress' + SN.L) * 0.15 - k('mouthPress' + SN.R) * 0.15, pucker * 1.0 - k('mouthRollUpper') * 0.4);
    for (const v of f.lipLower) off(v, shift * 0.5, k('mouthPress' + SN.L) * 0.2 + k('mouthPress' + SN.R) * 0.2 + k('mouthShrugLower') * 0.3, pucker * 1.0 - k('mouthRollLower') * 0.4);

    // Pipi & cuping hidung
    for (const side of ['L', 'R']) {
      const S = SN[side];
      const sq = Math.max(k(`cheekSquint${S}`), k(`mouthSmile${S}`) * 0.7), puff = k('cheekPuff');
      for (const v of f.cheek[side]) off(v, sx[side] * (sq * 0.2 + puff * 0.6), sq * 0.8, puff * 0.2);
      for (const v of f.nostril[side]) off(v, sx[side] * k(`noseSneer${S}`) * 0.15, k(`noseSneer${S}`) * 0.5, 0);
    }
  }
}
