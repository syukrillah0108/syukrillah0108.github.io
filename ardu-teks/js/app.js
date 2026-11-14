/* Ardu-Teks — aplikasi wizard */
(function (AT) {
  'use strict';

  var T = AT.Transcript;
  var STORAGE_KEY = 'arduteks.state.v1';
  var TOTAL_STEPS = 7;

  /* =========================================================
   * State
   * ========================================================= */
  function defaultState() {
    return {
      step: 1, maxStep: 1,
      boardId: null, displayId: null,
      i2cAddr: '', modules: 4, csPin: '', syncPin: '', autoStart: false,
      cues: [], source: null,
      maxChars: 32,
      animId: 'marquee', speed: 150, holdText: true
    };
  }

  var state = loadState();
  var undoStack = [];
  var generated = null;

  function loadState() {
    var s = defaultState();
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var saved = JSON.parse(raw);
        Object.keys(s).forEach(function (k) { if (saved[k] !== undefined) s[k] = saved[k]; });
      }
    } catch (e) { /* storage tidak tersedia */ }
    if (!AT.getBoard(s.boardId)) s.boardId = null;
    if (!AT.getDisplay(s.displayId)) s.displayId = null;
    if (!AT.getAnimation(s.animId)) s.animId = 'marquee';
    if (!Array.isArray(s.cues)) s.cues = [];
    s.step = Math.min(Math.max(1, s.step | 0), TOTAL_STEPS);
    s.maxStep = Math.max(s.step, Math.min(TOTAL_STEPS, s.maxStep | 0));
    return s;
  }

  var saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* abaikan */ }
    }, 250);
  }

  /* =========================================================
   * Util DOM
   * ========================================================= */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var toastTimer = null;
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 2400);
  }
  function showError(msgs) {
    var box = $('stepError');
    if (!msgs || !msgs.length) { box.hidden = true; box.innerHTML = ''; return; }
    if (msgs.length === 1) box.innerHTML = esc(msgs[0]);
    else {
      var shown = msgs.slice(0, 6);
      box.innerHTML = '<strong>Perbaiki dulu:</strong><ul>' + shown.map(function (m) { return '<li>' + esc(m) + '</li>'; }).join('') +
        (msgs.length > shown.length ? '<li>…dan ' + (msgs.length - shown.length) + ' masalah lain</li>' : '') + '</ul>';
    }
    box.hidden = false;
  }

  function board() { return AT.getBoard(state.boardId); }
  function display() { return AT.getDisplay(state.displayId); }
  function anim() { return AT.getAnimation(state.animId); }

  /** Normalisasi nama pin untuk deteksi bentrok: "D2 (GPIO4)" → "D2", "GPIO21" → "21" */
  function pinKey(p) {
    var s = String(p || '').trim().split(/\s+/)[0].toUpperCase();
    return s.replace(/^GPIO/, '');
  }

  function displayCapacity(d) {
    if (!d) return 0;
    if (d.type === 'lcd') return d.cols * d.rows;
    if (d.type === 'oled') return Math.floor(d.w / 6) * Math.floor(d.h / 8);
    return Math.floor((state.modules * 8 + 1) / 6);
  }

  /* =========================================================
   * Langkah 1 — Board
   * ========================================================= */
  function renderBoards() {
    $('boardGrid').innerHTML = AT.BOARDS.map(function (b) {
      return '<button type="button" class="option" role="radio" aria-checked="' + (state.boardId === b.id) + '" data-id="' + b.id + '">' +
        '<span class="tag">' + esc(b.family.toUpperCase()) + '</span>' +
        '<span class="opt-title">' + esc(b.name) + '</span>' +
        '<span class="opt-sub">' + esc(b.chip) + '</span>' +
        '<dl>' +
        '<dt>I2C</dt><dd>SDA ' + esc(b.i2c.sda) + ' · SCL ' + esc(b.i2c.scl) + '</dd>' +
        '<dt>Baud</dt><dd>' + b.baud + '</dd>' +
        '<dt>Memori</dt><dd>' + esc(b.flash) + ' / ' + esc(b.ram) + '</dd>' +
        '</dl></button>';
    }).join('');
  }

  function selectBoard(id) {
    var b = AT.getBoard(id);
    if (!b) return;
    if (state.boardId !== id) {
      state.boardId = id;
      state.syncPin = b.sync;
      state.csPin = b.spi.cs;
    }
    renderBoards();
    renderSummary();
    showError(null);
    save();
  }

  /* =========================================================
   * Langkah 2 — Layar
   * ========================================================= */
  function renderDisplays() {
    $('displayGrid').innerHTML = AT.DISPLAYS.map(function (d) {
      var res = d.type === 'lcd' ? d.cols + ' x ' + d.rows + ' karakter'
        : d.type === 'oled' ? d.w + ' x ' + d.h + ' piksel' : '8 x (8 × modul) LED';
      var tag = d.type === 'lcd' ? 'LCD' : d.type === 'oled' ? 'OLED' : 'LED Matrix';
      return '<button type="button" class="option" role="radio" aria-checked="' + (state.displayId === d.id) + '" data-id="' + d.id + '">' +
        '<span class="tag">' + tag + '</span>' +
        '<span class="opt-title">' + esc(d.name) + '</span>' +
        '<span class="opt-sub">' + esc(d.desc) + '</span>' +
        '<dl><dt>Resolusi</dt><dd>' + res + '</dd>' +
        '<dt>Bus</dt><dd>' + d.bus.toUpperCase() + (d.addr ? ' ' + d.addr : '') + '</dd>' +
        '<dt>Library</dt><dd>' + esc(d.libs.map(function (l) { return l.name; }).join(', ')) + '</dd></dl>' +
        '</button>';
    }).join('');
    renderDisplayOptions();
  }

  function renderDisplayOptions() {
    var d = display();
    var panel = $('displayOptions');
    panel.hidden = !d;
    if (!d) return;
    panel.querySelectorAll('[data-show]').forEach(function (el) {
      var k = el.getAttribute('data-show');
      el.hidden = k === 'i2c' ? d.bus !== 'i2c' : d.type !== 'max';
    });
    $('optI2c').value = state.i2cAddr;
    $('optI2c').placeholder = d.addr || '';
    $('optModules').innerHTML = AT.MAX_MODULE_OPTIONS.map(function (n) {
      return '<option value="' + n + '"' + (n === state.modules ? ' selected' : '') + '>' + n + ' modul (' + n * 8 + ' x 8 LED)</option>';
    }).join('');
    $('optCs').value = state.csPin;
    $('optSync').value = state.syncPin;
    $('optAuto').checked = !!state.autoStart;
  }

  function selectDisplay(id) {
    var d = AT.getDisplay(id);
    if (!d) return;
    var prev = display();
    state.displayId = id;
    if (d.addr && (!prev || prev.type !== d.type || !state.i2cAddr)) state.i2cAddr = d.addr;
    var b = board();
    if (!state.csPin && b) state.csPin = b.spi.cs;
    if (!state.syncPin && b) state.syncPin = b.sync;
    renderDisplays();
    renderSummary();
    showError(null);
    save();
  }

  /* =========================================================
   * Langkah 3 — Import
   * ========================================================= */
  function importText(text, name) {
    var res = T.parse(text);
    if (!res.cues.length) {
      showError(['Tidak ada lirik yang bisa dibaca dari "' + name + '". Pastikan formatnya SRT, VTT, atau teks per baris.']);
      return false;
    }
    if (state.cues.length && !window.confirm('Ganti ' + state.cues.length + ' baris lirik yang sudah ada dengan isi "' + name + '"?')) {
      return false;
    }
    state.cues = res.cues.map(function (c) { return { start: c.start, end: c.end, text: c.text }; });
    state.source = { name: name, format: res.format, warnings: res.warnings };
    undoStack = [];
    showError(null);
    renderImportResult();
    renderSummary();
    save();
    toast(res.cues.length + ' baris lirik dimuat');
    return true;
  }

  function readFile(file) {
    if (!file) return;
    if (!/\.(srt|vtt|txt)$/i.test(file.name) && !/^text\//.test(file.type)) {
      showError(['File "' + file.name + '" bukan .srt / .vtt / .txt.']);
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      showError(['File terlalu besar (maks 5 MB).']);
      return;
    }
    var reader = new FileReader();
    reader.onload = function () { importText(String(reader.result || ''), file.name); };
    reader.onerror = function () { showError(['Gagal membaca file "' + file.name + '".']); };
    reader.readAsText(file, 'utf-8');
  }

  function renderImportResult() {
    var box = $('importResult');
    if (!state.cues.length || !state.source) { box.hidden = true; return; }
    var src = state.source;
    var last = state.cues.reduce(function (m, c) { return Math.max(m, c.end || 0); }, 0);
    var fmt = { srt: 'SRT', vtt: 'WebVTT', txt: 'Teks polos' }[src.format] || src.format;
    var perWord = T.isPerWord(state.cues);
    var html = '<div class="notice ok"><div><strong>Berhasil: ' + esc(src.name) + '</strong>' +
      '<span>Lanjut ke Draf Lirik untuk memeriksa dan mengedit.</span></div></div>' +
      '<div class="stats">' +
      '<span class="chip">Format <b>' + esc(fmt) + '</b></span>' +
      '<span class="chip">Baris <b>' + state.cues.length + '</b></span>' +
      '<span class="chip">Durasi <b>' + T.formatShort(last) + '</b></span>' +
      (perWord ? '<span class="chip">Per kata <b>ya</b></span>' : '') +
      '</div>';
    if (src.warnings && src.warnings.length) {
      html += '<div class="notice warn"><div><strong>Catatan</strong><ul>' +
        src.warnings.map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('') + '</ul></div></div>';
    }
    html += '<ul class="import-preview">' + state.cues.slice(0, 8).map(function (c) {
      return '<li><time>' + T.formatTime(c.start) + '</time><span>' + esc(c.text) + '</span></li>';
    }).join('') + (state.cues.length > 8 ? '<li><span class="muted">…' + (state.cues.length - 8) + ' baris lagi</span></li>' : '') + '</ul>';
    box.innerHTML = html;
    box.hidden = false;
  }

  /* =========================================================
   * Langkah 4 — Draf lirik
   * ========================================================= */
  function cueErrors(c) {
    var e = [];
    if (c.badStart !== undefined || !isFinite(c.start)) e.push('waktu mulai tidak valid');
    if (c.badEnd !== undefined || !isFinite(c.end)) e.push('waktu selesai tidak valid');
    if (!e.length && c.end <= c.start) e.push('waktu selesai harus setelah waktu mulai');
    if (!String(c.text || '').trim()) e.push('teks kosong');
    return e;
  }

  function renderTable() {
    var body = $('lyricsBody');
    if (!state.cues.length) {
      body.innerHTML = '<tr class="empty-row"><td colspan="5">Belum ada baris. Import transkrip atau klik "Tambah baris".</td></tr>';
    } else {
      body.innerHTML = state.cues.map(function (c, i) {
        var s = c.badStart !== undefined ? c.badStart : T.formatTime(c.start);
        var e = c.badEnd !== undefined ? c.badEnd : T.formatTime(c.end);
        var len = String(c.text || '').length;
        return '<tr data-i="' + i + '"' + (cueErrors(c).length ? ' class="row-error"' : '') + '>' +
          '<td class="c-num">' + (i + 1) + '</td>' +
          '<td class="c-time"><input type="text" class="t' + (c.badStart !== undefined ? ' invalid' : '') + '" data-f="start" value="' + esc(s) + '" aria-label="Waktu mulai baris ' + (i + 1) + '" spellcheck="false"></td>' +
          '<td class="c-time"><input type="text" class="t' + (c.badEnd !== undefined ? ' invalid' : '') + '" data-f="end" value="' + esc(e) + '" aria-label="Waktu selesai baris ' + (i + 1) + '" spellcheck="false"></td>' +
          '<td class="c-text"><input type="text" data-f="text" value="' + esc(c.text) + '" aria-label="Teks baris ' + (i + 1) + '"><span class="len' + (len > state.maxChars ? ' over' : '') + '">' + len + '</span></td>' +
          '<td class="c-del"><button type="button" class="del-btn" data-del="' + i + '" title="Hapus baris" aria-label="Hapus baris ' + (i + 1) + '">×</button></td>' +
          '</tr>';
      }).join('');
    }
    $('btnUndo').hidden = !undoStack.length;
    updateLyricStats();
    $('perWordBanner').hidden = !T.isPerWord(state.cues);
  }

  function updateLyricStats() {
    var n = state.cues.length;
    var last = state.cues.reduce(function (m, c) { return Math.max(m, isFinite(c.end) ? c.end : 0); }, 0);
    var longest = state.cues.reduce(function (m, c) { return Math.max(m, String(c.text || '').length); }, 0);
    var cap = displayCapacity(display());
    $('lyricStats').textContent = n + ' baris · durasi ' + T.formatShort(last) + ' · terpanjang ' + longest + ' karakter' +
      (cap ? ' · kapasitas layar ' + cap + ' karakter' : '');
  }

  function updateRowClass(i) {
    var tr = $('lyricsBody').querySelector('tr[data-i="' + i + '"]');
    if (tr) tr.classList.toggle('row-error', cueErrors(state.cues[i]).length > 0);
  }

  function onTableInput(ev) {
    var input = ev.target;
    var f = input.getAttribute('data-f');
    if (!f) return;
    var i = +input.closest('tr').getAttribute('data-i');
    var c = state.cues[i];
    if (!c) return;
    if (f === 'text') {
      c.text = input.value;
      var len = input.nextElementSibling;
      if (len) { len.textContent = input.value.length; len.classList.toggle('over', input.value.length > state.maxChars); }
    } else {
      var v = T.parseTime(input.value);
      var badKey = f === 'start' ? 'badStart' : 'badEnd';
      if (v == null) { c[badKey] = input.value; input.classList.add('invalid'); }
      else { c[f] = v; delete c[badKey]; input.classList.remove('invalid'); }
    }
    updateRowClass(i);
    updateLyricStats();
    // pesan error ikut diperbarui saat pengguna memperbaiki baris
    if (!$('stepError').hidden) { var errs = validateStep(4); showError(errs.length ? errs : null); }
    save();
  }

  function onTableChange(ev) {
    var input = ev.target;
    var f = input.getAttribute('data-f');
    if (f !== 'start' && f !== 'end') return;
    var i = +input.closest('tr').getAttribute('data-i');
    var c = state.cues[i];
    var badKey = f === 'start' ? 'badStart' : 'badEnd';
    if (c && c[badKey] === undefined) input.value = T.formatTime(c[f]);   // rapikan format
    $('perWordBanner').hidden = !T.isPerWord(state.cues);
  }

  function addRow() {
    var last = state.cues[state.cues.length - 1];
    var start = last && isFinite(last.end) ? last.end + 200 : 0;
    state.cues.push({ start: start, end: start + 3000, text: '' });
    renderTable();
    renderSummary();
    save();
    var inputs = $('lyricsBody').querySelectorAll('input[data-f="text"]');
    var lastInput = inputs[inputs.length - 1];
    if (lastInput) { lastInput.focus(); lastInput.scrollIntoView({ block: 'nearest' }); }
  }

  function deleteRow(i) {
    state.cues.splice(i, 1);
    renderTable();
    renderSummary();
    save();
  }

  function readMaxChars() {
    var v = parseInt($('maxChars').value, 10);
    if (!isFinite(v) || v < 4 || v > 120) return null;
    return v;
  }

  function mergeRows() {
    var max = readMaxChars();
    if (max == null) { showError(['"Maks karakter per baris" harus angka 4–120.']); return; }
    var bad = state.cues.map(function (c, i) { return c.badStart !== undefined || c.badEnd !== undefined ? i + 1 : 0; }).filter(Boolean);
    if (bad.length) { showError(['Perbaiki format waktu baris ' + bad.slice(0, 5).join(', ') + ' sebelum menggabung.']); return; }
    var before = state.cues.length;
    var merged = T.mergeCues(state.cues, max, 1000);
    if (merged.length === before) { toast('Tidak ada baris yang bisa digabung'); return; }
    undoStack.push(JSON.parse(JSON.stringify(state.cues)));
    state.cues = merged;
    state.maxChars = max;
    showError(null);
    renderTable();
    renderSummary();
    save();
    toast(before + ' baris → ' + merged.length + ' baris');
  }

  function undoMerge() {
    if (!undoStack.length) return;
    state.cues = undoStack.pop();
    renderTable();
    renderSummary();
    save();
    toast('Penggabungan dibatalkan');
  }

  /* =========================================================
   * Langkah 5 — Animasi + preview
   * ========================================================= */
  var SPEED_HINTS = {
    'static': 'Statis tidak memakai kecepatan.',
    marquee: 'Waktu untuk menggeser 1 karakter.',
    flash: 'Lama setiap fase nyala / mati.',
    blink: 'Satu siklus: tampil, lalu mati 120 ms.',
    slide: 'Waktu untuk meluncur 1 karakter.',
    typewriter: 'Jeda maksimum antar huruf; otomatis dipercepat jika baris pendek.',
    word: 'Jeda maksimum antar kata; otomatis dipercepat agar semua kata muncul sebelum baris berganti.'
  };

  function animPicks(small) {
    return AT.ANIMATIONS.map(function (a) {
      return '<button type="button" class="pick" role="radio" data-kind="anim" data-id="' + a.id + '" aria-checked="' + (state.animId === a.id) + '"' +
        (small ? ' title="' + esc(a.desc) + '"' : '') + '>' +
        '<span class="ic" aria-hidden="true">' + a.icon + '</span>' + esc(a.name) + '</button>';
    }).join('');
  }

  function renderAnims() {
    var a = anim();
    $('animGrid').innerHTML = animPicks(false);
    $('animDesc').textContent = a.desc;
    $('speed').min = AT.SPEED_MIN;
    $('speed').max = AT.SPEED_MAX;
    $('speed').value = state.speed;
    $('speedOut').textContent = state.speed;
    $('speed').disabled = state.animId === 'static';
    $('speedHint').textContent = SPEED_HINTS[state.animId] + ' Semakin kecil semakin cepat.';
    document.querySelectorAll('.hold-toggle').forEach(function (el) { el.checked = state.holdText !== false; });
  }

  /** Daftar layar & animasi cepat di bawah preview / simulasi */
  function renderSwitchers() {
    document.querySelectorAll('[data-switch="display"]').forEach(function (el) {
      var html = AT.DISPLAYS.map(function (d) {
        return '<button type="button" class="pick" role="radio" data-kind="display" data-id="' + d.id + '" aria-checked="' + (state.displayId === d.id) + '">' + esc(d.short) + '</button>';
      }).join('');
      var d = display();
      if (d && d.type === 'max') {
        html += '<select class="mini" data-kind="modules" aria-label="Jumlah modul">' + AT.MAX_MODULE_OPTIONS.map(function (n) {
          return '<option value="' + n + '"' + (n === +state.modules ? ' selected' : '') + '>x' + n + ' modul</option>';
        }).join('') + '</select>';
      }
      el.innerHTML = html;
    });
    document.querySelectorAll('[data-switch="anim"]').forEach(function (el) { el.innerHTML = animPicks(true); });
    document.querySelectorAll('.hold-toggle').forEach(function (el) { el.checked = state.holdText !== false; });
  }

  /** Ganti layar/animasi/modul lalu segarkan preview atau simulasi yang sedang tampil */
  function refreshLive() {
    renderSwitchers();
    renderSummary();
    if (state.step === 5) { renderAnims(); setupPreview(); }
    if (state.step === 6) setupSim();
    save();
  }

  function selectAnim(id) {
    var a = AT.getAnimation(id);
    if (!a) return;
    if (state.animId !== id) { state.animId = id; state.speed = a.speed; }
    preview.t = 0;
    refreshLive();
  }

  var preview = { renderer: null, key: '', t: 0, cues: [] };

  function setupPreview() {
    var d = display();
    if (!d) return;
    var spec = AT.Sim.displaySpec(d, state.modules);
    preview.renderer = new AT.Sim.Renderer($('previewCanvas'), spec);
    preview.spec = spec;
    var prep = AT.Codegen.prepareCues(state.cues, d.type).cues;
    var text = prep.length ? prep[0].text : 'Ardu-Teks';
    // pilih baris yang paling panjang di antara 5 pertama supaya animasi terlihat jelas
    prep.slice(0, 5).forEach(function (c) { if (c.text.length > text.length && c.text.length <= 40) text = c.text; });
    preview.cues = [{ start: 300, end: 6300, text: text }];
    preview.period = 6900;
    preview.t = 0;
    preview.key = '';
    fitPreview();
  }

  function fitPreview() {
    if (!preview.renderer) return;
    var box = $('previewCanvas').parentElement;
    preview.renderer.fit(Math.max(160, box.clientWidth - 24), 420);
    preview.key = '';
  }

  function drawPreview(dt) {
    if (!preview.renderer) return;
    preview.t = (preview.t + dt) % preview.period;
    var a = anim();
    var f = AT.Sim.computeFrame(preview.spec, preview.cues, Math.floor(preview.t), a.code, state.speed, state.holdText !== false);
    var key = JSON.stringify(f);
    if (key !== preview.key) { preview.key = key; preview.renderer.draw(f); }
  }

  /* =========================================================
   * Langkah 6 — Simulasi
   * ========================================================= */
  var sim = { renderer: null, spec: null, cues: [], t: 0, playing: false, duration: 1000, key: '', rate: 1, audio: false };

  function setupSim() {
    var d = display();
    if (!d) return;
    sim.spec = AT.Sim.displaySpec(d, state.modules);
    sim.renderer = new AT.Sim.Renderer($('simCanvas'), sim.spec);
    sim.cues = AT.Codegen.prepareCues(state.cues, d.type).cues;
    var lastEnd = sim.cues.length ? sim.cues[sim.cues.length - 1].end : 0;
    sim.duration = lastEnd + AT.Codegen.END_HOLD_MS;
    sim.t = Math.min(sim.t, sim.duration);
    $('simTimeline').max = sim.duration;
    sim.key = '';
    fitSim();
    renderWiring($('simWiring'));
    renderLibs($('simLibs'));
    renderSwitchers();
    drawSim();
  }

  function fitSim() {
    if (!sim.renderer) return;
    var stage = $('simStage');
    sim.renderer.fit(Math.max(200, stage.clientWidth - 24), 600);
    sim.key = '';
  }

  function drawSim() {
    if (!sim.renderer) return;
    var a = anim();
    var t = Math.floor(sim.t);
    var f = AT.Sim.computeFrame(sim.spec, sim.cues, t, a.code, state.speed, state.holdText !== false);
    var key = JSON.stringify(f);
    if (key !== sim.key) { sim.key = key; sim.renderer.draw(f); }
    var idx = f.empty ? -1 : f.idx;
    $('simLineNo').textContent = idx >= 0 ? '#' + (idx + 1) + '/' + sim.cues.length : '—';
    $('simLineText').textContent = idx >= 0 ? sim.cues[idx].text + (f.held ? '  (ditahan)' : '')
      : (t >= sim.duration - AT.Codegen.END_HOLD_MS ? 'Lagu selesai' : 'Jeda (tidak ada lirik aktif)');
    $('simTime').textContent = T.formatShort(t) + ' / ' + T.formatShort(sim.duration);
    var tl = $('simTimeline');
    if (document.activeElement !== tl || !sim.dragging) tl.value = t;
  }

  function setPlaying(on) {
    sim.playing = on;
    $('simPlay').textContent = on ? '❚❚' : '▶';
    $('simPlay').setAttribute('aria-label', on ? 'Jeda' : 'Putar');
    var au = $('audioEl');
    if (sim.audio) {
      if (on) {
        au.currentTime = sim.t / 1000;
        au.playbackRate = sim.rate;
        var p = au.play();
        if (p && p.catch) p.catch(function () { /* autoplay ditolak */ });
      } else au.pause();
    }
  }

  function togglePlay() {
    if (!sim.playing && sim.t >= sim.duration) sim.t = 0;
    setPlaying(!sim.playing);
  }

  function seek(t) {
    sim.t = Math.max(0, Math.min(sim.duration, t));
    if (sim.audio) $('audioEl').currentTime = sim.t / 1000;
    drawSim();
  }

  function jumpLine(dir) {
    var t = sim.t, cues = sim.cues;
    if (!cues.length) return;
    var target = 0;
    if (dir > 0) {
      var next = cues.find(function (c) { return c.start > t + 1; });
      target = next ? next.start : sim.duration;
    } else {
      var prevs = cues.filter(function (c) { return c.start < t - 800; });
      target = prevs.length ? prevs[prevs.length - 1].start : 0;
    }
    seek(target);
  }

  function loadAudio(file) {
    if (!file) return;
    var au = $('audioEl');
    if (au.src) URL.revokeObjectURL(au.src);
    au.src = URL.createObjectURL(file);
    sim.audio = true;
    $('audioName').textContent = file.name;
    setPlaying(false);
    seek(0);
    toast('Audio dimuat — tekan Putar');
  }

  /* =========================================================
   * Wiring & library
   * ========================================================= */
  function wiringRows() {
    var b = board(), d = display();
    if (!b || !d) return [];
    return AT.buildWiring(b, d, { csPin: state.csPin, syncPin: state.syncPin });
  }

  function renderWiring(el) {
    var b = board(), d = display();
    var rows = wiringRows();
    el.innerHTML = '<table class="wiring-table"><thead><tr><th>' + esc(d ? d.name : 'Modul') + '</th><th>' + esc(b ? b.name : 'Board') + '</th><th></th></tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr><td>' + esc(r.from) + '</td><td class="pin">' + esc(r.to) + '</td><td class="note">' + esc(r.note || '') + '</td></tr>';
      }).join('') + '</tbody></table>' +
      (b && b.note ? '<p class="hint">' + esc(b.note) + '</p>' : '') +
      (b && b.logic === '3.3V' && d && d.type !== 'oled'
        ? '<p class="hint">Board ' + esc(b.name) + ' memakai logika 3.3V. Modul 5V umumnya tetap terbaca; pakai level shifter jika tampilan tidak stabil.</p>' : '');
  }

  function renderLibs(el) {
    var d = display(), b = board();
    if (!d) { el.innerHTML = ''; return; }
    el.innerHTML = '<ul class="lib-list">' + d.libs.map(function (l) {
      return '<li><b>' + esc(l.name) + '</b><span>oleh ' + esc(l.author) + ' · #include &lt;' + esc(l.header) + '&gt;</span></li>';
    }).join('') + '</ul>' +
      '<p class="hint">Arduino IDE → Sketch → Include Library → Manage Libraries…, cari nama di atas lalu Install.' +
      (b ? ' Core board: <b>' + esc(b.core) + '</b>.' : '') + '</p>';
  }

  /* =========================================================
   * Langkah 7 — Generate
   * ========================================================= */
  function buildCode() {
    var b = board(), d = display(), a = anim();
    var box = $('codeWarnings');
    try {
      generated = AT.Codegen.generate({
        board: b, display: d, anim: a,
        i2cAddr: state.i2cAddr, modules: state.modules, csPin: state.csPin, syncPin: state.syncPin,
        autoStart: state.autoStart, holdText: state.holdText !== false, speed: state.speed, cues: state.cues,
        songName: state.source ? state.source.name : ''
      });
    } catch (e) {
      generated = null;
      box.innerHTML = '<div class="notice error"><div><strong>Gagal membuat kode</strong><span>' + esc(e.message) + '</span></div></div>';
      $('codeView').firstChild.textContent = '';
      return;
    }
    var info = generated.info, prep = info.prep;
    var lines = generated.code.split('\n').length;
    $('codeFilename').textContent = generated.filename;
    $('codeMeta').textContent = lines + ' baris · ' + prep.cues.length + ' lirik · ±' + fmtBytes(info.flashBytes) + ' data lirik';
    $('codeView').firstChild.innerHTML = highlight(generated.code);

    var notes = [];
    if (prep.nonAscii.length) {
      notes.push({ cls: 'warn', title: 'Lirik mengandung karakter non-ASCII',
        body: 'Karakter <span class="chars">' + prep.nonAscii.map(esc).join(' ') + '</span> tidak didukung font layar. Huruf beraksen diubah ke huruf dasar (mis. é → e), sisanya dibuang di kode & simulasi.' });
    }
    if (prep.dropped.length) {
      notes.push({ cls: 'warn', title: prep.dropped.length + ' baris dilewati',
        body: 'Baris ' + prep.dropped.slice(0, 10).join(', ') + ' kosong setelah karakter non-ASCII dibuang.' });
    }
    if (prep.truncated) {
      notes.push({ cls: 'warn', title: prep.truncated + ' baris dipotong', body: 'Teks lebih dari ' + AT.Codegen.TEXT_LIMIT + ' karakter dipotong.' });
    }
    if (prep.clipped) {
      notes.push({ cls: 'info', title: prep.clipped + ' baris tumpang-tindih', body: 'Waktu selesai dipotong agar tidak melewati waktu mulai baris berikutnya.' });
    }
    var cap = displayCapacity(d);
    var tooLong = prep.cues.filter(function (c) { return c.text.length > cap; }).length;
    if (tooLong && (d.type !== 'max' || state.animId !== 'marquee')) {
      notes.push({ cls: 'info', title: tooLong + ' baris lebih panjang dari kapasitas layar (' + cap + ' karakter)',
        body: d.type === 'max' ? 'Baris tersebut otomatis ditampilkan sebagai running text.'
          : 'Teks yang tidak muat akan terpotong (kecuali mode Running text). Gunakan Gabung/edit di Draf Lirik atau pilih Running text.' });
    }
    if (b.family === 'avr') {
      if (info.flashBytes > 24000 && b.id !== 'mega') {
        notes.push({ cls: 'error', title: 'Data lirik besar untuk ' + b.name, body: 'Data ±' + fmtBytes(info.flashBytes) + ' bisa melebihi flash 32 KB bersama library. Pertimbangkan Mega/ESP32.' });
      }
      if (d.type === 'oled' && d.h === 64 && b.id !== 'mega') {
        notes.push({ cls: 'info', title: 'RAM ' + b.name, body: 'OLED 128x64 memakai buffer 1 KB dari 2 KB RAM. Kode ini sudah hemat (lirik di PROGMEM), tetapi hindari menambah fitur berat.' });
      }
    }
    if (b.note) notes.push({ cls: 'info', title: 'Catatan ' + b.name, body: esc(b.note) });

    box.innerHTML = notes.map(function (n) {
      return '<div class="notice ' + n.cls + '"><div><strong>' + esc(n.title) + '</strong><span>' + n.body + '</span></div></div>';
    }).join('');

    renderWiring($('codeWiring'));
    renderLibs($('codeLibs'));
  }

  function fmtBytes(n) { return n < 1024 ? n + ' B' : (n / 1024).toFixed(1) + ' KB'; }

  var KW_TYPE = 'void|bool|char|int|long|unsigned|uint8_t|uint16_t|uint32_t|int16_t|const|static';
  var KW_CTRL = 'if|else|for|while|return|switch|case|default|break|true|false|sizeof|HIGH|LOW|INPUT_PULLUP|PROGMEM';
  var HL_RE = new RegExp(
    '(\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*)' +            // komentar
    '|("(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])\')' + // string / char
    '|(^[ \\t]*#[a-z]+)' +                                  // preprocessor
    '|\\b(0x[0-9A-Fa-f]+|\\d+(?:UL|L|U)?)\\b' +             // angka
    '|\\b(' + KW_TYPE + ')\\b' +
    '|\\b(' + KW_CTRL + ')\\b', 'gm');

  function highlight(code) {
    var out = '', last = 0, m;
    HL_RE.lastIndex = 0;
    while ((m = HL_RE.exec(code))) {
      out += esc(code.slice(last, m.index));
      var cls = m[1] ? 'c' : m[2] ? 's' : m[3] ? 'p' : m[4] ? 'n' : m[5] ? 't' : 'k';
      out += '<span class="tk-' + cls + '">' + esc(m[0]) + '</span>';
      last = HL_RE.lastIndex;
    }
    return out + esc(code.slice(last));
  }

  function copyCode() {
    if (!generated) return;
    var text = generated.code;
    var done = function () { toast('Kode disalin ke clipboard'); };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text) ? done() : toast('Gagal menyalin — pilih teks lalu Ctrl+C'); });
    } else {
      if (fallbackCopy(text)) done(); else toast('Gagal menyalin — pilih teks lalu Ctrl+C');
    }
  }

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  function downloadCode() {
    if (!generated) return;
    var blob = new Blob([generated.code], { type: 'text/plain;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = generated.filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    toast('Mengunduh ' + generated.filename);
  }

  /* =========================================================
   * Validasi & navigasi
   * ========================================================= */
  var PIN_RE = /^[A-Za-z0-9_]+$/;

  function validateStep(n) {
    var errs = [];
    var b = board(), d = display();
    if (n === 1) {
      if (!b) errs.push('Pilih salah satu board.');
    } else if (n === 2) {
      if (!d) { errs.push('Pilih salah satu layar.'); return errs; }
      if (d.bus === 'i2c') {
        var m = /^0x([0-9a-f]{1,2})$/i.exec(String(state.i2cAddr).trim());
        var v = m ? parseInt(m[1], 16) : -1;
        if (v < 0x03 || v > 0x77) errs.push('Alamat I2C harus heksadesimal 0x03–0x77 (mis. ' + d.addr + ').');
      }
      if (d.type === 'max') {
        if (AT.MAX_MODULE_OPTIONS.indexOf(+state.modules) < 0) errs.push('Jumlah modul harus 1, 2, 4, atau 8.');
        if (!PIN_RE.test(String(state.csPin).trim())) errs.push('Pin CS tidak valid (contoh: 10, D8, PA4).');
      }
      if (!PIN_RE.test(String(state.syncPin).trim())) errs.push('Pin tombol SYNC tidak valid (contoh: 2, D3, PA0).');
      else if (b) {
        var sk = pinKey(state.syncPin);
        var used = [];
        if (d.bus === 'i2c') used.push(['SDA', b.i2c.sda], ['SCL', b.i2c.scl]);
        else used.push(['CS', state.csPin], ['DIN/MOSI', b.spi.mosi], ['CLK/SCK', b.spi.sck]);
        used.forEach(function (u) {
          if (pinKey(u[1]) === sk) errs.push('Pin SYNC bentrok dengan pin ' + u[0] + ' (' + u[1] + ').');
        });
      }
    } else if (n === 3) {
      if (!state.cues.length) errs.push('Import file transkrip atau klik "Muat contoh lirik" terlebih dahulu.');
    } else if (n === 4) {
      if (!state.cues.length) errs.push('Tambahkan minimal satu baris lirik.');
      state.cues.forEach(function (c, i) {
        cueErrors(c).forEach(function (e) { errs.push('Baris ' + (i + 1) + ': ' + e + '.'); });
      });
      if (!errs.length && d) {
        var prep = AT.Codegen.prepareCues(state.cues, d.type);
        if (!prep.cues.length) errs.push('Semua baris kosong setelah karakter yang tidak didukung dibuang.');
      }
    } else if (n === 5) {
      if (!anim()) errs.push('Pilih salah satu animasi.');
      if (!(state.speed >= AT.SPEED_MIN && state.speed <= AT.SPEED_MAX)) errs.push('Kecepatan harus ' + AT.SPEED_MIN + '–' + AT.SPEED_MAX + ' ms.');
    }
    return errs;
  }

  function goTo(n) {
    n = Math.max(1, Math.min(TOTAL_STEPS, n));
    if (n > state.step) {
      for (var s = 1; s < n; s++) {
        var errs = validateStep(s);
        if (errs.length) {
          if (s !== state.step) setStep(s);
          showError(errs);
          if (s === 4) renderTable();
          return;
        }
      }
    }
    if (state.step === 4 && n !== 4) sortCues();
    setStep(n);
  }

  function sortCues() {
    if (state.cues.some(function (c) { return cueErrors(c).length; })) return;
    state.cues.sort(function (a, b) { return a.start - b.start || a.end - b.end; });
  }

  function setStep(n) {
    var leaving = state.step;
    if (leaving === 6 && n !== 6) setPlaying(false);
    state.step = n;
    state.maxStep = Math.max(state.maxStep, n);
    showError(null);
    document.querySelectorAll('.step').forEach(function (sec) {
      sec.hidden = +sec.getAttribute('data-step') !== n;
    });
    renderStepper();
    onEnter(n);
    save();
    var main = document.querySelector('.wizard');
    if (main.getBoundingClientRect().top < 0) main.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function renderStepper() {
    document.querySelectorAll('#stepper li').forEach(function (li) {
      var n = +li.querySelector('button').getAttribute('data-step');
      li.classList.toggle('active', n === state.step);
      li.classList.toggle('done', n < state.step || (n <= state.maxStep && n !== state.step));
      var btn = li.querySelector('button');
      btn.disabled = n > state.maxStep;
      if (n === state.step) btn.setAttribute('aria-current', 'step'); else btn.removeAttribute('aria-current');
    });
    $('btnBack').disabled = state.step === 1;
    $('btnBack').style.visibility = state.step === 1 ? 'hidden' : '';
    $('navPos').textContent = 'Langkah ' + state.step + ' dari ' + TOTAL_STEPS;
    var next = $('btnNext');
    if (state.step === TOTAL_STEPS) { next.textContent = '↺ Proyek baru'; next.classList.remove('primary'); }
    else { next.textContent = state.step === 6 ? 'Generate kode →' : 'Lanjut →'; next.classList.add('primary'); }
  }

  function onEnter(n) {
    stopLoop();
    if (n === 1) renderBoards();
    else if (n === 2) renderDisplays();
    else if (n === 3) renderImportResult();
    else if (n === 4) { $('maxChars').value = state.maxChars; renderTable(); }
    else if (n === 5) { renderAnims(); renderSwitchers(); setupPreview(); startLoop(); }
    else if (n === 6) { setupSim(); startLoop(); }
    else if (n === 7) buildCode();
  }

  function renderSummary() {
    var b = board(), d = display(), a = anim();
    var chips = [];
    if (b) chips.push('<span class="chip">Board <b>' + esc(b.name) + '</b></span>');
    if (d) chips.push('<span class="chip">Layar <b>' + esc(d.type === 'max' ? 'MAX7219 x' + state.modules : d.name.replace(/ I2C$/, '')) + '</b></span>');
    if (state.cues.length) chips.push('<span class="chip">Lirik <b>' + state.cues.length + '</b></span>');
    if (state.maxStep >= 5 && a) chips.push('<span class="chip">Animasi <b>' + esc(a.name) + '</b></span>');
    $('summaryChips').innerHTML = chips.join('');
  }

  function resetProject() {
    if (!window.confirm('Mulai proyek baru? Semua pilihan dan draf lirik akan dihapus.')) return;
    state = defaultState();
    undoStack = [];
    generated = null;
    sim.t = 0;
    sim.audio = false;
    var au = $('audioEl');
    au.pause();
    if (au.src) { URL.revokeObjectURL(au.src); au.removeAttribute('src'); }
    $('audioName').textContent = '';
    try { window.localStorage.removeItem(STORAGE_KEY); } catch (e) { /* abaikan */ }
    renderSummary();
    setStep(1);
  }

  /* =========================================================
   * Loop animasi (requestAnimationFrame)
   * ========================================================= */
  var rafId = 0, lastTs = 0;
  function startLoop() {
    if (rafId) return;
    lastTs = 0;
    rafId = requestAnimationFrame(frame);
  }
  function stopLoop() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
  }
  function frame(ts) {
    var dt = lastTs ? Math.min(100, ts - lastTs) : 0;
    lastTs = ts;
    if (state.step === 5) drawPreview(dt);
    else if (state.step === 6) {
      if (sim.playing) {
        var au = $('audioEl');
        if (sim.audio && !au.paused) sim.t = au.currentTime * 1000;
        else sim.t += dt * sim.rate;
        if (sim.t >= sim.duration) { sim.t = sim.duration; setPlaying(false); }
      }
      drawSim();
    }
    rafId = requestAnimationFrame(frame);
  }

  /* =========================================================
   * Event binding
   * ========================================================= */
  function bind() {
    $('stepper').addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-step]');
      if (btn && !btn.disabled) goTo(+btn.getAttribute('data-step'));
    });
    $('btnBack').addEventListener('click', function () { goTo(state.step - 1); });
    $('btnNext').addEventListener('click', function () {
      if (state.step === TOTAL_STEPS) resetProject(); else goTo(state.step + 1);
    });

    // 1 & 2 — pilihan kartu
    $('boardGrid').addEventListener('click', function (e) {
      var o = e.target.closest('.option'); if (o) selectBoard(o.getAttribute('data-id'));
    });
    $('displayGrid').addEventListener('click', function (e) {
      var o = e.target.closest('.option'); if (o) selectDisplay(o.getAttribute('data-id'));
    });
    $('optI2c').addEventListener('input', function (e) { state.i2cAddr = e.target.value.trim(); save(); });
    $('optModules').addEventListener('change', function (e) { state.modules = +e.target.value; renderSummary(); save(); });
    $('optCs').addEventListener('input', function (e) { state.csPin = e.target.value.trim(); save(); });
    $('optSync').addEventListener('input', function (e) { state.syncPin = e.target.value.trim(); save(); });
    $('optAuto').addEventListener('change', function (e) { state.autoStart = e.target.checked; save(); });

    // 3 — import
    var dz = $('dropzone');
    $('fileInput').addEventListener('change', function (e) { readFile(e.target.files[0]); e.target.value = ''; });
    dz.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('fileInput').click(); }
    });
    ['dragenter', 'dragover'].forEach(function (t) {
      dz.addEventListener(t, function (e) { e.preventDefault(); dz.classList.add('drag'); });
    });
    ['dragleave', 'drop'].forEach(function (t) {
      dz.addEventListener(t, function (e) { e.preventDefault(); dz.classList.remove('drag'); });
    });
    dz.addEventListener('drop', function (e) {
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      readFile(f);
    });
    // cegah browser membuka file jika di-drop di luar dropzone
    window.addEventListener('dragover', function (e) { e.preventDefault(); });
    window.addEventListener('drop', function (e) { e.preventDefault(); });

    $('btnSample').addEventListener('click', function () { importText(AT.SAMPLE_SRT, 'contoh-lirik.srt'); });
    $('btnSampleWords').addEventListener('click', function () { importText(AT.SAMPLE_VTT_WORDS, 'contoh-per-kata.vtt'); });
    $('btnTogglePaste').addEventListener('click', function (e) {
      var p = $('pastePanel'); p.hidden = !p.hidden;
      e.currentTarget.setAttribute('aria-expanded', String(!p.hidden));
      if (!p.hidden) $('pasteArea').focus();
    });
    $('btnParsePaste').addEventListener('click', function () {
      var txt = $('pasteArea').value;
      if (!txt.trim()) { showError(['Kolom teks masih kosong.']); return; }
      if (importText(txt, 'teks-tempel')) $('pasteArea').value = '';
    });

    // 4 — tabel
    var body = $('lyricsBody');
    body.addEventListener('input', onTableInput);
    body.addEventListener('change', onTableChange);
    body.addEventListener('click', function (e) {
      var d = e.target.closest('[data-del]');
      if (d) deleteRow(+d.getAttribute('data-del'));
    });
    body.addEventListener('keydown', function (e) {
      // Enter di kolom teks baris terakhir → tambah baris
      if (e.key === 'Enter' && e.target.getAttribute('data-f') === 'text') {
        e.preventDefault();
        var i = +e.target.closest('tr').getAttribute('data-i');
        if (i === state.cues.length - 1) addRow();
        else {
          var nxt = body.querySelector('tr[data-i="' + (i + 1) + '"] input[data-f="text"]');
          if (nxt) nxt.focus();
        }
      }
    });
    $('btnAddRow').addEventListener('click', addRow);
    $('btnMerge').addEventListener('click', mergeRows);
    $('btnMergeSuggest').addEventListener('click', mergeRows);
    $('btnUndo').addEventListener('click', undoMerge);
    $('maxChars').addEventListener('input', function () {
      var v = readMaxChars();
      $('maxChars').classList.toggle('invalid', v == null);
      if (v != null) {
        state.maxChars = v; save();
        body.querySelectorAll('.len').forEach(function (s) { s.classList.toggle('over', +s.textContent > v); });
      }
    });

    // 5 & 6 — pilihan cepat animasi / layar / modul (chip)
    document.addEventListener('click', function (e) {
      var p = e.target.closest('.pick[data-kind]');
      if (!p) return;
      var id = p.getAttribute('data-id');
      if (p.getAttribute('data-kind') === 'anim') selectAnim(id);
      else if (p.getAttribute('data-kind') === 'display' && id !== state.displayId) {
        selectDisplay(id);
        refreshLive();
      }
    });
    document.addEventListener('change', function (e) {
      var t = e.target;
      if (t.matches('select[data-kind="modules"]')) {
        state.modules = +t.value;
        refreshLive();
      } else if (t.classList.contains('hold-toggle')) {
        state.holdText = t.checked;
        document.querySelectorAll('.hold-toggle').forEach(function (el) { el.checked = t.checked; });
        sim.key = ''; preview.key = '';
        save();
      }
    });
    $('speed').addEventListener('input', function (e) {
      state.speed = +e.target.value;
      $('speedOut').textContent = state.speed;
      save();
    });

    // 6 — simulasi
    $('simPlay').addEventListener('click', togglePlay);
    $('simPrev').addEventListener('click', function () { jumpLine(-1); });
    $('simNext').addEventListener('click', function () { jumpLine(1); });
    var tl = $('simTimeline');
    tl.addEventListener('input', function () { sim.dragging = true; seek(+tl.value); });
    tl.addEventListener('change', function () { sim.dragging = false; });
    $('simRate').addEventListener('change', function (e) {
      sim.rate = +e.target.value;
      $('audioEl').playbackRate = sim.rate;
    });
    $('audioInput').addEventListener('change', function (e) { loadAudio(e.target.files[0]); e.target.value = ''; });
    $('audioEl').addEventListener('ended', function () { setPlaying(false); });

    document.addEventListener('keydown', function (e) {
      if (state.step !== 6 || e.key !== ' ') return;
      var tag = (document.activeElement && document.activeElement.tagName) || '';
      if (/INPUT|TEXTAREA|SELECT|BUTTON/.test(tag) && document.activeElement !== tl) return;
      e.preventDefault();
      togglePlay();
    });

    // 7 — kode
    $('btnCopy').addEventListener('click', copyCode);
    $('btnDownload').addEventListener('click', downloadCode);

    var rt = null;
    window.addEventListener('resize', function () {
      clearTimeout(rt);
      rt = setTimeout(function () {
        if (state.step === 5) fitPreview();
        if (state.step === 6) { fitSim(); drawSim(); }
      }, 120);
    });
  }

  /* =========================================================
   * Init
   * ========================================================= */
  bind();
  renderSummary();
  // jangan langsung buka langkah yang datanya sudah tidak valid
  for (var s = 1; s < state.step; s++) {
    if (validateStep(s).length) { state.step = s; break; }
  }
  setStep(state.step);
})(window.ArduTeks = window.ArduTeks || {});
