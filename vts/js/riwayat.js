// Riwayat obrolan di penyimpanan browser (localStorage): hanya ada di perangkat ini, tidak dikirim ke mana pun.
// Satu kunci per obrolan: { id, judul, ubah: waktu terakhir (ms), pesan: [{ dari: 'suara' | 'ketik', teks }] }
const AWALAN = 'vts-obrolan-'; // localStorage dipakai bersama halaman lain di alamat github.io yang sama
const KINI = 'vts-obrolan-kini';

const kunci = () => Object.keys(localStorage).filter((k) => k.startsWith(AWALAN));
const baca = (k) => {
  try {
    const o = JSON.parse(localStorage.getItem(k));
    return o?.id && Array.isArray(o.pesan) ? o : null;
  } catch { return null; }
};
const coba = (fn, gagal) => { try { return fn(); } catch { return gagal; } };

export const idBaru = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
export const ambil = (id) => coba(() => baca(AWALAN + id), null);
export const hapus = (id) => coba(() => localStorage.removeItem(AWALAN + id));
export const hapusSemua = () => coba(() => kunci().forEach((k) => localStorage.removeItem(k)));

// Semua obrolan, terbaru dulu. null = penyimpanan diblokir browser.
export const daftar = () => coba(() => kunci().map(baca).filter(Boolean).sort((a, b) => b.ubah - a.ubah), null);

// Bila penyimpanan penuh, obrolan tertua dibuang sampai muat. Mengembalikan false bila tetap gagal.
export function simpan(o) {
  const isi = JSON.stringify(o);
  for (;;) {
    try { localStorage.setItem(AWALAN + o.id, isi); return true; } catch (e) {
      const tua = e.name === 'QuotaExceededError' && daftar()?.filter((x) => x.id !== o.id).at(-1);
      if (!tua) return false;
      hapus(tua.id);
    }
  }
}

// Obrolan yang sedang dibuka di tab ini: dilanjutkan bila halaman dimuat ulang, tab baru mulai dari kosong.
export const kini = () => coba(() => sessionStorage.getItem(KINI), null);
export const ingatKini = (id) => coba(() => sessionStorage.setItem(KINI, id));
