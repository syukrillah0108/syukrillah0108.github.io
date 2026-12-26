// Kain & rambut: ujung lengan baju jatuh dan bersandar di pergelangan, dasi berayun, badan jas terangkat saat lengan naik,
// dan rambut sedikit terlambat mengikuti kepala.
//
// Bukan mesin fisika. Tiap bagian hanya punya satu geseran yang ditarik pegas ke letak jatuhnya (gravitasi dikurangi
// percepatan bagian itu), lalu dibagikan ke vertex lewat morph target yang dibuat di sini. Morph itu sengaja tanpa nama,
// jadi tidak terbaca rig.js: pose, label, dan penjaga jalur lengan tidak berubah. Seperti idle.js, ini hanya TAMPILAN.
//
// Bagian dikenali dari modelnya: lengan baju = kain apa pun yang menutupi pergelangan; yang lain dari nama mesh
// ("Jas_…", "Dasi_…", "Rambut…"). Bagian yang tidak ada di model dilewati.
import * as THREE from 'three';

const G = 9.8;
const LENGAN = { sandar: [0.32, 0.7], merosot: 0.012, sela: 0.002 }; // miring (sin) saat kain mulai jatuh .. bersandar penuh; turun ke siku saat tegak (m); jarak ke kulit (m)
const DASI = { panjang: 0.2, samping: 0.008, maju: 0.35 };     // panjang ayun, geseran terbesar ke samping (m); maju mengikuti lengkung dada
const JAS = { naik: 0.016 };                                   // ujung bawah jas terangkat saat lengan mendatar (m)
const RAMBUT = { ayun: 0.03, maks: 0.005 };                    // geseran per 1 g ke samping, geseran terbesar (m)
const PEGAS = { lengan: [13, 0.55], dasi: [7, 0.3], jas: [8, 1], rambut: [15, 0.4] }; // [kekakuan (rad/dtk), redaman]
const SEKTOR = 16; // arah di sekeliling pergelangan

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const _p = V(), _g = V(), _t = V(), _q = new THREE.Quaternion(), _s = V(), _m = new THREE.Matrix4();
const smooth = (x, lo, hi) => { const k = Math.min(1, Math.max(0, (x - lo) / (hi - lo))); return k * k * (3 - 2 * k); };

// Geseran (meter, menurut sumbu model saat istirahat) yang mengikuti pegas.
class Geser {
  constructor([w, redam]) { Object.assign(this, { w, redam, x: V(), v: V(), sasaran: [] }); }

  maju(tuju, dt) {
    for (let sisa = dt; sisa > 1e-6;) {
      const h = Math.min(sisa, 1 / 90);
      this.v.addScaledVector(_s.subVectors(tuju, this.x), this.w * this.w * h).multiplyScalar(Math.exp(-2 * this.redam * this.w * h));
      this.x.addScaledVector(this.v, h);
      sisa -= h;
    }
  }

  // Tambahkan ke mesh: vertex i bergeser bobot[i] x geseran ini. balik: matriks sumbu model -> ruang geometri mesh.
  tambah(mesh, bobot, balik, sumbu = [0, 1, 2]) {
    if (!bobot.some((k) => k > 0)) return;
    const { geometry } = mesh, daftar = (geometry.morphAttributes.position ||= []);
    geometry.morphTargetsRelative = true;
    mesh.morphTargetInfluences ||= [];
    for (const s of sumbu) {
      const arah = V().setComponent(s, 1).applyMatrix4(_m.copy(balik).setPosition(0, 0, 0)), isi = new Float32Array(bobot.length * 3);
      bobot.forEach((k, i) => { isi[3 * i] = k * arah.x; isi[3 * i + 1] = k * arah.y; isi[3 * i + 2] = k * arah.z; });
      this.sasaran.push([mesh.morphTargetInfluences, daftar.length, s]);
      daftar.push(new THREE.BufferAttribute(isi, 3));
      mesh.morphTargetInfluences.push(0);
    }
  }

  pasang() { for (const [nilai, i, s] of this.sasaran) nilai[i] = this.x.getComponent(s); }
}

// Gravitasi yang dirasakan sebuah titik di tulang v, menurut sumbu model saat istirahat. Diam & tegak = (0, -1, 0).
class Rasa {
  constructor(v, titik = V(), kuat = 0.6) { Object.assign(this, { v, titik, kuat, a: V(), kec: null, lama: V() }); }

  baca(dt) {
    const { bone, restWQ } = this.v;
    _p.copy(this.titik).applyMatrix4(bone.matrixWorld);
    if (dt > 1e-4) {
      const kec = _t.subVectors(_p, this.lama).divideScalar(dt);
      if (this.kec) {
        const a = _s.subVectors(kec, this.kec).divideScalar(dt).clampLength(0, 1.5 * G);
        this.a.lerp(a, 1 - Math.exp(-dt * 25));
        this.kec.copy(kec);
      } else if (this.siap) this.kec = kec.clone();
      this.siap = true;
      this.lama.copy(_p);
    }
    bone.matrixWorld.decompose(_p, _q, _s);
    return _g.set(0, -1, 0).addScaledVector(this.a, -this.kuat / G).applyQuaternion(_q.invert()).applyQuaternion(restWQ);
  }
}

export class Kain {
  // rig: Rig model yang sedang tampil; bagian: { hands, spine, head } (sendi yang sudah dikenali Idle)
  constructor(rig, { hands, spine, head }) {
    this.rig = rig;
    this.gerak = []; // (dt) => void
    rig.modelRoot.updateMatrixWorld(true);
    const kulit = [], kain = [], rambut = [];
    rig.model.traverse((o) => {
      if (!o.isMesh) return;
      if (/rambut|hair/i.test(o.name)) { if (head && !o.isSkinnedMesh) rambut.push(o); }
      else if (o.isSkinnedMesh) (o.morphTargetDictionary ? kulit : kain).push(this._baca(o));
    });
    const jas = kain.filter((x) => /^jas/i.test(x.mesh.name)), dasi = kain.filter((x) => /^dasi/i.test(x.mesh.name));
    for (const tangan of hands) this._lengan(tangan, kulit, kain);
    if (jas.length && spine.length) this._jas(jas, spine, hands);
    if (dasi.length && spine.length) this._dasi(dasi, spine.at(-1));
    for (const mesh of rambut) this._rambut(mesh, head, kulit);
  }

  // Letak semua vertex mesh berkulit saat istirahat (meter, ruang model) dan bobot tulangnya.
  _baca(mesh) {
    const { position: pos, skinIndex, skinWeight } = mesh.geometry.attributes, { bones, boneInverses } = mesh.skeleton;
    const j = bones.findIndex((b) => this.rig.vars.some((v) => v.bone === b)), v = this.rig.vars.find((x) => x.bone === bones[j]);
    const maju = this._istirahat(v).multiply(boneInverses[j]).multiply(mesh.bindMatrix), titik = [];
    for (let i = 0; i < pos.count; i++) titik.push(V().fromBufferAttribute(pos, i).applyMatrix4(maju));
    // Jumlah bobot vertex i pada tulang yang memenuhi syarat.
    const bobot = (syarat) => {
      const ya = bones.map(syarat);
      return titik.map((_, i) => { let n = 0; for (let k = 0; k < 4; k++) if (ya[skinIndex.getComponent(i, k)]) n += skinWeight.getComponent(i, k); return n; });
    };
    return { mesh, titik, bobot, balik: maju.clone().invert() };
  }

  _istirahat(v) { const s = 0.01 / v.posUnit; return new THREE.Matrix4().compose(v.restWP, v.restWQ, V(s, s, s)); }

  _lengan(tangan, kulit, kain) {
    const bawah = tangan.parentVar;
    if (!bawah) return;
    const pangkal = bawah.restWP, sumbu = tangan.restWP.clone().sub(pangkal), L = sumbu.length();
    sumbu.divideScalar(L);
    const e1 = V(0, 1, 0).addScaledVector(sumbu, -sumbu.y).normalize(), e2 = V().crossVectors(sumbu, e1);
    const diLengan = (b) => { for (let o = b; o; o = o.parent) if (o === bawah.bone) return true; return false; };
    // [letak sepanjang lengan (0 siku .. 1 pergelangan), jarak dari sumbu, arah keliling]
    const ukur = (p) => { const d = _p.subVectors(p, pangkal), t = d.dot(sumbu), a = d.dot(e1), b = d.dot(e2); return [t / L, Math.hypot(a, b), Math.atan2(b, a)]; };
    const sektor = (a) => ((Math.round((a / (2 * Math.PI)) * SEKTOR) % SEKTOR) + SEKTOR) % SEKTOR;

    const baju = kain.map((x) => ({ ...x, w: x.bobot(diLengan) }));
    let ujung = 0;
    for (const { titik, w } of baju) titik.forEach((p, i) => { if (w[i] > 0.5) ujung = Math.max(ujung, ukur(p)[0]); });
    if (ujung < 0.8) return; // lengan pendek

    // Titik uji: tepi dalam lubang di dua cincin (ujung & 3 cm ke dalam, satu titik per arah) dan kulit di dalamnya.
    const cincin = [[ujung - 0.04, Infinity], [ujung - 0.15, ujung - 0.08]].map(([dari, sampai]) => {
      const c = Array(SEKTOR).fill(null);
      for (const { mesh, titik, w } of baju) titik.forEach((p, i) => { if (w[i] > 0.5) { const [t, r, a] = ukur(p), k = sektor(a); if (t > dari && t < sampai && !(c[k]?.r <= r)) c[k] = { mesh, i, r, t }; } });
      return c;
    });
    if (cincin.some((c) => c.some((x) => !x))) return; // bukan bentuk lengan baju yang dikenal
    const dalam = [];
    for (const x of kulit) { const w = x.bobot(diLengan); x.titik.forEach((p, i) => { if (w[i] > 0.5) { const [t] = ukur(p); if (t > ujung - 0.17 && t < ujung + 0.02) dalam.push({ mesh: x.mesh, i, u: V(), celah: 0 }); } }); }

    // Celah tiap titik kulit ke tepi lubang pada pose sekarang: pergelangan yang ditekuk atau diputar mengubahnya.
    const istirahat = this._istirahat(bawah), kini = new THREE.Matrix4(), titik = V();
    const letak = ({ mesh, i }) => ukur(mesh.applyBoneTransform(i, titik.fromBufferAttribute(mesh.geometry.attributes.position, i)).applyMatrix4(mesh.matrixWorld).applyMatrix4(kini));
    const perbarui = () => {
      kini.copy(bawah.bone.matrixWorld).invert().premultiply(istirahat);
      for (const c of cincin) for (const x of c) [x.t, x.r] = letak(x);
      for (const q of dalam) {
        const [t, r, a] = letak(q), x = ((a / (2 * Math.PI)) * SEKTOR + SEKTOR) % SEKTOR, i = Math.floor(x) % SEKTOR, n = (i + 1) % SEKTOR, f = x - Math.floor(x);
        const [r0, r1] = cincin.map((c) => c[i].r + (c[n].r - c[i].r) * f), t0 = cincin[0][i].t, t1 = cincin[1][i].t;
        q.celah = r1 + (r0 - r1) * Math.min(1, Math.max(0, (t - t1) / (t0 - t1 || 1))) - r - LENGAN.sela;
        q.u.set(0, 0, 0).addScaledVector(e1, Math.cos(a)).addScaledVector(e2, Math.sin(a));
      }
    };
    // Sejauh mana lubang bisa bergeser ke suatu arah (dari letak `asal`) sampai tepinya menyentuh pergelangan.
    const jauh = (arah, asal) => {
      let s = 0.025;
      for (const { u, celah } of dalam) { const c = -arah.dot(u); if (c > 0.02) s = Math.min(s, Math.max(0, celah + asal.dot(u)) / c); }
      return s;
    };

    const geser = new Geser(PEGAS.lengan), rasa = new Rasa(bawah, tangan.restP.clone()), tuju = V(), jatuh = V(), nol = V(), lawan = V();
    for (const { mesh, titik: isi, w, balik } of baju) geser.tambah(mesh, isi.map((p, i) => (w[i] > 0.01 ? w[i] * Math.min(1, Math.max(0, (ukur(p)[0] - 0.05) / (ujung - 0.2))) ** 1.3 : 0)), balik);
    this.gerak.push((dt) => {
      const g = rasa.baca(dt), naik = -g.dot(sumbu);
      jatuh.copy(g).addScaledVector(sumbu, naik); // bagian yang tegak lurus lengan
      const miring = jatuh.length();
      if (miring > 1e-4) jatuh.divideScalar(miring);
      perbarui();
      tuju.set(0, 0, 0);
      for (const e of [e1, e2]) lawan.addScaledVector(e, (jauh(e, nol) - jauh(tuju.copy(e).negate(), nol)) / 2); // tangan di tengah lubang
      tuju.copy(lawan).addScaledVector(jatuh, jauh(jatuh, lawan) * smooth(miring, ...LENGAN.sandar));
      lawan.set(0, 0, 0);
      tuju.addScaledVector(sumbu, -LENGAN.merosot * smooth(naik, 0.1, 0.9));
      geser.maju(tuju, dt);
      // Tepi lubang tidak menembus pergelangan.
      const { x, v } = geser;
      for (let n = 0; n < 4; n++) {
        for (const { u, celah } of dalam) {
          const masuk = -celah - x.dot(u);
          if (masuk <= 0) continue;
          x.addScaledVector(u, masuk);
          const laju = v.dot(u);
          if (laju < 0) v.addScaledVector(u, -laju);
        }
      }
      geser.pasang();
    });
    (this.lengan ||= []).push({ geser, tangan, dalam });
  }

  // Lengan yang diangkat menarik badan jas ke atas, paling terasa di ujung bawah pada sisi itu.
  _jas(jas, spine, hands) {
    const badan = new Set(spine.map((v) => v.bone)), atas = spine.at(-1).restWP.y + 0.15;
    let bawah = Infinity;
    for (const { titik } of jas) for (const p of titik) bawah = Math.min(bawah, p.y);
    const lengan = hands.map((h) => h.parentVar?.parentVar).filter(Boolean), diLengan = (b) => { for (let o = b; o && !badan.has(o); o = o.parent) if (lengan.some((v) => v.bone === o)) return true; return false; };
    for (const v of lengan) {
      const siku = v.childVars[0], sisi = Math.sign(v.restWP.x), geser = new Geser(PEGAS.jas), tuju = V();
      for (const { mesh, titik, bobot, balik } of jas) {
        const w = bobot(diLengan);
        geser.tambah(mesh, titik.map((p, i) => (1 - w[i]) * smooth(p.y, atas, bawah + 0.05) * smooth(sisi * p.x, -0.12, 0.12)), balik, [1]);
      }
      this.gerak.push((dt) => {
        const a = _p.setFromMatrixPosition(v.bone.matrixWorld), b = _t.setFromMatrixPosition(siku.bone.matrixWorld);
        tuju.set(0, JAS.naik * smooth((b.y - a.y) / a.distanceTo(b), -0.85, 0), 0);
        geser.maju(tuju, dt);
        geser.pasang();
      });
    }
  }

  // Simpul dasi diam, bagian yang terlihat berayun ke samping, dan yang terjepit kerah jas diam lagi.
  _dasi(dasi, dada) {
    let atas = -Infinity, bawah = Infinity;
    for (const { titik } of dasi) for (const p of titik) { atas = Math.max(atas, p.y); bawah = Math.min(bawah, p.y); }
    const geser = new Geser(PEGAS.dasi), rasa = new Rasa(dada, V(), 0.8), tuju = V();
    for (const { mesh, titik, balik } of dasi) {
      geser.tambah(mesh, titik.map((p) => { const u = (atas - p.y) / (atas - bawah); return smooth(u, 0.08, 0.45) * (1 - smooth(u, 0.45, 0.75)); }), balik, [0, 2]);
    }
    this.gerak.push((dt) => {
      const g = rasa.baca(dt);
      tuju.set(THREE.MathUtils.clamp(DASI.panjang * g.x, -DASI.samping, DASI.samping), 0, 0);
      geser.maju(tuju, dt);
      geser.x.x = THREE.MathUtils.clamp(geser.x.x, -DASI.samping, DASI.samping);
      geser.x.z = DASI.maju * Math.abs(geser.x.x);
      geser.pasang();
    });
  }

  // Makin jauh dari kulit kepala, makin bebas bergerak; akarnya diam.
  _rambut(mesh, head, kulit) {
    const maju = this._istirahat(head).multiply(_m.copy(head.bone.matrixWorld).invert().multiply(mesh.matrixWorld)), pos = mesh.geometry.attributes.position;
    const titik = Array.from({ length: pos.count }, (_, i) => V().fromBufferAttribute(pos, i).applyMatrix4(maju));
    const kotak = new THREE.Box3().setFromPoints(titik), pusat = kotak.getCenter(V()); pusat.y = kotak.min.y + 0.3 * (kotak.max.y - kotak.min.y);
    const petak = (p) => { const d = _p.subVectors(p, pusat), r = d.length(); return [`${Math.round((Math.atan2(d.x, d.z) * 12) / Math.PI)}/${Math.round((Math.asin(d.y / r) * 12) / Math.PI)}`, r]; };
    const kepala = new Map();
    for (const x of kulit) for (const p of x.titik) if (p.y > kotak.min.y - 0.02) { const [k, r] = petak(p); if (r < 0.2) kepala.set(k, Math.max(kepala.get(k) || 0, r)); }
    const geser = new Geser(PEGAS.rambut), rasa = new Rasa(head, V(0, 0.12, 0).applyQuaternion(head.restWQ.clone().invert()), 0.8), tuju = V();
    geser.tambah(mesh, titik.map((p) => { const [k, r] = petak(p); return kepala.has(k) ? smooth(r - kepala.get(k), 0.004, 0.035) : 0; }), maju.clone().invert());
    this.gerak.push((dt) => {
      const g = rasa.baca(dt);
      tuju.set(g.x, 0.6 * (g.y + 1), g.z).multiplyScalar(RAMBUT.ayun).clampLength(0, RAMBUT.maks);
      geser.maju(tuju, dt);
      geser.x.clampLength(0, RAMBUT.maks);
      geser.pasang();
    });
  }

  // Dipanggil sesudah semua gerakan tulang dipasang dan sebelum menggambar.
  apply(dt) {
    this.rig.modelRoot.updateMatrixWorld(true);
    for (const f of this.gerak) f(dt);
  }
}
