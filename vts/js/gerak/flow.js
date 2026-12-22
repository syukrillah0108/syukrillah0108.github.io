// Gerakan mengalir: melewati keyframe tanpa berhenti ("Gerakan natural" di Simulasi).
//
// Tiap ruas adalah kurva kubik (Bezier) yang mulai dan berakhir TEPAT di pose keyframe-nya; laju di sambungan
// sama untuk ruas sebelum dan sesudahnya, jadi tangan tidak tersendat. Bila arah berbalik (mis. melambai) atau
// ruas sebelahnya diam, laju di sambungan otomatis mendekati 0 — tangan memang berhenti sejenak di sana.
import * as THREE from 'three';


const LIMIT = 1.5; // laju di sambungan maks. 1,5x laju ruas yang lebih lambat, agar tidak melewati sasaran
const SAFE = 0.003; // tembus sedalam ini (m) dianggap hanya bersentuhan
const DEEP = 0.005; // mulai sedalam ini lengkungan sama sekali tidak boleh lebih dalam daripada jalur lurusnya
const STILL = 1e-5;
const _q = new THREE.Quaternion(), _a = new THREE.Quaternion(), _b = new THREE.Quaternion(), _c = new THREE.Quaternion();

// Putaran a -> b sebagai vektor (arah = sumbu, panjang = sudut radian).
function turn(a, b) {
  _q.copy(a).invert().multiply(b);
  if (_q.w < 0) _q.set(-_q.x, -_q.y, -_q.z, -_q.w);
  const s = Math.hypot(_q.x, _q.y, _q.z);
  return new THREE.Vector3(_q.x, _q.y, _q.z).multiplyScalar(s < 1e-9 ? 2 : (2 * Math.atan2(s, _q.w)) / s);
}
function turned(q, v, k) {
  const a = v.length() * k;
  return a ? q.clone().multiply(new THREE.Quaternion().setFromAxisAngle(v.clone().normalize(), a)) : q.clone();
}

// Laju di sambungan antara ruas dengan perpindahan d0 (selama t0 detik) dan d1 (selama t1 detik).
function through(d0, t0, d1, t1) {
  const v0 = d0.clone().divideScalar(t0), v1 = d1.clone().divideScalar(t1), max = LIMIT * Math.min(v0.length(), v1.length());
  return v0.multiplyScalar(t1).add(v1.multiplyScalar(t0)).divideScalar(t0 + t1).clampLength(0, max);
}

const scaled = (v, g) => (v && g ? (g === 1 ? v : { q: v.q.map((x) => x.clone().multiplyScalar(g)), p: v.p.map((x) => x.clone().multiplyScalar(g)), m: v.m.map((x) => x * g) }) : null);
const scalar = (x) => new THREE.Vector3(x, 0, 0);

// Laju semua sendi & ekspresi saat melewati pose b, dari a (t0 detik) menuju c (t1 detik). Pose = hasil rig.targetOf().
export function velocityAt(a, b, c, t0, t1) {
  return {
    q: b.q.map((q, i) => through(turn(a.q[i], q), t0, turn(q, c.q[i]), t1)),
    p: b.p.map((p, i) => through(p.clone().sub(a.p[i]), t0, c.p[i].clone().sub(p), t1)),
    m: b.m.map((m, i) => through(scalar(m - a.m[i]), t0, scalar(c.m[i] - m), t1).x),
  };
}

// Kurva dari pose a ke pose b selama dur detik; v0/v1 = laju di awal/akhir (null = berhenti).
export function curve(a, b, dur, v0 = null, v1 = null) {
  const h = dur / 3;
  return {
    a, b,
    q: a.q.map((q, i) => (q.angleTo(b.q[i]) < STILL ? null : [v0 ? turned(q, v0.q[i], h) : q, v1 ? turned(b.q[i], v1.q[i], -h) : b.q[i]])),
    p: a.p.map((p, i) => [v0 ? p.clone().addScaledVector(v0.p[i], h) : p, v1 ? b.p[i].clone().addScaledVector(v1.p[i], -h) : b.p[i]]),
    m: a.m.map((m, i) => [v0 ? m + v0.m[i] * h : m, v1 ? b.m[i] - v1.m[i] * h : b.m[i]]),
  };
}

// Pasang pose kurva pada k (0..1). sync = false: hanya tulang (untuk pengujian jalur).
export function applyCurve(rig, c, k, sync = true) {
  const { a, b } = c, j = 1 - k, w = [j * j * j, 3 * j * j * k, 3 * j * k * k, k * k * k];
  rig.vars.forEach((v, i) => {
    const m = c.q[i], q = v.bone.quaternion;
    if (!m || k >= 1) q.copy(b.q[i]);
    else {
      _a.slerpQuaternions(a.q[i], m[0], k); _b.slerpQuaternions(m[0], m[1], k); _c.slerpQuaternions(m[1], b.q[i], k);
      q.copy(_a.slerp(_b, k)).slerp(_b.slerp(_c, k), k);
    }
    v.bone.position.set(0, 0, 0).addScaledVector(a.p[i], w[0]).addScaledVector(c.p[i][0], w[1]).addScaledVector(c.p[i][1], w[2]).addScaledVector(b.p[i], w[3]);
    if (sync) rig.syncFromBone(v);
  });
  if (sync) rig.morphs.forEach((m, i) => rig.setMorph(m.id, a.m[i] * w[0] + c.m[i][0] * w[1] + c.m[i][1] * w[2] + b.m[i] * w[3]));
}

// Rangkaian ruas dalam satu isyarat: poses[0] -> poses[1] -> ... dengan lama durs[i] untuk ruas ke-i.
// flow[i] = ruas i diteruskan ke ruas i+1 tanpa berhenti. Mengembalikan satu kurva per ruas.
// Bila lengkungan membuat tangan menembus badan lebih dalam daripada jalur lurusnya, laju di sambungan itu
// dikurangi bertahap sampai aman (paling buruk: berhenti di sana seperti gerakan biasa).
// gain (opsional) = hasil perhitungan sebelumnya untuk isyarat yang sama; diperbarui di tempat.
// Generator: berhenti sejenak setiap habis menguji satu pose (lihat PathGuard.run); nilai akhirnya daftar kurva.
export function* chain(rig, guard, poses, durs, flow, gain = null) {
  const n = durs.length, known = !!gain?.length;
  const v = flow.map((f, i) => (f ? velocityAt(poses[i], poses[i + 1], poses[i + 2], durs[i], durs[i + 1]) : null));
  const g = known ? gain : Object.assign(gain || [], flow.map(() => 1));
  const make = (i) => curve(poses[i], poses[i + 1], durs[i], i ? scaled(v[i - 1], g[i - 1]) : null, scaled(v[i], g[i]));
  if (guard) {
    const samples = (i) => Math.round(Math.min(36, Math.max(20, durs[i] * 80)));
    const straight = [], depth = function* (i, c) {
      const n = samples(i);
      let max = 0;
      for (let j = 1; j < n; j++) { applyCurve(rig, c, j / n, false); max = Math.max(max, guard.measure().max); yield; }
      return max;
    };
    // Dua ruas pertama ikut dipengaruhi pose sebelumnya, jadi selalu diperiksa.
    const queue = durs.map((_, i) => i).slice(0, known ? 2 : n);
    while (queue.length) {
      const i = queue.shift(), near = [i - 1, i].filter((j) => v[j] && g[j]);
      if (!near.length) continue;
      const d = yield* depth(i, make(i));
      if (d <= SAFE) continue;
      straight[i] ??= yield* depth(i, curve(poses[i], poses[i + 1], durs[i]));
      if (d <= straight[i] + (d > DEEP ? 0 : 0.0005)) continue;
      for (const j of near) g[j] = g[j] > 0.3 ? g[j] / 2 : 0;
      for (const j of [i - 1, i, i + 1]) if (j >= 0 && j < n && !queue.includes(j)) queue.push(j);
    }
  }
  return durs.map((_, i) => make(i));
}
