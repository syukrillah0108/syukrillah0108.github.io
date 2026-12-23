// Pengenal suara Chrome (Web Speech API) yang terus menyala selama aktif. Sumbernya mic, atau suara tab lain (komputer saja).
const API = window.SpeechRecognition || window.webkitSpeechRecognition;
const merek = navigator.userAgentData?.brands?.map((b) => b.brand) || [];
const ANDROID = /Android/i.test(navigator.userAgent);

export const chrome = !!API && merek.includes('Google Chrome');

// Mendengarkan tab butuh start(jalur). Chrome lama diam-diam memakai mic, jadi versinya harus dipastikan.
const versi = Number(navigator.userAgentData?.brands?.find((b) => b.brand === 'Google Chrome')?.version) || 0;
export const bisaTab = chrome && !ANDROID && versi >= 135 && !!navigator.mediaDevices?.getDisplayMedia;

// Pengguna memilih tab yang didengarkan. Mengembalikan jalur suaranya, atau null bila suaranya tidak ikut dibagikan.
export async function pilihTab() {
  const controller = window.CaptureController && new CaptureController();
  controller?.setFocusBehavior('no-focus-change'); // tetap di halaman ini, tidak pindah ke tab yang dipilih
  const aliran = await navigator.mediaDevices.getDisplayMedia({
    ...(controller && { controller }),
    video: { displaySurface: 'browser' }, // wajib diminta, langsung dimatikan di bawah
    audio: { suppressLocalAudioPlayback: false, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    selfBrowserSurface: 'exclude', surfaceSwitching: 'exclude', systemAudio: 'include',
  });
  for (const v of aliran.getVideoTracks()) v.stop();
  return aliran.getAudioTracks()[0] || null;
}

const FATAL = {
  'not-allowed': 'Izin mic ditolak. Izinkan mic untuk situs ini di setelan Chrome.',
  'service-not-allowed': 'Pengenal suara tidak diizinkan di perangkat ini.',
  'audio-capture': 'Mic tidak ditemukan atau sedang dipakai aplikasi lain.',
  'language-not-supported': 'Pengenal suara bahasa Indonesia tidak tersedia di perangkat ini.',
};

export class Suara {
  // saatTeks(sesi, [{ teks, final }]), saatStatus(kode, pesan) dengan kode: mati | mulai | dengar | putus | galat
  constructor({ saatTeks, saatStatus }) {
    Object.assign(this, { saatTeks, saatStatus, aktif: false, sesi: 0, gagal: 0, jalur: null });
  }

  // jalur: suara tab dari pilihTab(); tanpa itu memakai mic
  mulai(jalur = null) {
    if (this.aktif) return;
    this.aktif = true;
    this.jalur = jalur;
    if (jalur) jalur.onended = () => { if (this.jalur === jalur) this.berhenti('Tab berhenti dibagikan.'); };
    this.gagal = 0;
    this.saatStatus('mulai');
    this._nyalakan();
  }

  berhenti(pesan = this.jalur ? 'Berhenti mendengarkan tab.' : undefined) {
    this.aktif = false;
    clearTimeout(this._ulang);
    this.rec?.stop(); // hasil terakhir masih dikirim sebelum onend
    this._lepas();
    this.saatStatus('mati', pesan);
  }

  _lepas() { this.jalur?.stop(); this.jalur = null; }

  // Mulai sesi baru tanpa berhenti mendengarkan (obrolan baru). onend menyalakannya lagi.
  ulang() { if (this.aktif) this.rec?.abort(); }

  _nyalakan() {
    const rec = (this.rec = new API()), sesi = ++this.sesi;
    rec.lang = 'id-ID';
    rec.interimResults = true;
    rec.continuous = !ANDROID; // di Android mode terus-menerus sering mengulang hasil; di sana cukup dinyalakan ulang
    let potongan = [], salah = null;

    rec.onstart = () => { if (this.aktif && this.rec === rec) this.saatStatus('dengar'); };
    rec.onresult = (e) => {
      this.gagal = 0;
      potongan = susun(e.results);
      this.saatTeks(sesi, potongan);
    };
    rec.onerror = (e) => { salah = e.error; };
    rec.onend = () => {
      // Sesi bisa berakhir tanpa menyatakan kata terakhirnya final.
      if (potongan.some((p) => !p.final)) this.saatTeks(sesi, potongan.map((p) => ({ ...p, final: true })));
      if (this.rec !== rec || !this.aktif) return;
      if (FATAL[salah]) {
        const pesan = this.jalur && salah !== 'language-not-supported' ? 'Suara tab tidak bisa didengarkan. Coba pilih tabnya lagi.' : FATAL[salah];
        this.aktif = false;
        this._lepas();
        this.saatStatus('galat', pesan);
        return;
      }
      const biasa = !salah || salah === 'no-speech' || salah === 'aborted';
      this.gagal = biasa ? 0 : this.gagal + 1;
      if (!biasa) this.saatStatus('putus', salah === 'network' ? 'Internet terputus, mencoba lagi…' : 'Terputus, mencoba lagi…');
      this._ulang = setTimeout(() => this.aktif && this._nyalakan(), biasa ? 150 : Math.min(8000, 500 * 2 ** this.gagal));
    };
    try { if (this.jalur) rec.start(this.jalur); else rec.start(); } catch { this._ulang = setTimeout(() => this.aktif && this._nyalakan(), 500); }
  }
}

// Daftar hasil Chrome -> potongan. Semua hasil sementara digabung menjadi satu potongan terakhir.
function susun(results) {
  const p = [];
  for (const r of results) {
    const teks = r[0].transcript.trim(), akhir = p.at(-1);
    if (!teks) continue;
    if (ANDROID && akhir && teks.toLowerCase().startsWith(akhir.teks.toLowerCase())) p[p.length - 1] = { teks, final: r.isFinal }; // hasil yang sama, versi lebih panjang
    else if (akhir && !akhir.final && !r.isFinal) akhir.teks += ` ${teks}`;
    else p.push({ teks, final: r.isFinal });
  }
  return p;
}
