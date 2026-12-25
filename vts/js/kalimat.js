// Ucapan -> daftar gerakan. Tidak semua kata digerakkan: kata tugas dilewati dan imbuhan dilepas (lihat kamus.json).
// Bila berkas labelnya punya isyarat imbuhan (SIBI), imbuhan yang dilepas ikut diperagakan: membacakan -> me- baca -kan.

export const rapikan = (s) => String(s).toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

const TANYA = new Set(['apa', 'siapa', 'kapan', 'kenapa', 'mengapa', 'bagaimana', 'berapa', 'di mana', 'ke mana', 'apa kabar', 'lagi ngapain', 'apakah', 'akankah', 'dapatkah', 'benarkah']);
const FRASA = 4; // panjang frasa terbesar (kata)

export class Kamus {
  // entri: isi "entries" berkas label; kamus: isi kamus.json
  constructor(entri, kamus) {
    this.label = new Map();
    this.imbuhan = new Map(); // "me-", "-kan", ... dari label "Awalan me", "Akhiran kan", "Partikel lah"
    for (const e of entri) {
      if (!e.frames?.length) continue;
      const l = rapikan(e.label), [, jenis, isi] = l.match(/^(awalan|akhiran|partikel) (\S+)$/) || [];
      if (jenis) this.imbuhan.set(jenis === 'awalan' ? `${isi}-` : `-${isi}`, e);
      else this.label.set(l, e);
    }
    if (this.imbuhan.has('-pun')) this.label.set('pun', this.imbuhan.get('-pun')); // biasanya ditulis terpisah
    this.akhiran = [...new Set([...AKHIR, ...[...this.imbuhan.keys()].filter((k) => k[0] === '-').map((k) => k.slice(1))])];
    this.lewati = new Set(kamus.lewati);
    this.utuh = new Set(kamus.jangan_potong);
    this.samakan = new Map(Object.entries(kamus.samakan));
    // Awal frasa ("selamat" dari "selamat pagi"): jangan diputuskan sebelum kata berikutnya terdengar.
    this.awalFrasa = new Set();
    for (const l of [...this.label.keys(), ...[...this.samakan.keys()].filter((s) => this.cari(s))]) {
      const k = l.split(' ');
      for (let n = 1; n < k.length; n++) this.awalFrasa.add(k.slice(0, n).join(' '));
    }
  }

  cari(teks) {
    return this.label.get(teks) || this.label.get(this.samakan.get(teks));
  }

  // "membuka" -> buka, "teman-teman" -> teman. Hanya diterima bila hasilnya memang punya label.
  // Hasil: daftar entri menurut urutan peragaan (awalan, kata dasar, akhiran), atau undefined.
  cariDasar(kata) {
    if (this.utuh.has(kata)) return undefined;
    const [a, b] = kata.split('-');
    if (b && a === b) { const e = this.cari(a); return e ? [e] : this.cariDasar(a); }
    for (const [akar, { awal, akhir }] of dasar(kata, this.akhiran)) {
      const e = this.cari(akar);
      if (e) return [...awal.map((x) => this.imbuhan.get(`${x}-`)), e, ...akhir.map((x) => this.imbuhan.get(`-${x}`))].filter(Boolean);
    }
    return undefined;
  }

  // Ubah kata mulai indeks `dari` menjadi token. selesai=false: kalimat masih berjalan, jadi frasa yang mungkin
  // belum lengkap ditunda. Mengembalikan { token, sampai } (sampai = indeks kata yang belum diambil).
  urai(kata, dari, sampai, selesai) {
    const token = [];
    let i = dari;
    while (i < sampai) {
      if (!selesai && this.awalFrasa.has(kata.slice(i, sampai).join(' '))) break;
      let n = Math.min(FRASA, sampai - i), entry;
      for (; n >= 1; n--) if ((entry = this.cari(kata.slice(i, i + n).join(' ')))) break;
      n = Math.max(1, n);
      const teks = kata.slice(i, i + n).join(' '), t = { kind: 'word', text: teks, kata: i, banyak: n };
      const tanya = TANYA.has(teks) || TANYA.has(this.samakan.get(teks)) || (teks.endsWith('kah') && !!this.cari(teks.slice(0, -3))); // bisakah, maukah
      if (entry) token.push({ ...t, entry, tanya });
      else if (this.lewati.has(teks)) { if (tanya) token.push({ ...t, tanya, lewati: true }); }
      else if (/^\d+$/.test(teks) && [...teks].every((d) => this.label.has(d))) for (const d of teks) token.push({ ...t, text: d, entry: this.label.get(d) });
      else if (teks) for (const e of this.cariDasar(teks) || [undefined]) token.push({ ...t, entry: e, tanya });
      i += n;
    }
    return { token, sampai: i };
  }
}

const AKHIR = ['nya', 'lah', 'kah', 'ku', 'mu', 'kan', 'an', 'i'];
const LEPAS = new Set(['nya', 'lah', 'kah', 'ku', 'mu', 'pun']); // hanya menempel, tidak mengubah arti kata dasarnya
const AWAL = [
  [/^(di|ter|ber|se|ke|per|pe)/, ''], [/^memper/, ''], [/^(me|pe)ng(?=[aiueoghk])/, ''], [/^(me|pe)ng/, 'k'], [/^(me|pe)ny/, 's'],
  [/^(me|pe)m(?=[bfp])/, ''], [/^(me|pe)m/, 'p'], [/^(me|pe)n(?=[cdjt])/, ''], [/^(me|pe)n/, 't'], [/^(me|pe)/, ''],
];

// Semua kemungkinan kata dasar beserta imbuhan yang dilepas, dari yang paling sedikit dipotong: Map akar -> { awal, akhir }.
// Kata dasar minimal 4 huruf agar tidak salah tebak, atau 3 huruf bila yang dilepas hanya LEPAS (ibunya, maukah).
function dasar(kata, akhiran) {
  const hasil = new Map(), tanpaAkhir = [[kata, []]];
  const catat = (akar, awal, akhir) => {
    const min = !awal.length && akhir.every((a) => LEPAS.has(a)) ? 3 : 4;
    if (akar !== kata && akar.length >= min && !hasil.has(akar)) hasil.set(akar, { awal, akhir });
  };
  for (const [k, akhir] of tanpaAkhir) for (const a of akhiran) if (k.endsWith(a)) tanpaAkhir.push([k.slice(0, -a.length), [a, ...akhir]]); // ikut bertambah selama diputar
  for (const [k, akhir] of tanpaAkhir) {
    catat(k, [], akhir);
    for (const [re, ganti] of AWAL) { const m = k.match(re); if (m) catat(k.replace(re, ganti), m[0] === 'memper' ? ['me', 'per'] : [m[1]], akhir); }
  }
  return hasil;
}

/* Ucapan yang masih berjalan. Chrome sering meralat kata terakhir, jadi sebuah kata baru digerakkan bila sudah bertahan
   sebentar dan ada kata lain sesudahnya, atau bila Chrome menyatakannya final. */
const TAHAN = 500; // ms

export class Ucapan {
  constructor(kamus) {
    this.kamus = kamus;
    this.kata = [];      // { teks, kunci, sejak, baris }
    this.final = 0;      // banyak kata yang sudah final
    this.diambil = 0;    // banyak kata yang sudah dijadikan gerakan
    this.tanya = false;
    this.baris = -1;
  }

  // potongan: [{ teks, final }] seluruh isi ucapan ini sejauh ini
  perbarui(potongan, kini) {
    const lama = this.kata, baru = [];
    this.final = 0;
    potongan.forEach((p, baris) => {
      for (const teks of p.teks.split(/\s+/)) {
        const kunci = rapikan(teks);
        if (!kunci) continue;
        const l = lama[baru.length];
        baru.push({ teks, kunci, baris, sejak: l?.kunci === kunci ? l.sejak : kini });
      }
      if (p.final) this.final = baru.length;
    });
    this.diambil = sejajar(lama, baru, this.diambil);
    this.kata = baru;
  }

  // Token yang sudah pasti dan belum pernah diambil.
  ambil(kini) {
    const { kata } = this, hasil = [];
    let siap = this.final;
    while (siap < kata.length - 1 && kini - kata[siap].sejak >= TAHAN) siap++;
    while (this.diambil < siap) {
      const baris = kata[this.diambil].baris;
      if (baris !== this.baris) { this.baris = baris; this.tanya = false; } // kalimat baru
      let ujung = this.diambil;
      while (ujung < siap && kata[ujung].baris === baris) ujung++;
      const tuntas = ujung <= this.final || ujung < siap;
      const { token, sampai } = this.kamus.urai(kata.map((k) => k.kunci), this.diambil, ujung, tuntas);
      for (const t of token) {
        if (t.tanya) this.tanya = true;
        if (this.tanya) { t.ask = 1; t.wh = !!t.tanya; }
        if (!t.lewati) hasil.push(t);
      }
      if (sampai === this.diambil) break;
      this.diambil = sampai;
    }
    return hasil;
  }
}

// Chrome bisa menggabung atau memecah kata saat meralat. Cari letak kata terakhir yang sudah diambil di teks baru.
function sejajar(lama, baru, n) {
  if (!n) return 0;
  const p = Math.min(2, n), cocok = (m) => m >= p && m <= baru.length && Array.from({ length: p }, (_, j) => baru[m - 1 - j].kunci === lama[n - 1 - j].kunci).every(Boolean);
  for (const geser of [0, 1, -1, 2, -2, 3, -3]) if (cocok(n + geser)) return n + geser;
  return Math.min(n, baru.length);
}
