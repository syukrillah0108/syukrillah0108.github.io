// Laci samping berisi daftar riwayat obrolan.
import { daftar, hapus, hapusSemua } from './riwayat.js';

const HARI = 864e5;
const awalHari = (t) => new Date(t).setHours(0, 0, 0, 0);
function hari(t) {
  const n = Math.round((awalHari(Date.now()) - awalHari(t)) / HARI);
  if (n <= 0) return 'Hari ini';
  if (n === 1) return 'Kemarin';
  const tahun = new Date(t).getFullYear() === new Date().getFullYear() ? undefined : 'numeric';
  return new Date(t).toLocaleDateString('id-ID', { weekday: n < 7 ? 'long' : undefined, day: 'numeric', month: 'long', year: tahun });
}
const jam = (t) => new Date(t).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

const buat = (tag, isi, sifat = {}) => { const e = Object.assign(document.createElement(tag), sifat); e.append(...[isi].flat()); return e; };
const SAMPAH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 7V4.5h4V7M7 7l.8 12.5h8.4L17 7M10.5 11v5M13.5 11v5"/></svg>';

export class Laci {
  // saatBuka(id), saatBaru(), saatHapus(id | null = semua), aktif(): id obrolan yang sedang tampil
  constructor(dialog, tombol, { saatBuka, saatBaru, saatHapus, aktif }) {
    Object.assign(this, { dialog, saatHapus, aktif });
    const $ = (s) => dialog.querySelector(s);
    this.isi = $('.daftar'); this.kaki = $('.kaki');
    this.yakin = null; // id yang sedang ditanyakan "Hapus?", atau 'semua'
    tombol.addEventListener('click', () => { this.yakin = null; this.gambar(); dialog.showModal(); });
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) { dialog.close(); return; } // di luar laci
      const b = e.target.closest('button');
      if (!b) return;
      const { aksi, id } = b.dataset;
      if (aksi === 'tutup') dialog.close();
      else if (aksi === 'baru') { dialog.close(); saatBaru(); }
      else if (aksi === 'buka') { dialog.close(); saatBuka(id); }
      else if (aksi === 'tanya') this._tanya(id);
      else if (aksi === 'batal') this._tanya(null);
      else if (aksi === 'hapus') this._hapus(id);
    });
    addEventListener('storage', () => { if (dialog.open) this.gambar(); }); // diubah dari tab lain
  }

  _tanya(id) {
    const lama = this.yakin;
    this.yakin = id;
    this.gambar();
    this.dialog.querySelector(id ? '[data-aksi="batal"]' : `[data-aksi="tanya"][data-id="${lama}"]`)?.focus();
  }

  _hapus(id) {
    if (id === 'semua') hapusSemua(); else hapus(id);
    this.yakin = null;
    this.saatHapus(id === 'semua' ? null : id);
    this.gambar();
    this.dialog.querySelector('[data-aksi="baru"]').focus();
  }

  _pilihan(id, tanya) {
    const p = buat('div', [buat('span', tanya), buat('button', 'Batal', { type: 'button' }), buat('button', 'Hapus', { type: 'button', className: 'bahaya' })], { className: 'yakin' });
    p.children[1].dataset.aksi = 'batal';
    Object.assign(p.children[2].dataset, { aksi: 'hapus', id });
    return p;
  }

  gambar() {
    const semua = daftar(), isi = [], aktif = this.aktif();
    let h = null;
    for (const o of semua || []) {
      if (hari(o.ubah) !== h) isi.push(buat('h3', (h = hari(o.ubah))));
      if (this.yakin === o.id) { isi.push(this._pilihan(o.id, 'Hapus obrolan ini?')); continue; }
      const buka = buat('button', [buat('span', o.judul), buat('small', jam(o.ubah))], { type: 'button', className: 'buka' });
      Object.assign(buka.dataset, { aksi: 'buka', id: o.id });
      if (o.id === aktif) buka.setAttribute('aria-current', 'true');
      const buang = buat('button', [], { type: 'button', className: 'buang', innerHTML: SAMPAH });
      Object.assign(buang.dataset, { aksi: 'tanya', id: o.id });
      buang.setAttribute('aria-label', `Hapus obrolan: ${o.judul}`);
      isi.push(buat('div', [buka, buang], { className: 'baris' }));
    }
    if (!isi.length) isi.push(buat('p', semua ? 'Belum ada obrolan. Obrolan tersimpan sendiri begitu ada pesan pertama.' : 'Browser memblokir penyimpanan, jadi riwayat tidak bisa disimpan.'));
    this.isi.replaceChildren(...isi);

    const kaki = [];
    if (semua?.length) {
      if (this.yakin === 'semua') kaki.push(this._pilihan('semua', `Hapus semua (${semua.length})?`));
      else { const b = buat('button', 'Hapus semua riwayat', { type: 'button', className: 'semua' }); Object.assign(b.dataset, { aksi: 'tanya', id: 'semua' }); kaki.push(b); }
    }
    kaki.push(buat('p', 'Tersimpan hanya di browser perangkat ini.'));
    this.kaki.replaceChildren(...kaki);
  }
}
