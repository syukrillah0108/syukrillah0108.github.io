// Menyambungkan suara -> teks -> gerakan, dan pesan yang diketik. Teks jalan sendiri: tetap tampil walaupun model 3D gagal dimuat.
import { Suara, bisaTab, chrome, pilihTab } from './suara.js';
import { Kamus, Ucapan } from './kalimat.js';
import { ambil, hapus, idBaru, ingatKini, kini as idTerakhir, simpan } from './riwayat.js';
import { Laci } from './laci.js';

const MODEL = './models/model-kartun.glb';
const SIMPAN = 500; // pesan terbanyak dalam satu obrolan; yang terlama dibuang

const $ = (s) => document.querySelector(s);
const el = { teks: $('#teks'), status: $('#status'), mic: $('#mic'), tab: $('#tab'), label: $('#label'), papan: $('#papan'), muat: $('#muat'), kirim: $('#kirim'), tulis: $('#tulis'), tombolKirim: $('#tombol-kirim') };
const json = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} tidak ditemukan`);
  return r.json();
};

let pemutar = null, kamus = null, kini = null;
const ucapan = new Map(); // sesi -> { data: Ucapan, gelembung: [p] }

/* ---------- Teks ---------- */
// Teks terbaru selalu terlihat, kecuali pengguna sedang menggulir ke atas untuk membaca ulang.
let ikut = true, ukuran = '';
const keBawah = () => { if (ikut) el.teks.scrollTop = el.teks.scrollHeight; };
const ukur = () => `${el.teks.clientWidth}x${el.teks.clientHeight}`;
el.teks.addEventListener('scroll', () => {
  if (ukur() !== ukuran) return; // layar baru berubah ukuran, bukan digulir pengguna
  ikut = el.teks.scrollHeight - el.teks.scrollTop - el.teks.clientHeight < 40;
}, { passive: true });
new ResizeObserver(() => { ukuran = ukur(); keBawah(); }).observe(el.teks); // papan ketik terbuka, HP dimiringkan

// Gelembung baru di paling bawah. dari: 'suara' (yang bicara, kiri) | 'ketik' (yang menulis, kanan)
function gelembung(dari) {
  el.teks.querySelector('.kosong')?.remove();
  const p = document.createElement('p');
  p.className = dari;
  el.teks.append(p);
  while (el.teks.children.length > SIMPAN) el.teks.firstElementChild.remove();
  for (const [sesi, u] of ucapan) if (sesi !== suara.sesi && u.gelembung.length && u.gelembung.every((x) => !x.isConnected)) ucapan.delete(sesi);
  return p;
}

function terima(sesi, potongan) {
  if (sesi <= batas) return; // sisa ucapan dari obrolan sebelumnya
  let u = ucapan.get(sesi);
  if (!u) {
    if (!potongan.length) return;
    u = { data: new Ucapan(kamus), gelembung: [] };
    ucapan.set(sesi, u);
  }
  u.data.perbarui(potongan, performance.now());
  tulis(u);
  gerakkan();
}

// Satu gelembung per kalimat, supaya balasan yang diketik di tengah ucapan panjang tetap pada urutannya.
function tulis(u) {
  const { kata, final } = u.data, kalimat = [];
  kata.forEach((k, i) => { if (!i || k.baris !== kata[i - 1].baris) kalimat.push([]); kalimat.at(-1).push(k); });
  let n = 0;
  kalimat.forEach((isi, b) => {
    const p = (u.gelembung[b] ||= gelembung('suara'));
    isi.forEach((k, i) => {
      let s = p.children[i];
      if (!s) { if (i) p.append(' '); s = document.createElement('span'); p.append(s); }
      if (s.textContent !== k.teks) s.textContent = k.teks;
      s.classList.toggle('sementara', n++ >= final);
    });
    while (p.children.length > isi.length) { p.lastChild.remove(); if (p.lastChild?.nodeType === 3) p.lastChild.remove(); }
  });
  for (const p of u.gelembung.splice(kalimat.length)) p.remove();
  keBawah();
  catat();
}

function sorot(token) {
  for (const s of kini || []) s.classList.remove('kini');
  const u = token && ucapan.get(token.sesi);
  kini = u ? u.gelembung.flatMap((p) => [...p.children]).slice(token.kata, token.kata + token.banyak) : null;
  for (const s of kini || []) s.classList.add('kini');
}

/* ---------- Pesan yang diketik ---------- */
// Tidak diperagakan: pesan ini untuk dibaca orang yang bicara.
el.kirim.addEventListener('submit', (e) => {
  e.preventDefault();
  const teks = el.tulis.value.trim();
  if (!teks) return;
  gelembung('ketik').textContent = teks;
  el.tulis.value = '';
  ikut = true;
  keBawah();
  catat();
});
el.tulis.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  e.preventDefault();
  el.kirim.requestSubmit();
});
el.tombolKirim.addEventListener('pointerdown', (e) => e.preventDefault()); // papan ketik HP tidak tertutup saat mengirim

/* ---------- Riwayat ---------- */
const kosong = el.teks.querySelector('.kosong');
let obrolan = { id: idBaru(), judul: '' }, batas = 0, tunda = 0; // batas: sesi suara terakhir milik obrolan sebelumnya

// Simpan isi layar sebentar lagi; teks sementara berubah beberapa kali per detik.
function catat() { tunda ||= setTimeout(catatKini, 400); }
function catatKini() {
  if (!tunda) return;
  clearTimeout(tunda);
  tunda = 0;
  const pesan = [...el.teks.querySelectorAll('.suara, .ketik')].map((p) => ({ dari: p.className, teks: p.textContent }));
  if (!pesan.length) { hapus(obrolan.id); return; }
  if (!obrolan.judul || pesan.length < SIMPAN) obrolan.judul = pesan[0].teks.replace(/\s+/g, ' ').slice(0, 80);
  simpan({ ...obrolan, ubah: Date.now(), pesan });
  ingatKini(obrolan.id);
}
addEventListener('pagehide', catatKini);
document.addEventListener('visibilitychange', () => { if (document.hidden) catatKini(); });

// Tampilkan obrolan lama, atau mulai yang baru (tanpa isi).
function tampilkan(lama) {
  catatKini();
  batas = suara.sesi;
  ucapan.clear();
  pemutar?.kosongkan();
  obrolan = lama ? { id: lama.id, judul: lama.judul } : { id: idBaru(), judul: '' };
  ingatKini(obrolan.id);
  el.teks.replaceChildren(...(lama ? lama.pesan.map(({ dari, teks }) => {
    const p = document.createElement('p');
    p.className = dari === 'ketik' ? 'ketik' : 'suara';
    p.textContent = teks;
    return p;
  }) : [kosong]));
  ikut = true;
  keBawah();
}

new Laci($('#riwayat'), $('#tombol-riwayat'), {
  aktif: () => { catatKini(); return obrolan.id; },
  saatBaru() { tampilkan(null); suara.ulang(); },
  saatBuka(id) {
    const lama = id !== obrolan.id && ambil(id);
    if (!lama) return;
    suara.berhenti(); // membaca obrolan lama: suara sekitar jangan ikut tercatat di sana
    tampilkan(lama);
  },
  saatHapus(id) {
    if (id && id !== obrolan.id) return;
    clearTimeout(tunda); tunda = 0; // jangan sampai tersimpan lagi
    tampilkan(null);
    suara.ulang();
  },
});

/* ---------- Gerakan ---------- */
function gerakkan() {
  for (const [sesi, { data }] of ucapan) {
    if (data.diambil >= data.kata.length) continue;
    const token = data.ambil(performance.now());
    if (token.length) pemutar?.tambah(token.map((t) => ({ ...t, sesi })));
  }
}
setInterval(gerakkan, 150);

/* ---------- Pilihan label ---------- */
const nama = (berkas) => berkas.replace(/(-label)?\.json$/i, '').replace(/_/g, ' ');
let kamusUmum, urutan = 0;

async function pakaiLabel(berkas) {
  const saya = ++urutan;
  el.muat.textContent = `Memuat isyarat ${nama(berkas)}…`;
  const data = await json(`./label/${encodeURIComponent(berkas)}`);
  if (saya !== urutan) return;
  kamus = new Kamus(data.entries, kamusUmum);
  for (const u of ucapan.values()) { u.data.kamus = kamus; u.data.diambil = u.data.kata.length; }
  pemutar?.pakai(data);
  el.muat.textContent = '';
  try { localStorage.setItem('vts-label', berkas); } catch { /* penyimpanan diblokir */ }
}

/* ---------- Mic & suara tab ---------- */
function keadaan(teks, galat = false) { el.status.textContent = teks; el.status.classList.toggle('galat', galat); }

const suara = new Suara({
  saatTeks: terima,
  saatStatus(kode, pesan) {
    const nyala = kode !== 'mati' && kode !== 'galat';
    const tab = nyala && !!suara.jalur, mic = nyala && !tab;
    el.mic.setAttribute('aria-pressed', mic);
    el.mic.setAttribute('aria-label', mic ? 'Matikan mic' : 'Nyalakan mic');
    el.tab.setAttribute('aria-pressed', tab);
    el.tab.querySelector('span').textContent = tab ? 'Berhenti' : 'Dengarkan tab';
    if (kode === 'dengar' || !mic) el.mic.classList.toggle('dengar', mic);
    if (kode === 'putus') el.mic.classList.remove('dengar');
    keadaan(pesan || { mati: 'Mic mati.', mulai: tab ? 'Menyambungkan ke tab…' : 'Menyalakan mic…', dengar: tab ? 'Mendengarkan tab…' : 'Mendengarkan…' }[kode], kode === 'galat' || kode === 'putus');
    layarNyala(nyala);
  },
});

// Layar HP tidak mati selama mendengarkan.
let kunci = null;
async function layarNyala(ya) {
  if (!ya) { kunci?.release(); kunci = null; return; }
  if (kunci || document.hidden) return;
  try { kunci = await navigator.wakeLock?.request('screen'); kunci?.addEventListener('release', () => { kunci = null; }); } catch { /* tidak didukung */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && suara.aktif) layarNyala(true); });

// Hanya satu sumber yang didengarkan: menyalakan yang satu mematikan yang lain.
function dengarkan(jalur) { if (suara.aktif) suara.berhenti(); suara.mulai(jalur); }
el.mic.addEventListener('click', () => (suara.aktif && !suara.jalur ? suara.berhenti() : dengarkan()));

el.tab.hidden = !bisaTab;
el.tab.addEventListener('click', async () => {
  if (suara.jalur) { suara.berhenti(); return; }
  el.tab.disabled = true; // jendela pilihan tab sedang terbuka
  try {
    const jalur = await pilihTab();
    if (jalur) dengarkan(jalur);
    else keadaan('Suaranya tidak ikut dibagikan. Ulangi, pilih tab, lalu nyalakan "Bagikan juga audio tab".', true);
  } catch (e) {
    if (e.name !== 'NotAllowedError') { console.error(e); keadaan('Suara tab tidak bisa diambil.', true); }
    else if (!suara.aktif) keadaan('Tidak jadi mendengarkan tab.');
  }
  el.tab.disabled = false;
});

/* ---------- Mulai ---------- */
const terakhir = idTerakhir() && ambil(idTerakhir()); // halaman dimuat ulang: lanjutkan
if (terakhir) tampilkan(terakhir);
el.mic.disabled = true;
try {
  const [daftar, umum] = await Promise.all([json('./label/daftar.json'), json('./kamus.json')]);
  kamusUmum = umum;
  el.label.append(...daftar.map((b) => new Option(nama(b), b)));
  let ingat = null;
  try { ingat = localStorage.getItem('vts-label'); } catch { /* penyimpanan diblokir */ }
  el.label.value = daftar.includes(ingat) ? ingat : daftar[0];
  kamus = new Kamus([], umum);

  // Mic langsung bisa dipakai; label & model 3D menyusul.
  if (chrome) el.mic.disabled = false;
  else {
    el.status.textContent = 'Web ini harus dibuka di Google Chrome (Android atau komputer).';
    el.status.classList.add('galat');
  }

  try {
    const { Pemutar } = await import('./pemutar.js');
    const p = new Pemutar($('#model'), el.papan, sorot);
    await p.muat(MODEL);
    pemutar = p;
  } catch (e) { console.error(e); }
  const ganti = () => pakaiLabel(el.label.value).catch((e) => { console.error(e); el.muat.textContent = `Berkas isyarat "${el.label.value}" gagal dimuat.`; });
  el.label.addEventListener('change', ganti);
  await ganti();
  if (!pemutar) el.muat.textContent = 'Model 3D gagal dimuat. Teks tetap bisa dipakai.';
} catch (e) {
  console.error(e);
  el.muat.textContent = 'Halaman gagal dimuat. Periksa internet, lalu muat ulang.';
}
