// Penjaga jalur gerakan: mencegah lengan/tangan menembus badan, kepala, kaki, atau tangan lain
// saat berpindah langsung dari satu pose ke pose lain (mis. antarkata di Simulasi).
//
//  1. Saat rest pose, permukaan badan/kepala/kaki diubah menjadi peta kedalaman 3D (grid 0,8 cm).
//  2. plan() menguji jalur dari pose A ke pose B. Bila menembus, dicari lengkungan terkecil:
//     geser pergelangan + putar siku, yang memudar ke 0 di kedua ujung — pose A dan B tidak berubah
//     dan gerakan tidak berhenti di tengah jalan.
//  3. apply() menerapkan lengkungan itu tiap frame, setelah rig.blend().
import * as THREE from 'three';
import { Retargeter } from './retarget.js';
import { classify } from './rig.js';

const SIDES = ['right', 'left'];
const H = 0.008;         // ukuran sel grid (m)
const TOL = 0.006;       // kedalaman yang dianggap masih bersentuhan (m)
const SAMPLES = 56;      // titik uji sepanjang jalur
const MIN = 150;         // waktu cari minimal per perpindahan yang sulit (ms)
const END = 0.3;         // bagian jalur di dekat pose awal/akhir yang boleh masih bersentuhan
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const Q = () => new THREE.Quaternion();
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (x) => { const k = clamp(x, 0, 1); return k * k * (3 - 2 * k); };

// Laju gerakan (kubik in-out), dipakai juga oleh Simulasi.
export const ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);

// Besar lengkungan pada waktu k (0..1): 0 di kedua ujung, penuh di tengah. Mengikuti waktu, bukan jarak,
// sehingga tangan sudah merenggang sebelum gerakan utamanya melaju.
const arc = (k, w) => smooth(k / w) * smooth((1 - k) / w);

/* ---------- peta kedalaman: jarak titik di dalam benda ke permukaannya ---------- */
function depthField(tris) {
  const lo = V(9, 9, 9), hi = V(-9, -9, -9);
  for (const t of tris) for (const p of t) { lo.min(p); hi.max(p); }
  lo.subScalar(2 * H);
  const nx = Math.ceil((hi.x - lo.x) / H) + 3, ny = Math.ceil((hi.y - lo.y) / H) + 3, nz = Math.ceil((hi.z - lo.z) / H) + 3;
  const front = new Float32Array(nx * ny).fill(-99), back = new Float32Array(nx * ny).fill(99);
  for (const [A, B, C] of tris) { // proyeksi segitiga ke bidang xy
    const ax = (A.x - lo.x) / H, ay = (A.y - lo.y) / H, bx = (B.x - lo.x) / H, by = (B.y - lo.y) / H, cx = (C.x - lo.x) / H, cy = (C.y - lo.y) / H;
    const d = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(d) < 1e-9) continue;
    for (let y = Math.floor(Math.min(ay, by, cy)); y <= Math.ceil(Math.max(ay, by, cy)); y++) {
      for (let x = Math.floor(Math.min(ax, bx, cx)); x <= Math.ceil(Math.max(ax, bx, cx)); x++) {
        const u = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / d, v = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / d;
        if (u < -0.02 || v < -0.02 || u + v > 1.02) continue;
        const z = A.z + u * (B.z - A.z) + v * (C.z - A.z), k = y * nx + x;
        front[k] = Math.max(front[k], z); back[k] = Math.min(back[k], z);
      }
    }
  }
  const D = new Float32Array(nx * ny * nz), id = (x, y, z) => (z * ny + y) * nx + x;
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const f = front[y * nx + x], b = back[y * nx + x];
    if (f - b < 0.004) continue;
    for (let z = 0; z < nz; z++) { const w = lo.z + z * H; if (w < f && w > b) D[id(x, y, z)] = 1e6; }
  }
  // Transformasi jarak Euclidean, satu sumbu demi satu sumbu.
  const line = new Float32Array(Math.max(nx, ny, nz));
  const pass = (n, step, start) => {
    let any = false;
    for (let i = 0; i < n; i++) if ((line[i] = D[start + i * step])) any = true;
    if (!any) return;
    for (let i = 0; i < n; i++) {
      let m = line[i];
      for (let r = 1; r * r < m && r < n; r++) {
        if (i - r >= 0) m = Math.min(m, line[i - r] + r * r);
        if (i + r < n) m = Math.min(m, line[i + r] + r * r);
      }
      D[start + i * step] = m;
    }
  };
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) pass(nx, 1, id(0, y, z));
  for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) pass(ny, nx, id(x, 0, z));
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) pass(nz, nx * ny, id(x, y, 0));
  for (let i = 0; i < D.length; i++) D[i] = Math.max(0, Math.sqrt(Math.min(D[i], 1e4)) - 0.5) * H;
  return (px, py, pz) => { // interpolasi trilinear
    const x = (px - lo.x) / H, y = (py - lo.y) / H, z = (pz - lo.z) / H, i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
    if (i < 0 || j < 0 || k < 0 || i >= nx - 1 || j >= ny - 1 || k >= nz - 1) return 0;
    const a = x - i, b = y - j, c = z - k, o = id(i, j, k), sy = nx, sz = nx * ny;
    const l = (q) => (D[q] * (1 - a) + D[q + 1] * a) * (1 - b) + (D[q + sy] * (1 - a) + D[q + sy + 1] * a) * b;
    return l(o) * (1 - c) + l(o + sz) * c;
  };
}

export class PathGuard {
  constructor(rig) {
    this.rig = rig;
    const map = new Retargeter(rig);
    this.arms = map.arms;
    this.ok = SIDES.every((s) => this.arms[s]);
    if (!this.ok) return; // struktur lengan tidak dikenali -> Simulasi berjalan seperti biasa
    const now = rig.snapshot();
    rig.reset();
    rig.modelRoot.updateMatrixWorld(true);
    try { this._build(map); } finally { rig.blend(now, now, 1); rig.modelRoot.updateMatrixWorld(true); }
  }

  _build(map) {
    const { rig } = this, inv = rig.modelRoot.matrixWorld.clone().invert();
    const isIn = (bone, root) => { for (let b = bone; b; b = b.parent) if (b === root) return true; return false; };
    const head = map.neck.at(-1), zones = new Map();
    const necks = new Map(), inNeck = (bone) => {
      if (!necks.has(bone)) necks.set(bone, !!head && isIn(bone, map.neck[0].bone));
      return necks.get(bone);
    };
    const zoneOf = (bone) => {
      if (!zones.has(bone)) {
        const side = SIDES.find((s) => isIn(bone, this.arms[s].upper.bone));
        zones.set(bone, side || (head && isIn(bone, head.bone) ? 'head' : classify(bone.name) === 'kaki' ? 'legs' : 'body'));
      }
      return zones.get(bone);
    };
    const tris = { body: [], head: [], legs: [] }, skin = { right: [], left: [] };
    rig.model.traverse((o) => {
      if (!o.isSkinnedMesh) return;
      const { position: pos, skinIndex: si, skinWeight: sw } = o.geometry.attributes, P = [], Z = [], N = [];
      for (let i = 0; i < pos.count; i++) {
        const w = [];
        let top = -1, bone = null;
        for (let k = 0; k < 4; k++) {
          const x = sw.getComponent(i, k);
          if (x > 0) w.push([si.getComponent(i, k), x]);
          if (x > top) { top = x; bone = o.skeleton.bones[si.getComponent(i, k)]; }
        }
        const local = V().fromBufferAttribute(pos, i), p = o.applyBoneTransform(i, local.clone()).applyMatrix4(o.matrixWorld).applyMatrix4(inv);
        const z = zoneOf(bone);
        P.push(p); Z.push(z); N.push(inNeck(bone));
        if (skin[z]) skin[z].push({ mesh: o, bone, p: local.applyMatrix4(o.bindMatrix), rest: p, w });
      }
      const ix = o.geometry.index?.array, n = ix ? ix.length : pos.count, at = (k) => (ix ? ix[k] : k);
      for (let k = 0; k < n; k += 3) {
        const t = [at(k), at(k + 1), at(k + 2)], z = t.map((i) => Z[i]);
        if (z.some((x) => skin[x])) continue;
        const tri = t.map((i) => P[i]);
        for (const x of new Set(z)) tris[x].push(tri);
        // Leher ikut ke kepala: tanpa ini daerah dagu tampak terbuka dan tembusnya terbaca terlalu dangkal.
        if (!z.includes('head') && t.some((i) => N[i])) tris.head.push(tri);
      }
    });
    const ref = { body: map.spine.at(-1), head, legs: map.spine[0] };
    this.fields = Object.keys(tris).filter((k) => tris[k].length).map((k) => ({
      depth: depthField(tris[k]),
      bone: ref[k]?.bone || rig.modelRoot,
      rest: inv.clone().multiply((ref[k]?.bone || rig.modelRoot).matrixWorld),
    }));
    this.points = {};
    this.capsules = {};
    for (const s of SIDES) {
      const { upper, fore, wrist, fingers } = this.arms[s], a = upper.restWP, axis = fore.restWP.clone().sub(a), len2 = axis.lengthSq();
      const onUpper = (v) => isIn(v.bone, upper.bone) && !isIn(v.bone, fore.bone);
      // Titik uji: kulit dari sekitar siku sampai ujung jari, dijarangkan 1,3 cm (jari 0,7 cm).
      const cell = new Map();
      for (const v of skin[s]) {
        if (onUpper(v) && v.rest.clone().sub(a).dot(axis) / len2 < 0.62) continue;
        const g = isIn(v.bone, wrist.bone) && v.bone !== wrist.bone ? 0.007 : 0.013;
        cell.set(v.rest.toArray().map((x) => Math.round(x / g)).join() + g, v);
      }
      this.points[s] = [...cell.values()];
      // Kapsul: bentuk sederhana lengan ini untuk diuji terhadap tangan sebelah.
      const fit = (A, B, list, max = 1) => {
        const d = B.clone().sub(A), L = d.lengthSq() || 1e-9, r = [[], []];
        for (const v of list) {
          const t = v.rest.clone().sub(A).dot(d) / L;
          if (t > -0.05 && t < 1.05) r[t < 0.5 ? 0 : 1].push(v.rest.distanceTo(A.clone().addScaledVector(d, t)));
        }
        const mid = (x) => x.sort((p, q) => p - q)[Math.floor(x.length * 0.4)];
        const r0 = mid(r[0]) ?? mid(r[1]) ?? 0.009, r1 = mid(r[1]) ?? r0;
        return [Math.min(r0, max), Math.min(r1, max)];
      };
      const caps = [
        { a: upper, b: fore, t0: 0.45, r: fit(a, fore.restWP, skin[s].filter(onUpper)) },
        { a: fore, b: wrist, t0: 0, r: fit(fore.restWP, wrist.restWP, skin[s].filter((v) => isIn(v.bone, fore.bone) && !isIn(v.bone, wrist.bone))) },
      ];
      fingers.forEach((chain, f) => {
        if (f && chain.length) caps.push({ a: wrist, b: chain[0], t0: 0.1, r: [0.013, 0.012] });
        chain.forEach((v, k) => {
          const own = skin[s].filter((x) => x.bone === v.bone), next = chain[k + 1];
          let tip = null;
          if (!next) { // ujung jari = titik kulit terjauh searah ruas
            const dir = (v.restDir || v.restWP.clone().sub(wrist.restWP)).clone().normalize();
            const far = Math.max(0.012, ...own.map((x) => x.rest.clone().sub(v.restWP).dot(dir))) - 0.004;
            tip = v.restWP.clone().addScaledVector(dir, far);
          }
          caps.push({ a: v, b: next, tip: tip && tip.clone().applyMatrix4(inv.clone().multiply(v.bone.matrixWorld).invert()), t0: 0, r: fit(v.restWP, tip || next.restWP, own, 0.012) });
        });
      });
      this.capsules[s] = caps;
    }
  }

  // Kedalaman tembus pose saat ini (meter): { max, cost }.
  measure() {
    const { rig } = this, root = rig.modelRoot;
    root.updateMatrixWorld(true);
    const inv = root.matrixWorld.clone().invert(), mats = new Map(), M = new THREE.Matrix4(), pos = {}, box = {};
    const mat = (mesh, i) => {
      let byBone = mats.get(mesh);
      if (!byBone) mats.set(mesh, byBone = []);
      return (byBone[i] ||= new THREE.Matrix4().multiplyMatrices(inv, M.multiplyMatrices(mesh.skeleton.bones[i].matrixWorld, mesh.skeleton.boneInverses[i])).elements);
    };
    for (const s of SIDES) {
      const out = pos[s] = new Float32Array(this.points[s].length * 3), b = box[s] = [9, 9, 9, -9, -9, -9];
      this.points[s].forEach((v, n) => {
        let x = 0, y = 0, z = 0;
        const { x: a, y: c, z: d } = v.p;
        for (const [i, w] of v.w) {
          const e = mat(v.mesh, i);
          x += w * (e[0] * a + e[4] * c + e[8] * d + e[12]); y += w * (e[1] * a + e[5] * c + e[9] * d + e[13]); z += w * (e[2] * a + e[6] * c + e[10] * d + e[14]);
        }
        out[n * 3] = x; out[n * 3 + 1] = y; out[n * 3 + 2] = z;
        if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (z < b[2]) b[2] = z;
        if (x > b[3]) b[3] = x; if (y > b[4]) b[4] = y; if (z > b[5]) b[5] = z;
      });
    }
    let max = 0, cost = 0;
    const note = (d) => { if (d > max) max = d; const x = Math.max(0, d - TOL * 0.6) * 100; cost += x * x; };
    // Lengan terhadap badan, kepala, kaki.
    for (const f of this.fields) {
      const e = f.rest.clone().multiply(M.multiplyMatrices(inv, f.bone.matrixWorld).invert()).elements;
      for (const s of SIDES) {
        const p = pos[s];
        let d = 0;
        for (let n = 0; n < p.length; n += 3) {
          const x = p[n], y = p[n + 1], z = p[n + 2];
          const q = f.depth(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]);
          if (q > d) d = q;
        }
        note(d);
      }
    }
    // Lengan terhadap lengan sebelah.
    const at = (v) => V().setFromMatrixPosition(v.bone.matrixWorld).applyMatrix4(inv);
    let both = 0;
    for (const s of SIDES) {
      const o = s === 'left' ? 'right' : 'left', p = pos[o], b = box[o];
      for (const c of this.capsules[s]) {
        const A = at(c.a), B = c.b ? at(c.b) : c.tip.clone().applyMatrix4(c.a.bone.matrixWorld).applyMatrix4(inv), r = Math.max(c.r[0], c.r[1]);
        const x0 = Math.min(A.x, B.x) - r, y0 = Math.min(A.y, B.y) - r, z0 = Math.min(A.z, B.z) - r, x1 = Math.max(A.x, B.x) + r, y1 = Math.max(A.y, B.y) + r, z1 = Math.max(A.z, B.z) + r;
        if (x0 > b[3] || y0 > b[4] || z0 > b[5] || x1 < b[0] || y1 < b[1] || z1 < b[2]) continue;
        const dx = B.x - A.x, dy = B.y - A.y, dz = B.z - A.z, L = dx * dx + dy * dy + dz * dz || 1e-9;
        for (let n = 0; n < p.length; n += 3) {
          const x = p[n], y = p[n + 1], z = p[n + 2];
          if (x < x0 || x > x1 || y < y0 || y > y1 || z < z0 || z > z1) continue;
          const u = clamp(((x - A.x) * dx + (y - A.y) * dy + (z - A.z) * dz) / L, c.t0, 1);
          const ex = x - A.x - u * dx, ey = y - A.y - u * dy, ez = z - A.z - u * dz;
          const d = c.r[0] + (c.r[1] - c.r[0]) * u - Math.sqrt(ex * ex + ey * ey + ez * ez);
          if (d > both) both = d;
        }
      }
    }
    note(both);
    return { max, cost };
  }

  // Geser pergelangan (meter, sumbu model) + putar siku (derajat); arah telapak & jari tetap.
  _bend(side, [dx, dy, dz, turn], k, sync) {
    const { upper, fore, wrist } = this.arms[side], { rig } = this;
    rig.modelRoot.updateMatrixWorld(true);
    const wp = (v) => v.bone.getWorldPosition(V()), wq = (v) => v.bone.getWorldQuaternion(Q());
    const S = wp(upper), E = wp(fore), W = wp(wrist), qu = wq(upper), qf = wq(fore), qw = wq(wrist), L1 = S.distanceTo(E), L2 = E.distanceTo(W);
    const reach = W.clone().add(V(dx, dy, dz).multiplyScalar(k).applyQuaternion(rig.modelRoot.getWorldQuaternion(Q()))).sub(S);
    reach.setLength(clamp(reach.length(), Math.abs(L1 - L2) + 0.05, Math.max((L1 + L2) * 0.995, W.distanceTo(S))));
    const d = reach.length(), n = reach.clone().normalize(), n0 = W.clone().sub(S).normalize(), W2 = S.clone().add(reach);
    const a = (L1 * L1 - L2 * L2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
    const pole = E.clone().sub(S);
    pole.addScaledVector(n0, -pole.dot(n0));
    if (pole.lengthSq() < 1e-8) pole.set(0, -1, 0);
    pole.applyQuaternion(Q().setFromUnitVectors(n0, n));
    pole.addScaledVector(n, -pole.dot(n)).normalize().applyAxisAngle(n, (side === 'right' ? 1 : -1) * turn * k * THREE.MathUtils.DEG2RAD);
    const E2 = S.clone().addScaledVector(n, a).addScaledVector(pole, h);
    const swing = (from, to, q) => Q().setFromUnitVectors(from.normalize(), to.normalize()).multiply(q);
    for (const [v, q] of [[upper, swing(E.clone().sub(S), E2.clone().sub(S), qu)], [fore, swing(W.clone().sub(E), W2.clone().sub(E2), qf)], [wrist, qw]]) {
      v.bone.quaternion.copy(v.bone.parent.getWorldQuaternion(Q()).invert().multiply(q));
      v.bone.updateMatrixWorld(true);
      if (sync) rig.syncFromBone(v);
    }
  }

  // Terapkan lengkungan pada waktu k (0..1), setelah rig.blend(from, to, ease(k)).
  apply(plan, k, sync = true) {
    const a = arc(k, plan.width);
    if (a < 1e-4) return;
    for (const s of SIDES) if (plan[s].some((x) => x)) this._bend(s, plan[s], a, sync);
  }

  // Jalankan generator pencarian selama ms milidetik lalu kembalikan pose tulang persis seperti semula.
  // job = { gen, used, limit, hurry }: used = waktu yang sudah dipakai, limit = jatah seluruhnya,
  // hurry = berhenti begitu ada jalur aman. Mengembalikan true bila selesai (hasil di job.value).
  static run(rig, job, ms = Infinity) {
    const keep = rig.vars.map((v) => [v.bone, v.bone.quaternion.clone(), v.bone.position.clone()]), t0 = performance.now(), before = job.used || 0;
    try {
      while (!job.done) {
        const r = job.gen.next();
        job.used = before + performance.now() - t0;
        if (r.done) { job.done = true; job.value = r.value; }
        else if (job.used - before >= ms) break;
      }
    } finally {
      for (const [bone, q, p] of keep) { bone.quaternion.copy(q); bone.position.copy(p); }
      rig.modelRoot.updateMatrixWorld(true);
    }
    return !!job.done;
  }

  // Rencana perpindahan from -> to (hasil rig.snapshot()/targetOf()). null = jalur langsung sudah aman.
  // path(k): opsional, memasang pose di waktu k bila jalurnya bukan garis lurus (lihat flow.js).
  plan(from, to, path = null, limit = 500) {
    const job = { used: 0, limit };
    job.gen = this.search(from, to, path, job);
    PathGuard.run(this.rig, job);
    return job.value;
  }

  // Generator di balik plan(): berhenti sejenak setiap habis menguji satu pose, agar bisa dicicil antar-gambar.
  * search(from, to, path, job) {
    if (!this.ok) return null;
    const guard = this, { rig } = this;
    const pose = path || ((k) => { const e = ease(k); rig.vars.forEach((v, i) => { v.bone.quaternion.slerpQuaternions(from.q[i], to.q[i], e); v.bone.position.lerpVectors(from.p[i], to.p[i], e); }); });
    // Jalur langsung; titik uji mengikuti laju gerakan (lebih rapat di awal & akhir).
    let cost = 0;
    const inner = [], rest = [], test = (k) => { pose(k); return guard.measure(); };
    const add = (k, m) => { cost += m.cost; inner.push({ k, cost: m.cost, max: m.max }); };
    const row = [];
    for (let i = 0; i <= SAMPLES; i++) { row.push(test(i / SAMPLES)); yield; }
    const near = (i) => row[i] && row[i].max > TOL / 2;
    for (let i = 1; i <= SAMPLES; i++) {
      // Titik yang jauh dari singgungan dijarangkan; sisanya (rest) dipakai memeriksa hasil akhirnya.
      if (i < SAMPLES) { if (i % 2 === 0 || near(i - 1) || near(i) || near(i + 1)) add(i / SAMPLES, row[i]); else rest.push(i / SAMPLES); }
      if (near(i - 1) || near(i)) { const k = (i - 0.5) / SAMPLES; add(k, test(k)); yield; } // rapatkan di sekitar singgungan
    }
    // Batas di waktu k. Pose awal/akhir yang memang bersentuhan diberi kelonggaran, tapi hanya di dekat ujungnya.
    const e0 = Math.max(0, row[0].max + 0.0005 - TOL), e1 = Math.max(0, row[SAMPLES].max + 0.0005 - TOL);
    const over = (k, d) => d - TOL - Math.max(e0 * (1 - smooth(k / END)), e1 * (1 - smooth((1 - k) / END)));
    const direct = Math.max(...inner.map((x) => over(x.k, x.max)));
    if (direct <= 0) return null;
    inner.sort((a, b) => b.cost - a.cost); // yang terparah diuji dulu -> tebakan buruk cepat gugur

    // Setelah menghitung kurva, pencarian ini tetap mendapat waktu minimal MIN ms.
    const start = job.used, limit = () => Math.max(job.limit, start + MIN), size2 = (p) => SIDES.reduce((t, s) => t + (p[s][0] ** 2 + p[s][1] ** 2 + p[s][2] ** 2) * 250 + (p[s][3] / 40) ** 2, 0);
    const copy = (p) => ({ width: p.width, right: [...p.right], left: [...p.left] });
    let best = { plan: { width: 0.4, right: [0, 0, 0, 0], left: [0, 0, 0, 0] }, over: direct, cost };
    const tryPlan = function* (p) {
      let m = -1, c = size2(p) * 0.1; // lengkungan sekecil mungkin
      for (const x of inner) {
        if (c >= best.cost && (best.over <= 0 || m > 0)) return false;
        pose(x.k);
        guard.apply(p, x.k, false);
        const r = guard.measure();
        yield;
        m = Math.max(m, over(x.k, r.max)); c += r.cost;
      }
      if (c >= best.cost && !(m <= 0 && best.over > 0)) return false;
      // Sudah aman di titik utama: pastikan juga di sela-selanya. Yang ternyata menembus ikut diuji seterusnya.
      if (m <= 0) {
        for (let i = rest.length - 1; i >= 0; i--) {
          pose(rest[i]);
          guard.apply(p, rest[i], false);
          const r = guard.measure();
          yield;
          const o = over(rest[i], r.max);
          if (o > 0) { m = Math.max(m, o); c += r.cost; inner.push({ k: rest[i], cost: r.cost }); rest.splice(i, 1); }
        }
      }
      inner.sort((a, b) => b.cost - a.cost);
      if (m > 0 && c >= best.cost) return false;
      best = { plan: p, over: m, cost: c };
      return true;
    };
    // Tebakan awal: menjauh ke depan / samping / atas / bawah, atau siku diputar.
    const steps = [[0, 0, 0.05, 0], [0.05, 0, 0.02, 0], [0, 0.05, 0.02, 0], [0, -0.05, 0.02, 0], [0, 0, 0, 25], [0, 0, 0, -25], [0, 0, 0.1, 0], [0.1, 0, 0.04, 0]];
    for (const width of [0.4, 0.22, 0.08]) {
      for (const step of steps) {
        for (const sides of [['right'], ['left'], SIDES]) {
          if (best.over <= 0 || job.used - start > (limit() - start) / 2) break;
          const p = { width, right: [0, 0, 0, 0], left: [0, 0, 0, 0] };
          for (const s of sides) p[s] = step.map((x, i) => (i === 0 && s === 'right' ? -x : x));
          yield* tryPlan(p);
        }
      }
    }
    // Penghalusan acak dengan benih tetap.
    let seed = 7, size = 1;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647) * 2 - 1; };
    for (let n = 0; job.used < limit() && !(best.over <= 0 && (n >= 20 || job.hurry)); n++) {
      const p = copy(best.plan);
      p.width = clamp(p.width + rnd() * 0.08, 0.05, 0.5);
      for (const s of SIDES) {
        if (rnd() < -0.3) continue;
        for (let i = 0; i < 3; i++) p[s][i] = clamp(p[s][i] + rnd() * 0.035 * size, -0.16, 0.16);
        p[s][3] = clamp(p[s][3] + rnd() * 25 * size, -60, 60);
      }
      size = (yield* tryPlan(p)) ? Math.min(1.6, size * 1.4) : Math.max(0.2, size * 0.96);
    }
    return best.over < direct ? best.plan : null;
  }
}
