// Simulasi teks -> gerakan isyarat. Gerakan berlanjut langsung dari pose terakhir
// ke kata/huruf berikutnya (tidak kembali ke pose awal), dengan jeda yang bisa diatur.
// Perpindahan antarkata dijaga PathGuard agar lengan tidak menembus badan.
//
// Berbeda dari versi studio (isyarat-web): token bisa ditambah atau dibuang selagi gerakan berjalan (tambah, sisa, lompat),
// token tanpa gerakan boleh membawa lama tampilnya sendiri (wait), dan jatah cari jalur mendadak lebih kecil.
import { PathGuard, ease } from './guard.js';
import { applyCurve, chain } from './flow.js';

const ASK_HOLD = 0.6; // tambahan waktu tahan di akhir kalimat tanya (detik)
const SLICE = { move: 4, still: 9 }; // waktu cari jalur per gambar (ms): saat tangan bergerak / diam
const MENDADAK = 90; // batas berhenti bila jalur belum siap saat gerakan harus mulai (ms)
const TUNDA = 0.8; // paling lama pose ditahan untuk menunggu jalur (detik)
const BACKGROUND = 2000; // jatah cari per perpindahan (ms); dipakai penuh hanya bila sulit
const REST = {}; // kunci untuk pose awal model
const norm = (s) => String(s).trim().toLowerCase();

// Kata yang membuat kalimat menjadi pertanyaan walaupun tanda "?" tidak ditulis.
const ASK = new Set(['apa', 'siapa', 'kapan', 'kenapa', 'mengapa', 'bagaimana', 'berapa', 'di mana', 'ke mana', 'dari mana', 'apa kabar', 'lagi ngapain']);

// Tiap token kalimat tanya membawa ask (0..1 = kuatnya ekspresi tanya), wh (kata tanya), dan askEnd (penutup kalimat).
export function tokenize(text, entries, mode = 'word') {
  const dict = new Map();
  for (const e of entries) if (e.frames?.length) dict.set(norm(e.label), e);
  const tokens = [];
  // Kalimat berakhir di ? ! . atau baris baru.
  for (const part of String(text).toLowerCase().replace(/[?!]+|[.…]+(?=\s|$)/g, '$&\n').split('\n')) {
    const words = part.split(/\s+/).map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).filter(Boolean);
    if (!words.length) continue;
    if (tokens.length) tokens.push({ kind: 'space', text: '␣' });
    const list = sentence(words, dict, mode);
    markQuestion(list, part.trim());
    tokens.push(...list);
  }
  return tokens;
}

function sentence(words, dict, mode) {
  const tokens = [];
  let i = 0;
  while (i < words.length) {
    if (tokens.length) tokens.push({ kind: 'space', text: '␣' });
    let matched = false;
    if (mode === 'word') {
      // Cocokkan frasa terpanjang (maks 4 kata) terlebih dahulu.
      for (let n = Math.min(4, words.length - i); n >= 1; n--) {
        const phrase = words.slice(i, i + n).join(' ');
        const e = dict.get(phrase);
        if (e && (n > 1 || phrase.length > 1 || e.category !== 'huruf')) {
          tokens.push({ kind: 'word', text: phrase, entry: e });
          i += n;
          matched = true;
          break;
        }
      }
    }
    if (!matched) {
      for (const ch of words[i]) {
        const e = dict.get(ch);
        tokens.push({ kind: 'char', text: ch.toUpperCase(), entry: e, missing: !e });
      }
      i++;
    }
  }
  return tokens;
}

function markQuestion(list, raw) {
  const wh = list.findIndex((t) => t.kind === 'word' && ASK.has(t.text));
  if (!/\?\W*$/.test(raw) && (wh < 0 || /[.!…]\W*$/.test(raw))) return;
  // Ekspresi mulai tipis, lalu penuh di kata tanya / kata terakhir.
  let last = list.length - 1;
  while (last > 0 && list[last - 1].kind !== 'space') last--;
  const full = wh < 0 ? last : Math.min(wh, last);
  list.forEach((t, i) => { t.ask = i >= full ? 1 : 0.5; t.wh = t.kind === 'word' && ASK.has(t.text); });
  list.forEach((t, i) => { if (t.kind === 'space') t.wh = list[i - 1].wh; });
  list[list.length - 1].askEnd = true;
}

export class Simulator {
  constructor(rig, { onToken, onFrame, onEnd }) {
    this.rig = rig;
    this.onToken = onToken;
    this.onFrame = onFrame;
    this.onEnd = onEnd;
    this.playing = false;
    this.paused = false;
    this.ask = null; // ekspresi tanya yang sedang berlaku, dibaca tanya.js
    this._gains = new WeakMap(); // pose pertama entri -> laju sambungan yang sudah diuji (lihat chain())
    this._plans = new WeakMap(); // pose akhir entri -> pose pertama entri berikutnya -> kurva & jalur aman
  }

  // opts: { hold, transition, speed, wordGap, returnRest, natural, ask }
  // ask: akhir kalimat tanya ditahan sedikit lebih lama.
  // natural: keyframe di dalam satu isyarat dilewati tanpa berhenti (kecuali yang punya waktu tahan).
  play(tokens, opts) {
    this.tokens = [];
    this.ask = null;
    this.steps = [];
    this.tambah(tokens, opts);
    this.idx = -1;
    this._job = null;
    this.playing = true;
    this.paused = false;
    this.tunda = 0;
    this._next();
  }

  // Sambung token di belakang yang sedang diputar.
  tambah(tokens, opts) {
    const steps = [], awal = this.tokens.length;
    const sp = opts.speed || 1;
    this.tokens.push(...tokens);
    this.speed = sp;
    tokens.forEach((tok, n) => {
      const ti = awal + n;
      if (tok.kind === 'space') { steps.push({ ti, wait: (opts.wordGap ?? 0.3) / sp }); return; }
      if (!tok.entry) { steps.push({ ti, wait: (tok.wait ?? 0.15) / sp }); return; }
      const frames = tok.entry.frames;
      frames.forEach((f, fi) => {
        const dur = fi === 0 ? opts.transition : (f.duration ?? 0.4);
        steps.push({ ti, pose: f.pose, link: fi === 0, dur: Math.max(0.02, dur / sp), hold: fi === frames.length - 1 ? (opts.hold + (opts.ask && tok.askEnd ? ASK_HOLD : 0)) / sp : (f.hold || 0) / sp });
      });
    });
    if (opts.returnRest) steps.push({ ti: -1, pose: null, link: true, dur: opts.transition / sp, hold: 0 });
    // flow = gerakan diteruskan ke langkah berikutnya tanpa berhenti di pose ini
    if (opts.natural) steps.forEach((s, i) => { s.natural = !!s.dur; s.flow = !!s.dur && !s.hold && !!steps[i + 1]?.dur && !steps[i + 1].link; });
    this.steps.push(...steps);
  }

  // Lama gerakan yang belum diputar, di luar token yang sedang berjalan (detik).
  sisa() {
    const kini = this.steps[this.idx]?.ti;
    return this.steps.reduce((t, s, i) => t + (i > this.idx && s.ti !== kini ? (s.wait ?? s.dur + s.hold) : 0), 0);
  }

  // Tertinggal terlalu jauh: buang kata tertua yang belum diputar sampai sisanya paling lama `detik`.
  // Satu kata bisa terdiri dari beberapa token (imbuhan, angka): dibuang atau diselesaikan utuh.
  lompat(detik) {
    const milik = (s) => { const t = this.tokens[s.ti]; return t?.kata === undefined ? s.ti : `${t.sesi}/${t.kata}`; };
    const { steps } = this, kini = steps[this.idx] && milik(steps[this.idx]);
    let a = this.idx + 1;
    while (a < steps.length && milik(steps[a]) === kini) a++;
    while (a < steps.length && this.sisa() > detik) {
      const buang = milik(steps[a]);
      while (a < steps.length && milik(steps[a]) === buang) steps.splice(a, 1);
    }
    if (this._job?.i >= a) this._job = null;
    const s = this.steps[a];
    if (s?.link) s.via = undefined; // berangkat dari pose lain: jalurnya dicari ulang
  }

  // Jalur aman ke entri berikutnya (dan, bila natural, kurva di dalam entri itu) dicari sambil gerakan berjalan:
  // dicicil beberapa milidetik per gambar, satu entri demi satu, sehingga tidak ada gambar yang tersendat.
  _work(ms) {
    const i = this._job?.i ?? this.steps.findIndex((s, j) => j > this.idx && s.link && s.via === undefined);
    if (i < 0) return;
    if (!this._job) { this._job = this._prepare(i); if (!this._job) return; }
    if (PathGuard.run(this.rig, this._job, ms)) this._job = null;
  }

  // Jalur berikutnya belum selesai dicari: tahan pose ini sebentar sambil terus mencicil, supaya layar tidak membeku.
  _siap(dt) {
    const s = this.steps[this.idx + 1];
    if (!s?.link || s.via !== undefined || (this.tunda += dt) > TUNDA) { this.tunda = 0; return true; }
    if (this._job) this._job.hurry = true;
    return false;
  }

  // Langkah ke-i segera dimainkan: selesaikan rencananya sekarang juga (biasanya sudah selesai di _work).
  _require(i) {
    if (this.steps[i].via !== undefined) return;
    const job = this._job || this._prepare(i);
    this._job = null;
    if (!job) return;
    job.hurry = true;
    job.limit = Math.min(job.limit, job.used + MENDADAK);
    if (PathGuard.run(this.rig, job, MENDADAK)) return;
    // Perangkat terlalu lambat untuk kata ini: pakai gerakan lurus biasa daripada membekukan layar.
    this.steps[i].via = null;
    for (let n = i; this.steps[n]?.dur && (n === i || !this.steps[n].link); n++) this.steps[n].curve = undefined;
  }

  // Tugas pencarian untuk langkah ke-i, atau null bila hasilnya sudah ada dari pemutaran sebelumnya.
  _prepare(i) {
    const s = this.steps[i], guard = this._getGuard();
    let n = i + 1, p = i - 1;
    while (this.steps[n]?.dur && !this.steps[n].link) n++;
    while (p >= 0 && this.steps[p].wait !== undefined) p--;
    const run = this.steps.slice(i, n), prev = this.steps[p], first = s.pose || REST;
    const from = prev ? this._target(prev) : this.rig.snapshot();
    const poses = run.map((x) => x.pose), sig = run.map((x) => `${x.dur}${x.flow ? '~' : ''}`).join() + !!s.natural;
    const same = (x) => x?.poses.length === poses.length && poses.every((q, j) => q === x.poses[j]);
    // Hasil disimpan per pasangan entri; berlaku selama pose dan waktunya sama.
    const known = prev && this._plans.get(prev.pose || REST)?.get(first);
    if (same(known) && known.sig === sig) { run.forEach((x, j) => { x.curve = known.curves[j]; }); s.via = known.via; return null; }
    const job = { i, used: 0, limit: BACKGROUND }, sim = this, { rig } = this;
    job.gen = (function* () {
      let curves = [];
      if (s.natural) {
        // Laju sambungan cukup diuji sekali per isyarat, selama pose-posenya masih sama.
        const old = sim._gains.get(first), gain = same(old) ? old.gain : [];
        curves = yield* chain(rig, guard, [from, ...run.map((x) => sim._target(x))], run.map((x) => x.dur), run.map((x) => x.flow), gain);
        sim._gains.set(first, { poses, gain });
      }
      const via = guard ? yield* guard.search(from, sim._target(s), curves[0] && ((k) => applyCurve(rig, curves[0], k, false)), job) : null;
      run.forEach((x, j) => { x.curve = curves[j]; });
      s.via = via;
      if (prev) {
        const key = prev.pose || REST;
        if (!sim._plans.has(key)) sim._plans.set(key, new WeakMap());
        sim._plans.get(key).set(first, { poses, sig, curves, via });
      }
    })();
    return job;
  }

  _target(s) { return (s.to ||= this.rig.targetOf(s.pose)); }

  // Dibuat saat pertama dipakai, dan dibuat ulang bila model/rig berganti.
  _getGuard() {
    if (this._guardRig !== this.rig) {
      this._guardRig = this.rig;
      this._gains = new WeakMap();
      this._plans = new WeakMap();
      try { this._guard = new PathGuard(this.rig); } catch (e) { console.warn('Penjaga jalur tidak aktif:', e); this._guard = null; }
    }
    return this._guard?.ok ? this._guard : null;
  }

  _next() {
    this.idx++;
    const s = this.steps[this.idx];
    if (!s) { this.stop(true); return; }
    if (s.ti !== this._lastTi) { this._lastTi = s.ti; this._setAsk(this.tokens[s.ti]); this.onToken(s.ti); }
    this.t = 0;
    this.phase = s.wait !== undefined ? 'wait' : 'move';
    if (this.phase === 'move') {
      if (s.link) this._require(this.idx);
      this.from = this.rig.snapshot();
      this.to = this._target(s);
    }
  }

  _setAsk(tok) { this.ask = tok?.ask ? { level: tok.ask, wh: tok.wh, speed: this.speed } : null; }

  update(dt) {
    if (!this.playing || this.paused) return;
    let s = this.steps[this.idx];
    // Frame pertama perpindahan: waktu hitung rencana tidak ikut terhitung, agar gerakan tidak meloncat.
    this.t += s.link && this.phase === 'move' && this.t === 0 ? Math.min(dt, 1 / 60) : dt;
    if (this.phase === 'wait') {
      if (this.t >= s.wait && this._siap(dt)) this._next();
    } else if (this.phase === 'move') {
      // Sisa waktu dibawa ke ruas berikutnya: tidak ada frame yang berhenti di keyframe.
      while (s.flow && this.t >= s.dur) { const rest = this.t - s.dur; this._next(); this.t = rest; s = this.steps[this.idx]; }
      const k = Math.min(1, this.t / s.dur);
      if (s.curve) applyCurve(this.rig, s.curve, k); else this.rig.blend(this.from, this.to, ease(k));
      if (s.via) this._guard.apply(s.via, k);
      this.onFrame();
      if (k >= 1) { this.phase = 'hold'; this.t = 0; }
    } else {
      if (this.t >= s.hold && this._siap(dt)) this._next();
    }
    if (this.playing) this._work(this.phase === 'move' ? SLICE.move : SLICE.still);
  }

  pause() { this.paused = !this.paused; return this.paused; }

  stop(finished = false) {
    if (!this.playing) return;
    this.playing = false;
    if (!finished) this.ask = null; // selesai normal: pose terakhir tetap tampil, ekspresinya juga
    this._lastTi = undefined;
    this.onEnd(finished);
  }
}
