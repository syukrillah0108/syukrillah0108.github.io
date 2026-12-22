// Menyambungkan suara -> teks -> gerakan. Teks jalan sendiri: tetap tampil walaupun model 3D gagal dimuat.
import { Suara, chrome } from './suara.js';
import { Kamus, Ucapan } from './kalimat.js';

const MODEL = './models/model-kartun.glb';
const SIMPAN = 60; // ucapan terlama dibuang dari layar bila lebih dari ini

const $ = (s) => document.querySelector(s);
const el = { teks: $('#teks'), status: $('#status'), mic: $('#mic'), label: $('#label'), papan: $('#papan'), muat: $('#muat') };
const json = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} tidak ditemukan`);
  return r.json();
};

let pemutar = null, kamus = null, kini = null;
const ucapan = new Map(); // sesi -> { data: Ucapan, p }

/* ---------- Teks ---------- */
function terima(sesi, potongan) {
  let u = ucapan.get(sesi);
  if (!u) {
    if (!potongan.length) return;
    el.teks.querySelector('.kosong')?.remove();
    u = { data: new Ucapan(kamus), p: document.createElement('p') };
    ucapan.set(sesi, u);
    el.teks.append(u.p);
    while (ucapan.size > SIMPAN) { const [tua, x] = ucapan.entries().next().value; x.p.remove(); ucapan.delete(tua); }
  }
  u.data.perbarui(potongan, performance.now());
  tulis(u);
  gerakkan();
}

function tulis({ data, p }) {
  const diBawah = el.teks.scrollHeight - el.teks.scrollTop - el.teks.clientHeight < 60;
  data.kata.forEach((k, i) => {
    let s = p.children[i];
    if (!s) { if (i) p.append(' '); s = document.createElement('span'); p.append(s); }
    if (s.textContent !== k.teks) s.textContent = k.teks;
    s.classList.toggle('sementara', i >= data.final);
    s.classList.toggle('baru', i > 0 && k.baris !== data.kata[i - 1].baris);
  });
  while (p.children.length > data.kata.length) { p.lastChild.remove(); if (p.lastChild?.nodeType === 3) p.lastChild.remove(); }
  if (diBawah) el.teks.scrollTop = el.teks.scrollHeight;
}

function sorot(token) {
  for (const s of kini || []) s.classList.remove('kini');
  const u = token && ucapan.get(token.sesi);
  kini = u ? [...u.p.children].slice(token.kata, token.kata + token.banyak) : null;
  for (const s of kini || []) s.classList.add('kini');
}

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

/* ---------- Mic ---------- */
const suara = new Suara({
  saatTeks: terima,
  saatStatus(kode, pesan) {
    const nyala = kode !== 'mati' && kode !== 'galat';
    el.mic.setAttribute('aria-pressed', nyala);
    el.mic.setAttribute('aria-label', nyala ? 'Matikan mic' : 'Nyalakan mic');
    if (kode === 'dengar' || !nyala) el.mic.classList.toggle('dengar', nyala);
    if (kode === 'putus') el.mic.classList.remove('dengar');
    el.status.textContent = pesan || { mati: 'Mic mati.', mulai: 'Menyalakan mic…', dengar: 'Mendengarkan…' }[kode];
    el.status.classList.toggle('galat', kode === 'galat' || kode === 'putus');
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

el.mic.addEventListener('click', () => (suara.aktif ? suara.berhenti() : suara.mulai()));

/* ---------- Mulai ---------- */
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
