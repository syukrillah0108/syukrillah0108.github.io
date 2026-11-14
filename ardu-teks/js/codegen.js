/* Ardu-Teks — generator kode Arduino (.ino)
 *
 * Catatan: logika animasi di sini HARUS identik dengan js/simulate.js
 * (fungsi layoutText, computeState, renderState). Ubah keduanya bersamaan.
 */
(function (AT) {
  'use strict';

  var TEXT_LIMIT = 120;      // panjang maksimum satu baris lirik (byte)
  var END_HOLD_MS = 2000;    // jeda setelah baris terakhir sebelum "Selesai"

  var CHAR_MAP = {
    '‘': "'", '’': "'", '‚': "'", '′': "'", '`': "'",
    '“': '"', '”': '"', '„': '"', '″': '"',
    '–': '-', '—': '-', '−': '-', '…': '...',
    ' ': ' ', ' ': ' ', '​': '',
    'ß': 'ss', 'æ': 'ae', 'Æ': 'AE', 'ø': 'o', 'Ø': 'O',
    'ł': 'l', 'Ł': 'L', '×': 'x', '÷': '/'
  };

  /**
   * Ubah teks lirik menjadi ASCII yang aman untuk layar mikrokontroler.
   * Huruf beraksen ditransliterasi (é → e); karakter lain yang tidak dikenal dibuang.
   * @returns {{text:string, changed:string[]}}  changed = karakter asli non-ASCII
   */
  function sanitize(text, displayType) {
    var src = String(text == null ? '' : text);
    var changed = [];
    var out = '';
    for (var i = 0; i < src.length; i++) {
      var ch = src[i];
      var code = ch.charCodeAt(0);
      if (code >= 32 && code <= 126) { out += ch; continue; }
      if (ch === '\t' || ch === '\n' || ch === '\r') { out += ' '; continue; }
      // surrogate pair (emoji dsb.)
      if (code >= 0xD800 && code <= 0xDBFF && i + 1 < src.length) { ch = src.substr(i, 2); i++; }
      if (changed.indexOf(ch) < 0) changed.push(ch);
      if (CHAR_MAP[ch] !== undefined) { out += CHAR_MAP[ch]; continue; }
      var base = ch.normalize ? ch.normalize('NFD').replace(/[̀-ͯ]/g, '') : '';
      if (base.length === 1 && base.charCodeAt(0) >= 32 && base.charCodeAt(0) <= 126) out += base;
      // selain itu: dibuang (tidak ditampilkan)
    }
    if (displayType === 'lcd') {
      // ROM HD44780 A00: '\' tampil sebagai ¥ dan '~' sebagai →
      out = out.replace(/\\/g, '/').replace(/~/g, '-');
    }
    out = out.replace(/\s+/g, ' ').trim();
    return { text: out, changed: changed };
  }

  /**
   * Siapkan cue untuk mikrokontroler & simulasi: urutkan, sanitasi,
   * buang yang kosong, potong overlap, batasi panjang.
   */
  function prepareCues(cues, displayType) {
    var res = { cues: [], nonAscii: [], dropped: [], truncated: 0, clipped: 0 };
    var sorted = (cues || [])
      .filter(function (c) { return c && isFinite(c.start) && isFinite(c.end) && c.end > c.start; })
      .slice()
      .sort(function (a, b) { return a.start - b.start || a.end - b.end; });

    sorted.forEach(function (c, i) {
      var s = sanitize(c.text, displayType);
      s.changed.forEach(function (ch) { if (res.nonAscii.indexOf(ch) < 0) res.nonAscii.push(ch); });
      var text = s.text;
      if (!text) { res.dropped.push(i + 1); return; }
      if (text.length > TEXT_LIMIT) { text = text.slice(0, TEXT_LIMIT).trim(); res.truncated++; }
      res.cues.push({ start: Math.round(c.start), end: Math.round(c.end), text: text });
    });

    for (var k = 0; k < res.cues.length - 1; k++) {
      var nextStart = res.cues[k + 1].start;
      if (res.cues[k].end > nextStart) {
        res.cues[k].end = Math.max(res.cues[k].start + 1, nextStart);
        res.clipped++;
      }
    }
    return res;
  }

  function cString(s) {
    return '"' + s
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/\?/g, '\\?') + '"';      // hindari trigraph ??x
  }

  function hexAddr(a) {
    var n = parseInt(a, 16);
    if (isNaN(n)) n = 0x27;
    return '0x' + n.toString(16).toUpperCase().padStart(2, '0');
  }

  function pinToken(p, fallback) {
    p = String(p == null ? '' : p).trim();
    return /^[A-Za-z0-9_]+$/.test(p) ? p : fallback;
  }

  function idleMessages(display, modules) {
    if (display.type === 'max') {
      var cols = modules * 8;
      if (cols >= 64) return { ready: 'SYNC', end: 'SELESAI' };
      if (cols >= 24) return { ready: 'SYNC', end: 'END' };
      return { ready: 'S', end: '-' };
    }
    return { ready: 'Tekan SYNC', end: 'Selesai' };
  }

  /* ------------------------------------------------------------------ */

  /**
   * @param {object} cfg
   *   board, display (objek data), i2cAddr, modules, csPin, syncPin,
   *   autoStart, anim (objek animasi), speed, cues, songName
   * @returns {{code:string, filename:string, info:object}}
   */
  function generate(cfg) {
    var board = cfg.board, display = cfg.display, anim = cfg.anim;
    var prep = prepareCues(cfg.cues, display.type);
    var cues = prep.cues;
    if (!cues.length) throw new Error('Tidak ada baris lirik yang valid.');

    var speed = Math.max(AT.SPEED_MIN, Math.min(AT.SPEED_MAX, Math.round(cfg.speed || anim.speed)));
    var modules = cfg.modules || 4;
    var syncPin = pinToken(cfg.syncPin, board.sync);
    var csPin = pinToken(cfg.csPin, board.spi.cs);
    var textMax = cues.reduce(function (m, c) { return Math.max(m, c.text.length); }, 1);
    var songEnd = cues[cues.length - 1].end;
    var msg = idleMessages(display, modules);
    var wiring = AT.buildWiring(board, display, { csPin: csPin, syncPin: syncPin });
    var libs = display.libs;
    var F = AT.Transcript.formatTime;

    var L = [];
    function o(s) { L.push(s == null ? '' : s); }

    /* ---------- Header ---------- */
    o('/*');
    o(' * ============================================================');
    o(' *  Ardu-Teks — lirik berjalan sinkron untuk mikrokontroler');
    o(' * ============================================================');
    if (cfg.songName) o(' *  Sumber  : ' + cfg.songName.replace(/\*\//g, '* /'));
    o(' *  Board   : ' + board.name + ' (' + board.chip + ')');
    o(' *  Layar   : ' + display.name + (display.bus === 'i2c' ? ' @ ' + hexAddr(cfg.i2cAddr || display.addr) : ' x' + modules + ' modul'));
    o(' *  Animasi : ' + anim.name + ', ' + speed + ' ms/langkah');
    o(' *  Lirik   : ' + cues.length + ' baris, durasi ' + F(songEnd));
    o(' *');
    o(' *  WIRING');
    wiring.forEach(function (w) {
      o(' *    ' + padR(w.from, 12) + ' -> ' + w.to + (w.note ? '   (' + w.note + ')' : ''));
    });
    o(' *');
    o(' *  LIBRARY (Library Manager Arduino IDE)');
    libs.forEach(function (l) { o(' *    - ' + l.name + ' oleh ' + l.author); });
    o(' *');
    o(' *  CARA PAKAI');
    o(' *    1. Upload sketch, layar menampilkan "' + msg.ready + '".');
    o(' *    2. Putar lagu, tekan tombol SYNC tepat saat lagu mulai (detik 0).');
    o(' *    3. Lirik tampil mengikuti timing transkrip. Tekan lagi untuk mengulang.');
    o(' *    HOLD_TEXT 1 = teks lama tetap tampil sampai baris baru menimpanya.');
    o(' *    Serial Monitor ' + board.baud + ' baud menampilkan log baris aktif.');
    o(' *');
    o(' *  Dibuat dengan Ardu-Teks.');
    o(' */');
    o();
    o('#include <Arduino.h>');
    o('#if defined(__AVR__)');
    o('  #include <avr/pgmspace.h>');
    o('#endif');
    o('#ifndef pgm_read_ptr');
    o('  #define pgm_read_ptr(addr) (*(const void * const *)(addr))');
    o('#endif');
    o('#ifndef pgm_read_dword');
    o('  #define pgm_read_dword(addr) (*(const uint32_t *)(addr))');
    o('#endif');
    o('#if !defined(__AVR__) && !defined(ESP8266) && !defined(strncpy_P)');
    o('  #define strncpy_P(dst, src, n) strncpy((dst), (src), (n))');
    o('#endif');
    o();

    /* ---------- Library layar ---------- */
    if (display.type === 'lcd') {
      o('#include <Wire.h>');
      o('#include <LiquidCrystal_I2C.h>');
    } else if (display.type === 'oled') {
      o('#include <Wire.h>');
      o('#include <Adafruit_GFX.h>');
      o('#include <Adafruit_SSD1306.h>');
    } else {
      o('#include <SPI.h>');
      o('#include <MD_Parola.h>');
      o('#include <MD_MAX72xx.h>');
    }
    o();

    /* ---------- Konfigurasi ---------- */
    o('// ---------------- Konfigurasi ----------------');
    o('#define ANIM_STATIC     0');
    o('#define ANIM_MARQUEE    1');
    o('#define ANIM_FLASH      2');
    o('#define ANIM_BLINK      3');
    o('#define ANIM_SLIDE      4');
    o('#define ANIM_TYPEWRITER 5');
    o('#define ANIM_WORD       6');
    o();
    o('#define ANIM_MODE     ' + padR(animConst(anim.id), 16) + '// ganti untuk mencoba animasi lain');
    o('#define ANIM_SPEED    ' + padR(speed + 'UL', 16) + '// ms per langkah animasi');
    o('#define BLINK_OFF_MS  ((ANIM_SPEED > 240UL) ? 120UL : (ANIM_SPEED / 2UL))');
    o('#define SYNC_PIN      ' + padR(syncPin, 16) + '// tombol ke GND (INPUT_PULLUP)');
    o('#define AUTO_START    ' + padR(cfg.autoStart ? '1' : '0', 16) + '// 1 = mulai otomatis saat menyala');
    o('#define HOLD_TEXT     ' + padR(cfg.holdText === false ? '0' : '1', 16) + '// 1 = teks tetap tampil sampai baris berikutnya');
    o('#define SERIAL_BAUD   ' + board.baud);
    o('#define DEBOUNCE_MS   30UL');
    o('#define END_HOLD_MS   ' + END_HOLD_MS + 'UL');
    o();

    if (display.type === 'lcd') {
      o('#define LCD_ADDR  ' + hexAddr(cfg.i2cAddr || display.addr));
      o('#define COLS      ' + display.cols);
      o('#define ROWS      ' + display.rows);
      o('#define MARQ_ROW  ((ROWS - 1) / 2)   // baris untuk running text / slide');
      o('LiquidCrystal_I2C lcd(LCD_ADDR, COLS, ROWS);');
    } else if (display.type === 'oled') {
      o('#define OLED_ADDR ' + hexAddr(cfg.i2cAddr || display.addr));
      o('#define SCREEN_W  ' + display.w);
      o('#define SCREEN_H  ' + display.h);
      o('Adafruit_SSD1306 display(SCREEN_W, SCREEN_H, &Wire, -1);');
    } else {
      o('#define HARDWARE_TYPE MD_MAX72XX::FC16_HW');
      o('#define MAX_DEVICES   ' + modules);
      o('#define CS_PIN        ' + csPin);
      o('#define MAX_COLS      (MAX_DEVICES * 8)');
      o('#define COL_MS        ((ANIM_SPEED / 6UL) > 0 ? (ANIM_SPEED / 6UL) : 1UL)   // ms per kolom LED');
      o('MD_Parola P = MD_Parola(HARDWARE_TYPE, CS_PIN, MAX_DEVICES);');
    }
    o();

    /* ---------- Data lirik ---------- */
    o('// ---------------- Data lirik (PROGMEM) ----------------');
    o('#define LYRIC_COUNT ' + cues.length);
    o('#define TEXT_MAX    ' + textMax + '   // panjang teks terpanjang');
    o('#define SONG_END_MS ' + songEnd + 'UL');
    o();
    var w = String(cues.length - 1).length;
    cues.forEach(function (c, i) {
      o('const char L_' + padL(i, w) + '[] PROGMEM = ' + cString(c.text) + ';');
    });
    o();
    o('const char * const LYRICS[LYRIC_COUNT] PROGMEM = {');
    chunk(cues.map(function (_, i) { return 'L_' + padL(i, w); }), 8).forEach(function (row, ri, all) {
      o('  ' + row.join(', ') + (ri < all.length - 1 ? ',' : ''));
    });
    o('};');
    o();
    o('// waktu mulai / selesai tiap baris (ms sejak tombol SYNC ditekan)');
    o('const uint32_t T_START[LYRIC_COUNT] PROGMEM = {');
    chunk(cues.map(function (c) { return String(c.start); }), 8).forEach(function (row, ri, all) {
      o('  ' + row.join(', ') + (ri < all.length - 1 ? ',' : ''));
    });
    o('};');
    o('const uint32_t T_END[LYRIC_COUNT] PROGMEM = {');
    chunk(cues.map(function (c) { return String(c.end); }), 8).forEach(function (row, ri, all) {
      o('  ' + row.join(', ') + (ri < all.length - 1 ? ',' : ''));
    });
    o('};');
    o();

    /* ---------- Runtime ---------- */
    o('// ---------------- State ----------------');
    o('char buf[TEXT_MAX + 1];          // teks baris aktif (disalin dari PROGMEM)');
    o('uint8_t lineLen = 0;');
    o('uint8_t lineMode = ANIM_MODE;    // mode efektif baris ini');
    o('int curIdx = -2;                 // -2 = belum ada, -1 = jeda tanpa lirik');
    o('long lastState = -1;             // deteksi perubahan → anti flicker');
    o('#define REVEAL_MODE (lineMode == ANIM_TYPEWRITER || lineMode == ANIM_WORD)');
    o('bool running = false;');
    o('unsigned long t0 = 0;            // millis() saat SYNC ditekan');
    o('unsigned long lineStart = 0;');
    o('unsigned long revealMs = ANIM_SPEED; // jeda typewriter / per kata (disesuaikan durasi baris)');
    o();

    if (display.type !== 'max') {
      o('#define MAX_LINES 8');
      o('uint8_t lnStart[MAX_LINES];');
      o('uint8_t lnLen[MAX_LINES];');
      o('uint8_t lnCount = 0;');
      o();
      o('// Pecah buf per kata menjadi maksimal maxRows baris selebar cols karakter.');
      o('// Return true jika seluruh teks muat.');
      o('bool layoutText(uint8_t cols, uint8_t maxRows) {');
      o('  uint8_t i = 0;');
      o('  lnCount = 0;');
      o('  while (i < lineLen && lnCount < maxRows) {');
      o("    while (i < lineLen && buf[i] == ' ') i++;");
      o('    if (i >= lineLen) break;');
      o('    uint8_t start = i, j = i, end;');
      o('    int lastSpace = -1;');
      o('    while (j < lineLen && (uint8_t)(j - start) < cols) {');
      o("      if (buf[j] == ' ') lastSpace = j;");
      o('      j++;');
      o('    }');
      o('    if (j >= lineLen)                { end = lineLen; i = lineLen; }');
      o("    else if (buf[j] == ' ')          { end = j; i = j; }");
      o('    else if (lastSpace > (int)start) { end = (uint8_t)lastSpace; i = end; }');
      o('    else                             { end = j; i = j; }');
      o("    while (end > start && buf[end - 1] == ' ') end--;");
      o('    lnStart[lnCount] = start;');
      o('    lnLen[lnCount] = end - start;');
      o('    lnCount++;');
      o('  }');
      o("  while (i < lineLen && buf[i] == ' ') i++;");
      o('  return i >= lineLen;');
      o('}');
      o();
    }

    o('uint8_t countWords() {');
    o('  uint8_t n = 0;');
    o('  for (uint8_t i = 0; i < lineLen; i++) {');
    o("    if (buf[i] != ' ' && (i == 0 || buf[i - 1] == ' ')) n++;");
    o('  }');
    o('  return n;');
    o('}');
    o();
    o('// Indeks akhir kata ke-k (teks yang tampil = buf[0..cut))');
    o('uint8_t wordCut(unsigned long k) {');
    o('  uint8_t i = 0;');
    o('  unsigned long w = 0;');
    o('  while (i < lineLen) {');
    o("    while (i < lineLen && buf[i] == ' ') i++;");
    o('    if (i >= lineLen) break;');
    o("    while (i < lineLen && buf[i] != ' ') i++;");
    o('    if (++w >= k) break;');
    o('  }');
    o('  return i;');
    o('}');
    o();
    o('// Langkah animasi bersama: flash / blink / typewriter / per kata / statis');
    o('long commonState(unsigned long el) {');
    o('  unsigned long step = el / ANIM_SPEED;');
    o('  switch (lineMode) {');
    o('    case ANIM_FLASH:      return (step % 2UL == 0) ? 1 : 0;');
    o('    case ANIM_BLINK:      return ((el % ANIM_SPEED) < (ANIM_SPEED - BLINK_OFF_MS)) ? 1 : 0;');
    o('    case ANIM_TYPEWRITER: {');
    o('      unsigned long n = el / revealMs + 1UL;');
    o('      return (n < lineLen) ? (long)n : (long)lineLen;');
    o('    }');
    o('    case ANIM_WORD:       return wordCut(el / revealMs + 1UL);');
    o('    default:              return 1;');
    o('  }');
    o('}');
    o();

    if (display.type === 'lcd') emitLCD(o, msg);
    else if (display.type === 'oled') emitOLED(o, msg);
    else emitMAX(o, msg);

    /* ---------- Scheduler ---------- */
    o('// ---------------- Scheduler ----------------');
    o('void loadLine(int i) {');
    o('  const char *p = (const char *)pgm_read_ptr(&LYRICS[i]);');
    o('  strncpy_P(buf, p, TEXT_MAX);');
    o("  buf[TEXT_MAX] = '\\0';");
    o('  lineLen = strlen(buf);');
    o('  lineStart = pgm_read_dword(&T_START[i]);');
    o('  prepareLine();');
    o('  // typewriter / per kata dipercepat otomatis agar selesai di 3/4 durasi baris');
    o('  revealMs = ANIM_SPEED;');
    o('  if (lineMode == ANIM_TYPEWRITER || lineMode == ANIM_WORD) {');
    o('    unsigned long units = (lineMode == ANIM_WORD) ? countWords() : lineLen;');
    o('    unsigned long dur = pgm_read_dword(&T_END[i]) - lineStart;');
    o('    unsigned long fit = (dur * 3UL / 4UL) / (units ? units : 1UL);');
    o('    if (fit < revealMs) revealMs = fit;');
    o('    if (revealMs < 1UL) revealMs = 1UL;');
    o('  }');
    o('}');
    o();
    o('// Baris aktif = baris terakhir yang sudah mulai (T_START terurut naik).');
    o('// HOLD_TEXT 1: teks ditahan sampai baris berikutnya; 0: hilang di T_END.');
    o('int findLine(unsigned long t) {');
    o('  int found = -1;');
    o('  if (curIdx >= 0 && t >= pgm_read_dword(&T_START[curIdx]) &&');
    o('      (curIdx + 1 >= LYRIC_COUNT || t < pgm_read_dword(&T_START[curIdx + 1]))) {');
    o('    found = curIdx;');
    o('  } else {');
    o('    for (int i = 0; i < LYRIC_COUNT; i++) {');
    o('      if (t < pgm_read_dword(&T_START[i])) break;');
    o('      found = i;');
    o('    }');
    o('  }');
    o('#if !HOLD_TEXT');
    o('  if (found >= 0 && t >= pgm_read_dword(&T_END[found])) found = -1;');
    o('#endif');
    o('  return found;');
    o('}');
    o();
    o('void startSong(unsigned long at) {');
    o('  t0 = at;');
    o('  running = true;');
    o('  curIdx = -2;');
    o('  lastState = -1;');
    o('  clearScreen();');
    o('  Serial.println(F("[Ardu-Teks] SYNC: lagu dimulai"));');
    o('}');
    o();
    o('bool btnLast = HIGH, btnStable = HIGH;');
    o('unsigned long btnChanged = 0;');
    o();
    o('void handleButton() {');
    o('  bool r = digitalRead(SYNC_PIN);');
    o('  unsigned long now = millis();');
    o('  if (r != btnLast) { btnLast = r; btnChanged = now; }');
    o('  if (r != btnStable && now - btnChanged >= DEBOUNCE_MS) {');
    o('    btnStable = r;');
    o('    if (btnStable == LOW) startSong(btnChanged);   // t0 = saat tombol mulai ditekan');
    o('  }');
    o('}');
    o();
    o('void setup() {');
    o('  Serial.begin(SERIAL_BAUD);');
    o('  pinMode(SYNC_PIN, INPUT_PULLUP);');
    o('  displayBegin();');
    o('  showMessage("' + msg.ready + '");');
    o('  Serial.println(F("[Ardu-Teks] siap. Tekan tombol SYNC saat lagu mulai."));');
    o('#if AUTO_START');
    o('  startSong(millis());');
    o('#endif');
    o('}');
    o();
    o('void loop() {');
    o('  handleButton();');
    o('  if (!running) return;');
    o();
    o('  unsigned long t = millis() - t0;');
    o('  if (t > SONG_END_MS + END_HOLD_MS) {');
    o('    running = false;');
    o('    showMessage("' + msg.end + '");');
    o('    Serial.println(F("[Ardu-Teks] selesai. Tekan SYNC untuk mengulang."));');
    o('    return;');
    o('  }');
    o();
    o('  int idx = findLine(t);');
    o('  if (idx != curIdx) {              // baris berganti');
    o('    curIdx = idx;');
    o('    lastState = -1;');
    o('    if (idx >= 0) {');
    o('      loadLine(idx);');
    o('      Serial.print(F("[")); Serial.print(t); Serial.print(F(" ms] ")); Serial.println(buf);');
    o('    } else {');
    o('      clearScreen();');
    o('    }');
    o('  }');
    o('  if (idx < 0) return;');
    o();
    o('  long st = computeState(t - lineStart);');
    o('  if (st != lastState) {            // gambar ulang hanya jika berubah');
    o('    lastState = st;');
    o('    renderState(st);');
    o('  }');
    o('  animateTick();');
    o('}');

    var flashBytes = cues.reduce(function (s, c) { return s + c.text.length + 1; }, 0) + cues.length * (8 + (board.family === 'avr' ? 2 : 4));

    return {
      code: L.join('\n') + '\n',
      filename: 'arduteks_' + board.id + '_' + display.id + '.ino',
      info: {
        prep: prep, speed: speed, wiring: wiring, libs: libs,
        flashBytes: flashBytes, textMax: textMax, songEnd: songEnd
      }
    };
  }

  /* ---------------- Bagian khusus layar ---------------- */

  function emitLCD(o) {
    o('// ---------------- LCD ' + 'karakter ----------------');
    o('char rowBuf[COLS + 1];');
    o();
    o('void displayBegin() {');
    o('  lcd.init();');
    o('  lcd.backlight();');
    o('  lcd.clear();');
    o('}');
    o();
    o('void clearScreen() { lcd.clear(); }');
    o();
    o('void showMessage(const char *msg) {');
    o('  lcd.clear();');
    o('  uint8_t len = strlen(msg);');
    o('  if (len > COLS) len = COLS;');
    o('  lcd.setCursor((COLS - len) / 2, MARQ_ROW);   // teks di tengah');
    o('  for (uint8_t k = 0; k < len; k++) lcd.write(msg[k]);');
    o('}');
    o();
    o('void prepareLine() {');
    o('  lineMode = ANIM_MODE;');
    o('  if (lineMode == ANIM_SLIDE && lineLen > COLS) lineMode = ANIM_MARQUEE;  // terlalu panjang untuk berhenti di tengah');
    o('  layoutText(COLS, ROWS);');
    o('}');
    o();
    o('long computeState(unsigned long el) {');
    o('  unsigned long step = el / ANIM_SPEED;');
    o('  if (lineMode == ANIM_MARQUEE) {');
    o('    return (long)(step % (unsigned long)(lineLen + COLS));          // offset jendela');
    o('  }');
    o('  if (lineMode == ANIM_SLIDE) {');
    o('    long target = (COLS - (long)lineLen) / 2;                       // posisi tengah');
    o('    if (step >= (unsigned long)(COLS - target)) return target;');
    o('    return (long)COLS - (long)step;');
    o('  }');
    o('  return commonState(el);');
    o('}');
    o();
    o('void renderState(long st) {');
    o('  uint8_t row0 = (ROWS - lnCount) / 2;                              // tengah vertikal');
    o('  for (uint8_t r = 0; r < ROWS; r++) {');
    o("    memset(rowBuf, ' ', COLS);");
    o("    rowBuf[COLS] = '\\0';");
    o('    if (lineMode == ANIM_MARQUEE || lineMode == ANIM_SLIDE) {');
    o('      if (r == MARQ_ROW) {');
    o('        long x = (lineMode == ANIM_MARQUEE) ? (long)COLS - st : st;');
    o('        for (uint8_t k = 0; k < lineLen; k++) {');
    o('          long c = x + k;');
    o('          if (c >= 0 && c < COLS) rowBuf[c] = buf[k];');
    o('        }');
    o('      }');
    o('    } else if (st > 0 && r >= row0 && r < row0 + lnCount) {');
    o('      uint8_t li = r - row0;');
    o('      uint8_t col = (COLS - lnLen[li]) / 2;                          // setCursor((COLS-len)/2, row)');
    o('      for (uint8_t k = 0; k < lnLen[li]; k++) {');
    o('        uint8_t bi = lnStart[li] + k;');
    o('        if (REVEAL_MODE && bi >= st) break;');
    o('        rowBuf[col + k] = buf[bi];');
    o('      }');
    o('    }');
    o('    lcd.setCursor(0, r);            // tulis satu baris penuh → tanpa clear, tanpa flicker');
    o('    lcd.print(rowBuf);');
    o('  }');
    o('}');
    o();
    o('void animateTick() {}');
    o();
  }

  function emitOLED(o) {
    o('// ---------------- OLED SSD1306 ----------------');
    o('uint8_t txtSize = 1;   // 1 = 6x8 px per huruf, 2 = 12x16 px');
    o();
    o('void displayBegin() {');
    o('  if (!display.begin(SSD1306_SWITCHCAPVCC, OLED_ADDR)) {');
    o('    Serial.println(F("[Ardu-Teks] OLED tidak terdeteksi. Cek alamat I2C & kabel."));');
    o('    for (;;) delay(1000);');
    o('  }');
    o('  display.setTextColor(SSD1306_WHITE);');
    o('  display.setTextWrap(false);');
    o('  display.clearDisplay();');
    o('  display.display();');
    o('}');
    o();
    o('void clearScreen() {');
    o('  display.clearDisplay();');
    o('  display.display();');
    o('}');
    o();
    o('void showMessage(const char *msg) {');
    o('  display.clearDisplay();');
    o('  display.setTextSize(1);');
    o('  int16_t len = strlen(msg);');
    o('  display.setCursor((SCREEN_W - len * 6) / 2, (SCREEN_H - 8) / 2);   // teks di tengah');
    o('  display.print(msg);');
    o('  display.display();');
    o('}');
    o();
    o('void prepareLine() {');
    o('  lineMode = ANIM_MODE;');
    o('  if (lineMode == ANIM_SLIDE) {');
    o('    if (lineLen * 12 <= SCREEN_W)     txtSize = 2;');
    o('    else if (lineLen * 6 <= SCREEN_W) txtSize = 1;');
    o('    else lineMode = ANIM_MARQUEE;     // terlalu panjang untuk berhenti di tengah');
    o('  }');
    o('  if (lineMode == ANIM_MARQUEE) {');
    o('    txtSize = 2;');
    o('  } else if (lineMode != ANIM_SLIDE) {');
    o('    txtSize = 2;                                                    // huruf besar jika muat');
    o('    if (!layoutText(SCREEN_W / 12, SCREEN_H / 16)) {');
    o('      txtSize = 1;');
    o('      layoutText(SCREEN_W / 6, SCREEN_H / 8);');
    o('    }');
    o('  }');
    o('}');
    o();
    o('long computeState(unsigned long el) {');
    o('  unsigned long cw = 6UL * txtSize;                                 // lebar 1 huruf (px)');
    o('  if (lineMode == ANIM_MARQUEE) {');
    o('    unsigned long px = el * cw / ANIM_SPEED;                         // geser halus per piksel');
    o('    return (long)(px % ((unsigned long)lineLen * cw + SCREEN_W));');
    o('  }');
    o('  if (lineMode == ANIM_SLIDE) {');
    o('    unsigned long px = el * cw / ANIM_SPEED;');
    o('    long target = (SCREEN_W - (long)lineLen * (long)cw) / 2;        // posisi tengah');
    o('    if (px >= (unsigned long)(SCREEN_W - target)) return target;');
    o('    return (long)SCREEN_W - (long)px;');
    o('  }');
    o('  return commonState(el);');
    o('}');
    o();
    o('void renderState(long st) {');
    o('  display.clearDisplay();');
    o('  display.setTextSize(txtSize);');
    o('  if (lineMode == ANIM_MARQUEE || lineMode == ANIM_SLIDE) {');
    o('    long x = (lineMode == ANIM_MARQUEE) ? (long)SCREEN_W - st : st;');
    o('    display.setCursor((int16_t)x, (SCREEN_H - 8 * txtSize) / 2);');
    o('    display.print(buf);');
    o('  } else if (st > 0) {');
    o('    int16_t lh = 8 * txtSize;');
    o('    int16_t y = (SCREEN_H - lnCount * lh) / 2;                      // tengah vertikal');
    o('    for (uint8_t li = 0; li < lnCount; li++, y += lh) {');
    o('      display.setCursor((SCREEN_W - lnLen[li] * 6 * txtSize) / 2, y);  // setCursor((W-len*6)/2, y)');
    o('      for (uint8_t k = 0; k < lnLen[li]; k++) {');
    o('        uint8_t bi = lnStart[li] + k;');
    o('        if (REVEAL_MODE && bi >= st) break;');
    o('        display.write(buf[bi]);');
    o('      }');
    o('    }');
    o('  }');
    o('  display.display();');
    o('}');
    o();
    o('void animateTick() {}');
    o();
  }

  function emitMAX(o) {
    o('// ---------------- MAX7219 (MD_Parola) ----------------');
    o('char shown[TEXT_MAX + 8];');
    o('bool parolaMode = false;   // true = animasi dijalankan oleh MD_Parola');
    o('bool settled = false;');
    o();
    o('void displayBegin() {');
    o('  P.begin();');
    o('  P.setIntensity(4);');
    o('  P.setTextAlignment(PA_CENTER);');
    o('  P.displayClear();');
    o('}');
    o();
    o('void clearScreen() { P.displayClear(); }');
    o();
    o('void showMessage(const char *msg) {');
    o('  strncpy(shown, msg, sizeof(shown) - 1);');
    o("  shown[sizeof(shown) - 1] = '\\0';");
    o('  P.setTextAlignment(PA_CENTER);');
    o('  P.write(shown);');
    o('}');
    o();
    o('void prepareLine() {');
    o('  lineMode = ANIM_MODE;');
    o('  if ((uint16_t)lineLen * 6 > MAX_COLS + 1) lineMode = ANIM_MARQUEE;   // lebih lebar dari layar → running text');
    o('  parolaMode = (lineMode == ANIM_MARQUEE || lineMode == ANIM_SLIDE);');
    o('  settled = false;');
    o('  P.displayClear();');
    o('  if (lineMode == ANIM_MARQUEE) {');
    o('    P.displayText(buf, PA_LEFT, COL_MS, 0, PA_SCROLL_LEFT, PA_SCROLL_LEFT);');
    o('  } else if (lineMode == ANIM_SLIDE) {');
    o('    P.displayText(buf, PA_CENTER, COL_MS, 60000, PA_SCROLL_LEFT, PA_NO_EFFECT);');
    o('  }');
    o('}');
    o();
    o('long computeState(unsigned long el) {');
    o('  if (parolaMode) return 0;          // digerakkan oleh P.displayAnimate()');
    o('  return commonState(el);');
    o('}');
    o();
    o('void renderState(long st) {');
    o('  if (parolaMode) return;');
    o('  if (st <= 0) { P.displayClear(); return; }');
    o('  uint8_t n = REVEAL_MODE ? (uint8_t)st : lineLen;');
    o('  memcpy(shown, buf, n);');
    o("  shown[n] = '\\0';");
    o('  P.setTextAlignment(PA_CENTER);    // teks di tengah');
    o('  P.write(shown);');
    o('}');
    o();
    o('void animateTick() {');
    o('  if (!parolaMode) return;');
    o('  if (P.displayAnimate()) {');
    o('    if (lineMode == ANIM_MARQUEE) {');
    o('      P.displayReset();              // ulangi running text');
    o('    } else if (!settled) {');
    o('      settled = true;                // slide selesai → kunci di tengah');
    o('      strcpy(shown, buf);');
    o('      P.setTextAlignment(PA_CENTER);');
    o('      P.write(shown);');
    o('    }');
    o('  }');
    o('}');
    o();
  }

  /* ---------------- util ---------------- */

  function animConst(id) {
    return {
      'static': 'ANIM_STATIC', marquee: 'ANIM_MARQUEE', flash: 'ANIM_FLASH',
      blink: 'ANIM_BLINK', slide: 'ANIM_SLIDE', typewriter: 'ANIM_TYPEWRITER', word: 'ANIM_WORD'
    }[id] || 'ANIM_STATIC';
  }
  function padR(s, n) { s = String(s); while (s.length < n) s += ' '; return s; }
  function padL(s, n) { s = String(s); while (s.length < n) s = '0' + s; return s; }
  function chunk(arr, n) {
    var out = [];
    for (var i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
    return out;
  }

  AT.Codegen = {
    generate: generate,
    sanitize: sanitize,
    prepareCues: prepareCues,
    idleMessages: idleMessages,
    TEXT_LIMIT: TEXT_LIMIT,
    END_HOLD_MS: END_HOLD_MS
  };
})(window.ArduTeks = window.ArduTeks || {});
