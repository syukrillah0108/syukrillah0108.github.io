// Rangka label: keterangan sendi yang dipakai saat label dibuat, terpisah dari file 3D mana pun.
//
// Angka pose hanya bermakna bersama rangkanya (nama sendi, letak & arah saat pose istirahat). Karena itu setiap label
// membawa rangkanya sendiri di meta.rangka (beberapa KB, tanpa mesh/tekstur dan tanpa nama file). Akibatnya:
//  • file 3D boleh diganti, diubah, atau dihapus — label tetap utuh dan disesuaikan ke model yang sedang dipasang;
//  • file label bisa dipindah ke proyek mana pun, atau ditukar dengan file label lain.
import * as THREE from 'three';
import { Rig } from './rig.js';

const num = (x) => (Math.abs(x) < 1e-9 ? 0 : Number(x.toPrecision(8)));
const near = (a, b) => a.every((x, i) => Math.abs(x - b[i]) < 1e-7);

// Sidik 53-bit (cyrb53): dua model dengan rangka yang sama menghasilkan id yang sama, apa pun nama filenya.
function fingerprint(str) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

// Rangka sebuah model yang baru dimuat (masih dalam pose istirahat).
// sendi: [nama, induk (indeks, -1 = akar), dipakai label?, posisi, rotasi (kuaternion), skala bila bukan 1]
export function describe(model, modelRoot) {
  const rig = new Rig(model, modelRoot), used = new Map(rig.vars.map((v) => [v.bone, v])), keep = new Set();
  for (const v of rig.vars) for (let o = v.bone; o && o !== modelRoot; o = o.parent) keep.add(o);
  const index = new Map(), sendi = [];
  modelRoot.traverse((o) => {
    if (!keep.has(o)) return;
    index.set(o, sendi.length);
    const s = o.scale.toArray();
    sendi.push([used.has(o) ? o.name : '', index.get(o.parent) ?? -1, used.has(o) ? 1 : 0, o.position.toArray().map(num), o.quaternion.toArray().map(num), ...(near(s, [1, 1, 1]) ? [] : [s.map(num)])]);
  });
  const ekspresi = rig.morphs.map((m) => m.id);
  const rough = sendi.map(([n, p, u, ...t]) => [n, p, u, t.map((x) => x.map((y) => Math.round(y * 1e4) || 0))]);
  return { id: fingerprint(JSON.stringify([rough, ekspresi])), sendi, ekspresi };
}

// Rig tanpa mesh dari sebuah rangka: cukup untuk membaca pose label, tidak perlu file 3D asalnya.
export function skeletonRig(rangka) {
  const root = new THREE.Group(), body = new THREE.Group(), nodes = [];
  root.add(body);
  for (const [name, parent, used, p, q, s] of rangka.sendi) {
    const o = used ? new THREE.Bone() : new THREE.Object3D();
    o.name = name;
    o.position.fromArray(p); o.quaternion.fromArray(q).normalize();
    if (s) o.scale.fromArray(s);
    (nodes[parent] || body).add(o);
    nodes.push(o);
  }
  const face = new THREE.Mesh();
  face.morphTargetDictionary = Object.fromEntries(rangka.ekspresi.map((n, i) => [n, i]));
  face.morphTargetInfluences = rangka.ekspresi.map(() => 0);
  body.add(face);
  root.updateMatrixWorld(true);
  return new Rig(body, root);
}

export const isRangka = (r) => !!r?.id && Array.isArray(r.sendi) && Array.isArray(r.ekspresi);

/* ---------- File label (.json) ----------
   { format: 'isyarat-label', version: 2, name, rangka: { <id>: {...} }, basePose?, entries: [{ label, category, notes, frames, meta: { rangka: <id>, ... } }] }
   Tidak memuat nama file 3D maupun pengaturan tampilan. */
export function packLabels(name, entries, base = null) {
  const rangka = {};
  const ref = (r) => { if (!isRangka(r)) return r; rangka[r.id] = r; return r.id; };
  return {
    format: 'isyarat-label', version: 2, name, exported_at: new Date().toISOString(), rangka,
    ...(base?.pose ? { basePose: { pose: base.pose, rangka: ref(base.rangka) } } : {}),
    entries: entries.map(({ id, project_id, meta, ...e }) => ({ ...e, meta: { ...meta, ...(meta?.rangka ? { rangka: ref(meta.rangka) } : {}) } })),
  };
}

// Baca file label, ekspor proyek lama (format 'isyarat-dataset'), atau larik entri polos.
export function unpackLabels(json) {
  const list = Array.isArray(json) ? json : json?.entries;
  if (!Array.isArray(list)) throw new Error('File ini bukan file label (tidak ada "entries")');
  const full = (r) => (typeof r === 'string' ? json.rangka?.[r] : r);
  const old = json.project?.model || json.model;
  const entries = list.filter((e) => String(e?.label || '').trim()).map((e) => {
    const rangka = full(e.meta?.rangka), { rangka: _, ...meta } = e.meta || {};
    if (isRangka(rangka)) meta.rangka = rangka;
    else if (!meta.model && old) meta.model = old; // file lama: rangkanya dilengkapi editor selama model itu masih ada
    return { label: String(e.label).trim(), category: e.category, notes: e.notes, frames: Array.isArray(e.frames) ? e.frames : [], meta };
  });
  const s = json.project?.settings, b = json.basePose || (s?.basePose && { pose: s.basePose, rangka: s.basePoseRangka });
  const base = b?.pose && isRangka(full(b.rangka)) ? { pose: b.pose, rangka: full(b.rangka) } : null;
  return { name: json.name || json.project?.name || 'Label impor', model: old, settings: s, entries, base };
}
