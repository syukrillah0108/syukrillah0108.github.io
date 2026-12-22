// Ekstraksi variabel pose dari model 3D + penerapan/pembacaan pose.
//
// Optimasi ekstraksi (berlaku untuk GLB apa pun):
//  1. Hitung berapa vertex yang benar-benar dipengaruhi tiap tulang (skin weight > 0.01).
//  2. Tulang tanpa pengaruh (hanya "pembungkus"/root), tulang helper bertanda "unused"/"end"/"nub",
//     dan tulang dengan pengaruh sangat kecil dibuang -> panel hanya berisi sendi yang bermakna.
//  3. Nilai disimpan sebagai DELTA terhadap pose istirahat (rest pose): 0 = pose awal,
//     rotasi dalam derajat (Euler XYZ lokal), posisi dalam cm (setara dunia, di sumbu lokal induk).
//  4. Morph target / blendshape (ekspresi wajah) ikut diekstrak bila ada.
import * as THREE from 'three';

const DEG = THREE.MathUtils.DEG2RAD;
const _e = new THREE.Euler();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();

const WORDS = {
  left: 'kiri', right: 'kanan', finger: 'jari', fingers: 'jari', thumb: 'jempol', index: 'telunjuk',
  middle: 'tengah', ring: 'manis', pinky: 'kelingking', little: 'kelingking', hand: 'tangan', wrist: 'pergelangan',
  forearm: 'lengan bawah', upperarm: 'lengan atas', arm: 'lengan', shoulder: 'bahu', clavicle: 'selangka', elbow: 'siku',
  head: 'kepala', neck: 'leher', jaw: 'rahang', eye: 'mata', eyeball: 'bola mata', eyelids: 'kelopak mata', eyelid: 'kelopak mata',
  lip: 'bibir', nose: 'hidung', nostril: 'lubang hidung', cheek: 'pipi', eyebrow: 'alis', brow: 'alis', tongue: 'lidah', chin: 'dagu',
  spine: 'tulang belakang', chest: 'dada', pelvis: 'panggul', hips: 'pinggul', hip: 'pinggul', leg: 'kaki', upleg: 'paha',
  thigh: 'paha', knee: 'lutut', ankle: 'pergelangan kaki', foot: 'telapak kaki', toes: 'jari kaki', toe: 'jari kaki',
  lower: 'bawah', upper: 'atas', corner: 'sudut', root: 'akar',
};

const GROUPS = [
  ['jari-kanan', 'Jari Tangan Kanan', true],
  ['tangan-kanan', 'Tangan & Lengan Kanan', true],
  ['jari-kiri', 'Jari Tangan Kiri', true],
  ['tangan-kiri', 'Tangan & Lengan Kiri', true],
  ['kepala', 'Kepala & Wajah', false],
  ['ekspresi', 'Ekspresi (Morph)', false],
  ['badan', 'Badan', false],
  ['kaki', 'Kaki', false],
  ['lain', 'Lainnya', false],
];
export const GROUP_INFO = Object.fromEntries(GROUPS.map(([id, label, open], i) => [id, { id, label, open, order: i }]));

const splitWords = (name) => name
  .replace(/^mixamorig[:_]?/i, '')
  .replace(/([a-z])([A-Z])/g, '$1 $2')
  .replace(/[_.\-:]+/g, ' ')
  .replace(/\s\d+$/, '')               // akhiran indeks dari exporter (mis. "_97")
  .replace(/\s+item\s.*$/i, '')
  .replace(/\s+/g, ' ')
  .trim();

export function cleanName(name) {
  return splitWords(name).toLowerCase();
}

// "arm right finger 1a" -> "Jari 1a kanan", "head eyebrow left 2" -> "Alis 2 kiri".
export function humanLabel(name) {
  let words = cleanName(name).split(' ');
  const side = words.find((w) => w === 'left' || w === 'right');
  words = words.filter((w) => w !== side);
  if (words.length > 1 && ['arm', 'head', 'leg'].includes(words[0])) words.shift();
  if (side) words.push(side);
  const t = words.map((w) => WORDS[w] || w).join(' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function sideOf(n) {
  if (/\b(left|kiri)\b|^l\b|\bl$/.test(n)) return 'kiri';
  if (/\b(right|kanan)\b|^r\b|\br$/.test(n)) return 'kanan';
  return '';
}

export function classify(name) {
  const n = cleanName(name);
  const side = sideOf(n);
  if (/finger|thumb|index|middle|ring|pinky|little|jari/.test(n) && !/toe|foot/.test(n) && side) return `jari-${side}`;
  if (/hand|wrist|arm|shoulder|elbow|clavicle|collar/.test(n) && side) return `tangan-${side}`;
  if (/head|neck|jaw|eye|lip|nose|nostril|cheek|brow|tongue|chin|mouth|teeth|\bears?\b/.test(n)) return 'kepala';
  if (/spine|chest|pelvis|\bhips?\b|torso|abdomen|belly|waist/.test(n)) return 'badan';
  if (/leg|thigh|knee|ankle|foot|toe|calf|shin/.test(n)) return 'kaki';
  return 'lain';
}

function weightCounts(model) {
  const counts = new Map();
  model.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const si = o.geometry.attributes.skinIndex, sw = o.geometry.attributes.skinWeight;
    if (!si || !sw) return;
    const bones = o.skeleton.bones;
    for (let i = 0; i < si.count; i++) {
      for (let k = 0; k < si.itemSize; k++) {
        if (sw.getComponent(i, k) > 0.01) {
          const b = bones[si.getComponent(i, k)];
          if (b) counts.set(b, (counts.get(b) || 0) + 1);
        }
      }
    }
  });
  return counts;
}

export class Rig {
  constructor(model, modelRoot, { showAll = false, minVerts = 3 } = {}) {
    this.model = model;
    this.modelRoot = modelRoot;
    model.updateMatrixWorld(true);

    const counts = weightCounts(model);
    const allBones = [];
    model.traverse((o) => { if (o.isBone) allBones.push(o); });
    const descWeight = new Map();
    const dw = (b) => {
      let s = counts.get(b) || 0;
      for (const c of b.children) s += dw(c);
      descWeight.set(b, s);
      return s;
    };
    for (const b of allBones) if (!b.parent?.isBone) dw(b);

    let picked;
    if (allBones.length && counts.size) {
      const helper = /\bunused\b|\bnub\b|\bend$|_end$|\bik\b|\bpole\b|\bctrl\b/i;
      picked = allBones.filter((b) => showAll
        ? descWeight.get(b) > 0
        : (counts.get(b) || 0) >= minVerts && !helper.test(b.name.replace(/_/g, ' ')));
    } else if (allBones.length) {
      picked = allBones;
    } else {
      // Model tanpa rig: gunakan node yang memiliki mesh sebagai variabel (rigid).
      picked = [];
      model.traverse((o) => { if (o !== model && !o.isMesh && o.children.some((c) => c.isMesh)) picked.push(o); });
    }

    this.vars = picked.map((bone) => {
      const ps = bone.parent ? bone.parent.getWorldScale(_v).x : 1;
      return {
        id: bone.name,
        label: humanLabel(bone.name),
        original: bone.name,
        group: classify(bone.name),
        bone,
        weight: counts.get(bone) || 0,
        restQ: bone.quaternion.clone(),
        restP: bone.position.clone(),
        posUnit: 0.01 / (ps || 1), // 1 cm (dunia) dalam satuan lokal induk
        rot: [0, 0, 0],
        pos: [0, 0, 0],
      };
    });
    this.byId = new Map(this.vars.map((v) => [v.id, v]));
    const set = new Set(picked);
    // Induk variabel terdekat — untuk menggambar garis kerangka & rantai IK.
    for (const v of this.vars) {
      let p = v.bone.parent;
      while (p && !set.has(p)) p = p.parent;
      v.parentVar = p ? this.vars.find((x) => x.bone === p) : null;
    }
    for (const v of this.vars) v.childVars = this.vars.filter((c) => c.parentVar === v);

    // Orientasi dunia saat rest (dalam ruang modelRoot) — untuk fitur cermin kiri/kanan.
    const rootQi = modelRoot.getWorldQuaternion(new THREE.Quaternion()).invert();
    for (const v of this.vars) {
      v.restWQ = rootQi.clone().multiply(v.bone.getWorldQuaternion(new THREE.Quaternion()));
      v.restWP = modelRoot.worldToLocal(v.bone.getWorldPosition(new THREE.Vector3()));
      let d = 0;
      for (let p = v.bone.parent; p; p = p.parent) d++;
      v.depth = d;
    }

    // Morph target (blendshape).
    const morphMap = new Map();
    model.traverse((o) => {
      if (!o.isMesh || !o.morphTargetDictionary) return;
      for (const [name, index] of Object.entries(o.morphTargetDictionary)) {
        if (!morphMap.has(name)) morphMap.set(name, { id: name, label: name, group: 'ekspresi', targets: [], value: 0 });
        morphMap.get(name).targets.push({ mesh: o, index });
      }
    });
    this.morphs = [...morphMap.values()];
    this.morphById = morphMap;
  }

  /* ----- akses nilai ----- */
  apply(v) {
    _e.set(v.rot[0] * DEG, v.rot[1] * DEG, v.rot[2] * DEG, 'XYZ');
    v.bone.quaternion.copy(v.restQ).multiply(_q.setFromEuler(_e));
    v.bone.position.set(
      v.restP.x + v.pos[0] * v.posUnit,
      v.restP.y + v.pos[1] * v.posUnit,
      v.restP.z + v.pos[2] * v.posUnit,
    );
  }

  setValue(id, kind, axis, value) {
    const v = this.byId.get(id);
    if (!v) return;
    v[kind][axis] = value;
    this.apply(v);
  }

  setMorph(id, value) {
    const m = this.morphById.get(id);
    if (!m) return;
    m.value = value;
    for (const t of m.targets) t.mesh.morphTargetInfluences[t.index] = value;
  }

  // Baca balik nilai dari tulang setelah diubah gizmo / IK / interpolasi.
  syncFromBone(v) {
    _q.copy(v.restQ).invert().multiply(v.bone.quaternion);
    _e.setFromQuaternion(_q, 'XYZ');
    v.rot[0] = _e.x / DEG; v.rot[1] = _e.y / DEG; v.rot[2] = _e.z / DEG;
    v.pos[0] = (v.bone.position.x - v.restP.x) / v.posUnit;
    v.pos[1] = (v.bone.position.y - v.restP.y) / v.posUnit;
    v.pos[2] = (v.bone.position.z - v.restP.z) / v.posUnit;
  }

  isChanged(v) {
    return v.rot.some((x) => Math.abs(x) > 0.05) || v.pos.some((x) => Math.abs(x) > 0.005);
  }

  /* ----- pose utuh ----- */
  getPose() {
    const r = (x) => Math.round(x * 100) / 100;
    const bones = {};
    for (const v of this.vars) {
      if (!this.isChanged(v)) continue;
      const e = { rot: v.rot.map(r) };
      if (v.pos.some((x) => Math.abs(x) > 0.005)) e.pos = v.pos.map(r);
      bones[v.id] = e;
    }
    const morphs = {};
    for (const m of this.morphs) if (m.value > 0.001) morphs[m.id] = Math.round(m.value * 1000) / 1000;
    return { bones, morphs };
  }

  setPose(pose) {
    const bones = pose?.bones || {};
    for (const v of this.vars) {
      const e = bones[v.id];
      v.rot = e?.rot ? [...e.rot] : [0, 0, 0];
      v.pos = e?.pos ? [...e.pos] : [0, 0, 0];
      this.apply(v);
    }
    for (const m of this.morphs) this.setMorph(m.id, pose?.morphs?.[m.id] || 0);
  }

  reset() { this.setPose(null); }

  // Cerminkan pose dari satu sisi ke sisi lain secara geometris (tidak bergantung arah sumbu lokal rig).
  // Mengembalikan jumlah sendi yang dicerminkan.
  mirror(fromSide) {
    const toSide = fromSide === 'right' ? 'left' : 'right';
    const rx = new RegExp(`\\b${fromSide}\\b`);
    const byClean = new Map(this.vars.map((v) => [cleanName(v.id), v]));
    const pairs = [];
    for (const v of this.vars) {
      const cn = cleanName(v.id);
      if (!rx.test(cn)) continue;
      const t = byClean.get(cn.replace(rx, toSide));
      if (t && t !== v) pairs.push([v, t]);
    }
    pairs.sort((a, b) => a[1].depth - b[1].depth);
    const rootQ = this.modelRoot.getWorldQuaternion(new THREE.Quaternion());
    const rootQi = rootQ.clone().invert();
    for (const [s, t] of pairs) {
      const ws = rootQi.clone().multiply(s.bone.getWorldQuaternion(new THREE.Quaternion()));
      const d = ws.multiply(s.restWQ.clone().invert());
      const dm = new THREE.Quaternion(d.x, -d.y, -d.z, d.w); // refleksi terhadap bidang YZ
      const wt = rootQ.clone().multiply(dm.multiply(t.restWQ));
      const pw = t.bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
      t.bone.quaternion.copy(pw.multiply(wt));
      t.bone.updateMatrixWorld(true);
      this.syncFromBone(t);
    }
    return pairs.length;
  }

  // Snapshot transform lokal saat ini (untuk interpolasi).
  snapshot() {
    return {
      q: this.vars.map((v) => v.bone.quaternion.clone()),
      p: this.vars.map((v) => v.bone.position.clone()),
      m: this.morphs.map((m) => m.value),
    };
  }

  // Target transform lokal dari sebuah pose.
  targetOf(pose) {
    const bones = pose?.bones || {};
    return {
      q: this.vars.map((v) => {
        const r = bones[v.id]?.rot || [0, 0, 0];
        _e.set(r[0] * DEG, r[1] * DEG, r[2] * DEG, 'XYZ');
        return v.restQ.clone().multiply(new THREE.Quaternion().setFromEuler(_e));
      }),
      p: this.vars.map((v) => {
        const p = bones[v.id]?.pos || [0, 0, 0];
        return v.restP.clone().add(new THREE.Vector3(p[0], p[1], p[2]).multiplyScalar(v.posUnit));
      }),
      m: this.morphs.map((m) => pose?.morphs?.[m.id] || 0),
    };
  }

  // Interpolasi a -> b sebesar t (slerp untuk rotasi) lalu sinkronkan nilai variabel.
  blend(a, b, t) {
    this.vars.forEach((v, i) => {
      v.bone.quaternion.slerpQuaternions(a.q[i], b.q[i], t);
      v.bone.position.lerpVectors(a.p[i], b.p[i], t);
      this.syncFromBone(v);
    });
    this.morphs.forEach((m, i) => this.setMorph(m.id, a.m[i] + (b.m[i] - a.m[i]) * t));
  }

  // Koordinat 3D tiap sendi (meter, ruang model ternormalisasi: kaki di y=0, menghadap +Z).
  keypoints() {
    this.modelRoot.updateMatrixWorld(true);
    const out = {};
    for (const v of this.vars) {
      v.bone.getWorldPosition(_v);
      this.modelRoot.worldToLocal(_v);
      out[v.id] = [_v.x, _v.y, _v.z].map((x) => Math.round(x * 10000) / 10000);
    }
    return out;
  }

  // Deskripsi variabel untuk metadata dataset.
  schema() {
    return {
      bones: this.vars.map((v) => ({ id: v.id, label: v.label, group: v.group, parent: v.parentVar?.id || null })),
      morphs: this.morphs.map((m) => m.id),
      units: { rot: 'derajat (Euler XYZ lokal, delta dari rest pose)', pos: 'cm (delta, sumbu lokal induk)', keypoints: 'meter (ruang model, tinggi 1.7)' },
    };
  }
}
