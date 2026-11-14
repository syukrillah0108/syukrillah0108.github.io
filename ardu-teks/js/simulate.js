/* Ardu-Teks — simulasi layar
 *  1. Font bitmap 5x7 (ASCII 32..126)
 *  2. Engine: cermin 1:1 dari logika .ino (layoutText, computeState, renderState)
 *  3. Renderer canvas: LCD karakter, OLED SSD1306, LED matrix MAX7219
 */
(function (AT) {
  'use strict';

  /* =========================================================
   * 1. FONT 5x7 — 5 kolom per karakter, bit 0 = baris paling atas
   * ========================================================= */
  var FONT_DATA = [
    0x00,0x00,0x00,0x00,0x00, 0x00,0x00,0x5F,0x00,0x00, 0x00,0x07,0x00,0x07,0x00, 0x14,0x7F,0x14,0x7F,0x14, // spasi ! " #
    0x24,0x2A,0x7F,0x2A,0x12, 0x23,0x13,0x08,0x64,0x62, 0x36,0x49,0x55,0x22,0x50, 0x00,0x05,0x03,0x00,0x00, // $ % & '
    0x00,0x1C,0x22,0x41,0x00, 0x00,0x41,0x22,0x1C,0x00, 0x08,0x2A,0x1C,0x2A,0x08, 0x08,0x08,0x3E,0x08,0x08, // ( ) * +
    0x00,0x50,0x30,0x00,0x00, 0x08,0x08,0x08,0x08,0x08, 0x00,0x60,0x60,0x00,0x00, 0x20,0x10,0x08,0x04,0x02, // , - . /
    0x3E,0x51,0x49,0x45,0x3E, 0x00,0x42,0x7F,0x40,0x00, 0x42,0x61,0x51,0x49,0x46, 0x21,0x41,0x45,0x4B,0x31, // 0 1 2 3
    0x18,0x14,0x12,0x7F,0x10, 0x27,0x45,0x45,0x45,0x39, 0x3C,0x4A,0x49,0x49,0x30, 0x01,0x71,0x09,0x05,0x03, // 4 5 6 7
    0x36,0x49,0x49,0x49,0x36, 0x06,0x49,0x49,0x29,0x1E, 0x00,0x36,0x36,0x00,0x00, 0x00,0x56,0x36,0x00,0x00, // 8 9 : ;
    0x08,0x14,0x22,0x41,0x00, 0x14,0x14,0x14,0x14,0x14, 0x00,0x41,0x22,0x14,0x08, 0x02,0x01,0x51,0x09,0x06, // < = > ?
    0x32,0x49,0x79,0x41,0x3E, 0x7E,0x11,0x11,0x11,0x7E, 0x7F,0x49,0x49,0x49,0x36, 0x3E,0x41,0x41,0x41,0x22, // @ A B C
    0x7F,0x41,0x41,0x22,0x1C, 0x7F,0x49,0x49,0x49,0x41, 0x7F,0x09,0x09,0x09,0x01, 0x3E,0x41,0x49,0x49,0x7A, // D E F G
    0x7F,0x08,0x08,0x08,0x7F, 0x00,0x41,0x7F,0x41,0x00, 0x20,0x40,0x41,0x3F,0x01, 0x7F,0x08,0x14,0x22,0x41, // H I J K
    0x7F,0x40,0x40,0x40,0x40, 0x7F,0x02,0x0C,0x02,0x7F, 0x7F,0x04,0x08,0x10,0x7F, 0x3E,0x41,0x41,0x41,0x3E, // L M N O
    0x7F,0x09,0x09,0x09,0x06, 0x3E,0x41,0x51,0x21,0x5E, 0x7F,0x09,0x19,0x29,0x46, 0x46,0x49,0x49,0x49,0x31, // P Q R S
    0x01,0x01,0x7F,0x01,0x01, 0x3F,0x40,0x40,0x40,0x3F, 0x1F,0x20,0x40,0x20,0x1F, 0x3F,0x40,0x38,0x40,0x3F, // T U V W
    0x63,0x14,0x08,0x14,0x63, 0x07,0x08,0x70,0x08,0x07, 0x61,0x51,0x49,0x45,0x43, 0x00,0x7F,0x41,0x41,0x00, // X Y Z [
    0x02,0x04,0x08,0x10,0x20, 0x00,0x41,0x41,0x7F,0x00, 0x04,0x02,0x01,0x02,0x04, 0x40,0x40,0x40,0x40,0x40, // \ ] ^ _
    0x00,0x01,0x02,0x04,0x00, 0x20,0x54,0x54,0x54,0x78, 0x7F,0x48,0x44,0x44,0x38, 0x38,0x44,0x44,0x44,0x20, // ` a b c
    0x38,0x44,0x44,0x48,0x7F, 0x38,0x54,0x54,0x54,0x18, 0x08,0x7E,0x09,0x01,0x02, 0x0C,0x52,0x52,0x52,0x3E, // d e f g
    0x7F,0x08,0x04,0x04,0x78, 0x00,0x44,0x7D,0x40,0x00, 0x20,0x40,0x44,0x3D,0x00, 0x7F,0x10,0x28,0x44,0x00, // h i j k
    0x00,0x41,0x7F,0x40,0x00, 0x7C,0x04,0x18,0x04,0x78, 0x7C,0x08,0x04,0x04,0x78, 0x38,0x44,0x44,0x44,0x38, // l m n o
    0x7C,0x14,0x14,0x14,0x08, 0x08,0x14,0x14,0x18,0x7C, 0x7C,0x08,0x04,0x04,0x08, 0x48,0x54,0x54,0x54,0x20, // p q r s
    0x04,0x3F,0x44,0x40,0x20, 0x3C,0x40,0x40,0x20,0x7C, 0x1C,0x20,0x40,0x20,0x1C, 0x3C,0x40,0x30,0x40,0x3C, // t u v w
    0x44,0x28,0x10,0x28,0x44, 0x0C,0x50,0x50,0x50,0x3C, 0x44,0x64,0x54,0x4C,0x44, 0x00,0x08,0x36,0x41,0x00, // x y z {
    0x00,0x00,0x7F,0x00,0x00, 0x00,0x41,0x36,0x08,0x00, 0x08,0x04,0x08,0x10,0x08                              // | } ~
  ];

  var FONT = {};
  (function buildFont() {
    for (var c = 32; c <= 126; c++) {
      var o = (c - 32) * 5;
      FONT[String.fromCharCode(c)] = FONT_DATA.slice(o, o + 5);
    }
  })();

  /** Ambil glyph; null = tidak dikenal → harus DI-SKIP (tidak digambar). */
  function glyph(ch) {
    return Object.prototype.hasOwnProperty.call(FONT, ch) ? FONT[ch] : null;
  }

  /** Lebar proporsional (MAX7219 / gaya font MD_Parola): kolom kosong di kiri-kanan dipangkas */
  var propCache = {};
  function propGlyph(ch) {
    if (propCache[ch] !== undefined) return propCache[ch];
    var g = glyph(ch), res;
    if (!g) res = null;
    else if (ch === ' ') res = [0, 0];
    else {
      var a = 0, b = 4;
      while (a < 4 && g[a] === 0) a++;
      while (b > a && g[b] === 0) b--;
      res = g.slice(a, b + 1);
    }
    propCache[ch] = res;
    return res;
  }
  function propWidth(str) {
    var w = 0, n = 0;
    for (var i = 0; i < str.length; i++) {
      var g = propGlyph(str[i]);
      if (!g) continue;            // karakter tak dikenal di-skip
      w += g.length; n++;
    }
    return n ? w + (n - 1) : 0;
  }

  /* =========================================================
   * 2. ENGINE — cermin logika kode Arduino
   * ========================================================= */
  var A = { STATIC: 0, MARQUEE: 1, FLASH: 2, BLINK: 3, SLIDE: 4, TYPEWRITER: 5, WORD: 6 };
  function isReveal(mode) { return mode === A.TYPEWRITER || mode === A.WORD; }
  var idiv = function (a, b) { return Math.trunc(a / b); };

  /** = layoutText() di .ino */
  function layoutText(buf, cols, maxRows) {
    var len = buf.length, i = 0, lines = [];
    while (i < len && lines.length < maxRows) {
      while (i < len && buf[i] === ' ') i++;
      if (i >= len) break;
      var start = i, j = i, end, lastSpace = -1;
      while (j < len && (j - start) < cols) {
        if (buf[j] === ' ') lastSpace = j;
        j++;
      }
      if (j >= len) { end = len; i = len; }
      else if (buf[j] === ' ') { end = j; i = j; }
      else if (lastSpace > start) { end = lastSpace; i = end; }
      else { end = j; i = j; }
      while (end > start && buf[end - 1] === ' ') end--;
      lines.push({ start: start, len: end - start });
    }
    while (i < len && buf[i] === ' ') i++;
    return { lines: lines, fits: i >= len };
  }

  /**
   * = findLine() di .ino: baris terakhir yang sudah mulai (cue terurut start).
   * hold=false → baris hilang setelah waktu selesai (HOLD_TEXT 0).
   */
  function findLine(cues, t, hold) {
    var found = -1;
    for (var i = 0; i < cues.length; i++) {
      if (t < cues[i].start) break;
      found = i;
    }
    if (found >= 0 && hold === false && t >= cues[found].end) return -1;
    return found;
  }

  /** = countWords() di .ino */
  function countWords(buf) {
    var n = 0;
    for (var i = 0; i < buf.length; i++) if (buf[i] !== ' ' && (i === 0 || buf[i - 1] === ' ')) n++;
    return n;
  }

  /** = wordCut() di .ino */
  function wordCut(buf, k) {
    var len = buf.length, i = 0, w = 0;
    while (i < len) {
      while (i < len && buf[i] === ' ') i++;
      if (i >= len) break;
      while (i < len && buf[i] !== ' ') i++;
      if (++w >= k) break;
    }
    return i;
  }

  /** = perhitungan revealMs di loadLine() */
  function revealFor(mode, buf, dur, speed) {
    if (!isReveal(mode)) return speed;
    var units = mode === A.WORD ? countWords(buf) : buf.length;
    var fit = Math.floor(Math.floor(dur * 3 / 4) / (units || 1));
    return Math.max(1, Math.min(speed, fit));
  }

  /** = commonState() di .ino */
  function commonState(mode, el, speed, buf, reveal) {
    var step = Math.floor(el / speed), len = buf.length;
    switch (mode) {
      case A.FLASH: return step % 2 === 0 ? 1 : 0;
      case A.BLINK: return (el % speed) < (speed - AT.blinkOff(speed)) ? 1 : 0;
      case A.TYPEWRITER: { var n = Math.floor(el / reveal) + 1; return n < len ? n : len; }
      case A.WORD: return wordCut(buf, Math.floor(el / reveal) + 1);
      default: return 1;
    }
  }

  /**
   * Hitung frame pada waktu t (ms sejak SYNC).
   * dsp: {type, cols, rows, w, h, modules}
   * hold: tahan teks sampai baris berikutnya (default true)
   * @returns objek frame yang dipahami renderer
   */
  function computeFrame(dsp, cues, t, animCode, speed, hold) {
    var idx = findLine(cues, t, hold);
    if (idx < 0) return { type: dsp.type, idx: -1, empty: true };
    var cue = cues[idx];
    var ctx = { buf: cue.text, el: t - cue.start, dur: cue.end - cue.start, speed: speed, idx: idx };
    var f;
    if (dsp.type === 'lcd') f = lcdFrame(dsp, ctx, animCode);
    else if (dsp.type === 'oled') f = oledFrame(dsp, ctx, animCode);
    else f = maxFrame(dsp, ctx, animCode);
    f.held = t >= cue.end;
    return f;
  }

  function lcdFrame(dsp, ctx, mode) {
    var buf = ctx.buf, el = ctx.el, speed = ctx.speed, idx = ctx.idx;
    var COLS = dsp.cols, ROWS = dsp.rows, MARQ_ROW = idiv(ROWS - 1, 2);
    var len = buf.length;
    // prepareLine()
    if (mode === A.SLIDE && len > COLS) mode = A.MARQUEE;
    var lay = layoutText(buf, COLS, ROWS);
    var reveal = revealFor(mode, buf, ctx.dur, speed);
    // computeState()
    var step = Math.floor(el / speed), st;
    if (mode === A.MARQUEE) st = step % (len + COLS);
    else if (mode === A.SLIDE) {
      var target = idiv(COLS - len, 2);
      st = step >= COLS - target ? target : COLS - step;
    } else st = commonState(mode, el, speed, buf, reveal);
    // renderState()
    var rows = [];
    var row0 = idiv(ROWS - lay.lines.length, 2);
    for (var r = 0; r < ROWS; r++) {
      var row = new Array(COLS).fill(' ');
      if (mode === A.MARQUEE || mode === A.SLIDE) {
        if (r === MARQ_ROW) {
          var x = mode === A.MARQUEE ? COLS - st : st;
          for (var k = 0; k < len; k++) {
            var c = x + k;
            if (c >= 0 && c < COLS) row[c] = buf[k];
          }
        }
      } else if (st > 0 && r >= row0 && r < row0 + lay.lines.length) {
        var ln = lay.lines[r - row0];
        var col = idiv(COLS - ln.len, 2);
        for (var q = 0; q < ln.len; q++) {
          var bi = ln.start + q;
          if (isReveal(mode) && bi >= st) break;
          row[col + q] = buf[bi];
        }
      }
      rows.push(row.join(''));
    }
    return { type: 'lcd', idx: idx, mode: mode, state: st, rows: rows };
  }

  function oledFrame(dsp, ctx, mode) {
    var buf = ctx.buf, el = ctx.el, speed = ctx.speed, idx = ctx.idx;
    var W = dsp.w, H = dsp.h, len = buf.length, size = 1, lay = null;
    // prepareLine()
    if (mode === A.SLIDE) {
      if (len * 12 <= W) size = 2;
      else if (len * 6 <= W) size = 1;
      else mode = A.MARQUEE;
    }
    if (mode === A.MARQUEE) size = 2;
    else if (mode !== A.SLIDE) {
      size = 2;
      lay = layoutText(buf, idiv(W, 12), idiv(H, 16));
      if (!lay.fits) { size = 1; lay = layoutText(buf, idiv(W, 6), idiv(H, 8)); }
    }
    var reveal = revealFor(mode, buf, ctx.dur, speed);
    // computeState()
    var cw = 6 * size, st;
    if (mode === A.MARQUEE) {
      st = Math.floor(el * cw / speed) % (len * cw + W);
    } else if (mode === A.SLIDE) {
      var px = Math.floor(el * cw / speed);
      var target = idiv(W - len * cw, 2);
      st = px >= W - target ? target : W - px;
    } else st = commonState(mode, el, speed, buf, reveal);
    // renderState()
    var ops = [];
    if (mode === A.MARQUEE || mode === A.SLIDE) {
      ops.push({ x: mode === A.MARQUEE ? W - st : st, y: idiv(H - 8 * size, 2), size: size, text: buf });
    } else if (st > 0) {
      var lh = 8 * size, y = idiv(H - lay.lines.length * lh, 2);
      lay.lines.forEach(function (ln) {
        var s = '';
        for (var k = 0; k < ln.len; k++) {
          var bi = ln.start + k;
          if (isReveal(mode) && bi >= st) break;
          s += buf[bi];
        }
        ops.push({ x: idiv(W - ln.len * 6 * size, 2), y: y, size: size, text: s });
        y += lh;
      });
    }
    return { type: 'oled', idx: idx, mode: mode, state: st, ops: ops };
  }

  function maxFrame(dsp, ctx, mode) {
    var buf = ctx.buf, el = ctx.el, speed = ctx.speed, idx = ctx.idx;
    var COLS = dsp.modules * 8, len = buf.length;
    var colMs = Math.max(1, Math.floor(speed / 6));      // COL_MS
    // prepareLine()
    if (len * 6 > COLS + 1) mode = A.MARQUEE;
    var text = buf, x;
    var w = propWidth(buf);
    if (mode === A.MARQUEE) {
      // MD_Parola PA_SCROLL_LEFT masuk + keluar, lalu displayReset()
      var col = Math.floor(el / colMs);
      x = COLS - (col % (COLS + w));
    } else if (mode === A.SLIDE) {
      var c2 = Math.floor(el / colMs);
      var center = idiv(COLS - w, 2);
      x = Math.max(COLS - c2, center);                    // meluncur lalu "settle" di tengah
    } else {
      var st = commonState(mode, el, speed, buf, revealFor(mode, buf, ctx.dur, speed));
      if (st <= 0) return { type: 'max', idx: idx, mode: mode, state: 0, text: '', x: 0 };
      text = isReveal(mode) ? buf.slice(0, st) : buf;
      x = idiv(COLS - propWidth(text), 2);                 // PA_CENTER
      return { type: 'max', idx: idx, mode: mode, state: st, text: text, x: x };
    }
    return { type: 'max', idx: idx, mode: mode, state: x, text: text, x: x };
  }

  /* =========================================================
   * 3. RENDERER CANVAS
   * ========================================================= */

  var THEMES = {
    lcd: { bezel: '#14261a', bezelEdge: '#2b4a31', screen: '#7fae2a', screen2: '#6d9a1f', off: 'rgba(28,60,12,0.13)', on: '#16310b' },
    oled: { bezel: '#0b0d10', bezelEdge: '#2a2f38', screen: '#000000', off: '#07090b', on: '#f4f8ff' },
    max: { pcb: '#0f2a4a', pcbEdge: '#1d4372', module: '#0b0b0d', off: '#3a0f0f', on: '#ff3b2a', glow: '#ff8a66' }
  };

  /**
   * @param {HTMLCanvasElement} canvas
   * @param {object} dsp {type, cols, rows, w, h, modules}
   */
  function Renderer(canvas, dsp) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dsp = dsp;
    this.u = 2;
  }

  /** Ukuran dasar dalam "unit" (titik/piksel/LED) termasuk bingkai */
  Renderer.prototype.baseSize = function () {
    var d = this.dsp;
    if (d.type === 'lcd') {
      // sel 5x8 titik, jarak 1 titik; padding 4, bingkai 5
      return { w: d.cols * 6 - 1 + 2 * 4 + 2 * 5, h: d.rows * 9 - 1 + 2 * 4 + 2 * 5 };
    }
    if (d.type === 'oled') return { w: d.w + 2 * 6, h: d.h + 2 * 6 };
    var cols = d.modules * 8;
    // tiap LED 1 unit, celah modul 0.5 unit, bingkai 1 unit → hitung dalam setengah unit
    return { w: cols + (d.modules - 1) * 0.5 + 2, h: 8 + 2 };
  };

  /**
   * Hitung skala integer agar piksel tajam dan pas di wadah.
   * @param {number} availCss lebar tersedia (CSS px)
   * @param {number} maxCss batas lebar agar tetap compact
   */
  Renderer.prototype.fit = function (availCss, maxCss) {
    var dpr = Math.max(1, Math.round(window.devicePixelRatio || 1));
    var base = this.baseSize();
    var limit = Math.min(availCss, maxCss || 640) * dpr;
    var minU = this.dsp.type === 'max' ? 4 : 1;
    var u = Math.max(minU, Math.floor(limit / base.w));
    if (this.dsp.type === 'max') u = Math.min(u, 16 * dpr);
    this.u = u;
    var wPx = Math.round(base.w * u), hPx = Math.round(base.h * u);
    this.canvas.width = wPx;
    this.canvas.height = hPx;
    this.canvas.style.width = (wPx / dpr) + 'px';
    this.canvas.style.height = (hPx / dpr) + 'px';
  };

  Renderer.prototype.draw = function (frame) {
    var d = this.dsp;
    if (d.type === 'lcd') this.drawLCD(frame);
    else if (d.type === 'oled') this.drawOLED(frame);
    else this.drawMAX(frame);
  };

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  Renderer.prototype.drawLCD = function (frame) {
    var ctx = this.ctx, u = this.u, d = this.dsp, th = THEMES.lcd;
    var W = this.canvas.width, H = this.canvas.height;
    var B = 5 * u, P = 4 * u;
    ctx.fillStyle = th.bezel;
    roundRect(ctx, 0, 0, W, H, 2 * u); ctx.fill();
    ctx.strokeStyle = th.bezelEdge; ctx.lineWidth = Math.max(1, u >> 1);
    roundRect(ctx, u, u, W - 2 * u, H - 2 * u, 2 * u); ctx.stroke();
    var sx = B, sy = B, sw = W - 2 * B, sh = H - 2 * B;
    var grad = ctx.createLinearGradient(0, sy, 0, sy + sh);
    grad.addColorStop(0, th.screen); grad.addColorStop(1, th.screen2);
    ctx.fillStyle = grad;
    ctx.fillRect(sx, sy, sw, sh);
    var dot = u >= 3 ? u - 1 : u;
    var rows = frame && frame.rows;
    for (var r = 0; r < d.rows; r++) {
      var line = rows ? rows[r] : '';
      for (var c = 0; c < d.cols; c++) {
        var cx = sx + P + c * 6 * u, cy = sy + P + r * 9 * u;
        var ch = line ? line[c] : ' ';
        var g = ch ? glyph(ch) : null;     // tak dikenal → null → sel kosong
        for (var px = 0; px < 5; px++) {
          var colBits = g ? g[px] : 0;
          for (var py = 0; py < 8; py++) {
            var on = py < 7 && (colBits >> py) & 1;
            ctx.fillStyle = on ? th.on : th.off;
            ctx.fillRect(cx + px * u, cy + py * u, dot, dot);
          }
        }
      }
    }
  };

  Renderer.prototype.drawOLED = function (frame) {
    var ctx = this.ctx, u = this.u, d = this.dsp, th = THEMES.oled;
    var W = this.canvas.width, H = this.canvas.height, B = 6 * u;
    ctx.fillStyle = th.bezel;
    roundRect(ctx, 0, 0, W, H, 3 * u); ctx.fill();
    ctx.strokeStyle = th.bezelEdge; ctx.lineWidth = Math.max(1, u >> 1);
    roundRect(ctx, 2 * u, 2 * u, W - 4 * u, H - 4 * u, 2 * u); ctx.stroke();
    ctx.fillStyle = th.screen;
    ctx.fillRect(B, B, d.w * u, d.h * u);
    // framebuffer 1-bit
    var fb = new Uint8Array(d.w * d.h);
    if (frame && frame.ops) {
      frame.ops.forEach(function (op) {
        var x = op.x;
        for (var i = 0; i < op.text.length; i++, x += 6 * op.size) {
          var g = glyph(op.text[i]);
          if (!g) continue;                // karakter tak dikenal di-skip
          if (x >= d.w || x + 6 * op.size <= 0) continue;
          for (var gx = 0; gx < 5; gx++) {
            for (var gy = 0; gy < 7; gy++) {
              if (!((g[gx] >> gy) & 1)) continue;
              for (var sx = 0; sx < op.size; sx++) for (var sy = 0; sy < op.size; sy++) {
                var px = x + gx * op.size + sx, py = op.y + gy * op.size + sy;
                if (px >= 0 && px < d.w && py >= 0 && py < d.h) fb[py * d.w + px] = 1;
              }
            }
          }
        }
      });
    }
    var dot = u >= 4 ? u - 1 : u;
    if (u >= 4) {
      ctx.fillStyle = th.off;
      for (var y0 = 0; y0 < d.h; y0++) for (var x0 = 0; x0 < d.w; x0++) {
        if (!fb[y0 * d.w + x0]) ctx.fillRect(B + x0 * u, B + y0 * u, dot, dot);
      }
    }
    ctx.fillStyle = th.on;
    for (var y = 0; y < d.h; y++) for (var x2 = 0; x2 < d.w; x2++) {
      if (fb[y * d.w + x2]) ctx.fillRect(B + x2 * u, B + y * u, dot, dot);
    }
  };

  Renderer.prototype.drawMAX = function (frame) {
    var ctx = this.ctx, u = this.u, d = this.dsp, th = THEMES.max;
    var W = this.canvas.width, H = this.canvas.height;
    var COLS = d.modules * 8, gap = u * 0.5, pad = u;
    ctx.fillStyle = th.pcb;
    roundRect(ctx, 0, 0, W, H, u * 0.6); ctx.fill();
    ctx.strokeStyle = th.pcbEdge; ctx.lineWidth = Math.max(1, u / 8);
    roundRect(ctx, 1, 1, W - 2, H - 2, u * 0.6); ctx.stroke();

    // kolom menyala
    var lit = [];
    for (var i = 0; i < COLS; i++) lit.push(0);
    if (frame && frame.text) {
      var x = frame.x;
      for (var k = 0; k < frame.text.length; k++) {
        var g = propGlyph(frame.text[k]);
        if (!g) continue;                  // karakter tak dikenal di-skip
        for (var gx = 0; gx < g.length; gx++) {
          var cx = x + gx;
          if (cx >= 0 && cx < COLS) lit[cx] = g[gx];
        }
        x += g.length + 1;
      }
    }
    for (var m = 0; m < d.modules; m++) {
      var mx = pad + m * (8 * u + gap);
      ctx.fillStyle = th.module;
      ctx.fillRect(Math.round(mx), pad, 8 * u, 8 * u);
    }
    var r = u * 0.36;
    for (var col = 0; col < COLS; col++) {
      var mod = Math.floor(col / 8);
      var px = pad + mod * (8 * u + gap) + (col % 8) * u + u / 2;
      for (var row = 0; row < 8; row++) {
        var on = row < 7 && (lit[col] >> row) & 1;
        var py = pad + row * u + u / 2;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fillStyle = on ? th.on : th.off;
        ctx.fill();
        if (on) {
          ctx.beginPath();
          ctx.arc(px - r * 0.25, py - r * 0.25, r * 0.4, 0, Math.PI * 2);
          ctx.fillStyle = th.glow;
          ctx.fill();
        }
      }
    }
  };

  /** Konversi data layar → spesifikasi layar untuk engine/renderer */
  function displaySpec(display, modules) {
    if (display.type === 'lcd') return { type: 'lcd', cols: display.cols, rows: display.rows };
    if (display.type === 'oled') return { type: 'oled', w: display.w, h: display.h };
    return { type: 'max', modules: modules || 4 };
  }

  AT.Sim = {
    FONT: FONT,
    glyph: glyph,
    propWidth: propWidth,
    layoutText: layoutText,
    findLine: findLine,
    computeFrame: computeFrame,
    Renderer: Renderer,
    displaySpec: displaySpec,
    ANIM: A
  };
})(window.ArduTeks = window.ArduTeks || {});
