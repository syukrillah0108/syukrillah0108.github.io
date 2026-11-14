/* Ardu-Teks — parser SRT/VTT + utilitas waktu */
(function (AT) {
  'use strict';

  var ARROW_RE = /^\s*((?:\d+:)?\d{1,2}:\d{1,2}(?:[.,]\d{1,3})?)\s*-->\s*((?:\d+:)?\d{1,2}:\d{1,2}(?:[.,]\d{1,3})?)/;

  /**
   * Parse string waktu → milidetik.
   * Mendukung: hh:mm:ss,ms · mm:ss,ms · mm:ss.ms · mm:ss · ss,ms · ss
   * @returns {number|null}
   */
  function parseTime(str) {
    if (str == null) return null;
    var s = String(str).trim();
    if (!s) return null;
    var m = /^(?:(\d+):)?(?:(\d+):)?(\d+)(?:[.,](\d{1,3}))?$/.exec(s);
    if (!m) return null;
    var h = 0, min = 0, sec;
    if (m[1] !== undefined && m[2] !== undefined) { h = +m[1]; min = +m[2]; }
    else if (m[1] !== undefined) { min = +m[1]; }
    sec = +m[3];
    if ((m[1] !== undefined || m[2] !== undefined) && sec > 59) return null;
    if (m[1] !== undefined && m[2] !== undefined && min > 59) return null;
    var ms = m[4] ? +(m[4] + '00').slice(0, 3) : 0;
    return ((h * 60 + min) * 60 + sec) * 1000 + ms;
  }

  /** Milidetik → "mm:ss,mmm" (menit bisa > 59). sep default ',' */
  function formatTime(ms, sep) {
    if (ms == null || isNaN(ms)) return '';
    ms = Math.max(0, Math.round(ms));
    var min = Math.floor(ms / 60000);
    var sec = Math.floor((ms % 60000) / 1000);
    var milli = ms % 1000;
    return pad(min, 2) + ':' + pad(sec, 2) + (sep || ',') + pad(milli, 3);
  }

  /** Format ringkas untuk tampilan: m:ss.d */
  function formatShort(ms) {
    ms = Math.max(0, Math.round(ms || 0));
    var min = Math.floor(ms / 60000);
    var sec = Math.floor((ms % 60000) / 1000);
    var d = Math.floor((ms % 1000) / 100);
    return min + ':' + pad(sec, 2) + '.' + d;
  }

  function pad(n, w) { n = String(n); while (n.length < w) n = '0' + n; return n; }

  function decodeEntities(s) {
    return s
      .replace(/&nbsp;/g, ' ')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&#(\d+);/g, function (_, d) { return String.fromCharCode(+d); })
      .replace(/&amp;/g, '&');
  }

  /** Bersihkan teks cue: tag HTML/VTT, tag ASS {\an8}, entitas, spasi ganda */
  function cleanText(s) {
    return decodeEntities(
      s.replace(/<[^>]*>/g, '')          // <c.color>, <i>, <v Nama>, <00:00:01.000>, </c>
       .replace(/\{\\[^}]*\}/g, '')      // {\an8}
    ).replace(/[\t ]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function detectFormat(text) {
    var t = text.replace(/^﻿/, '');
    if (/^\s*WEBVTT/.test(t)) return 'vtt';
    if (/\d{1,2}:\d{2}[.,]\d{1,3}\s*-->/.test(t)) {
      return /\d{2}:\d{2}:\d{2},\d{3}\s*-->/.test(t) ? 'srt' : 'vtt';
    }
    return 'txt';
  }

  /**
   * Parse transkrip (SRT, VTT, atau teks polos).
   * @returns {{format:string, cues:Array<{start:number,end:number,text:string}>, warnings:string[]}}
   */
  function parse(text, opts) {
    opts = opts || {};
    var warnings = [];
    var src = String(text || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
    var format = detectFormat(src);
    var cues = [];

    if (format === 'srt' || format === 'vtt') {
      cues = parseTimed(src, format, warnings);
    }
    if (!cues.length) {
      // Fallback teks polos: satu baris = satu lirik, durasi tetap
      var dur = opts.plainDuration || 3000;
      var lines = src.split('\n').map(cleanText).filter(function (l) {
        return l && !/^WEBVTT/.test(l) && !ARROW_RE.test(l) && !/^\d+$/.test(l);
      });
      if (lines.length) {
        format = 'txt';
        cues = lines.map(function (l, i) { return { start: i * dur, end: (i + 1) * dur - 100, text: l }; });
        warnings.push('Tidak ditemukan timestamp — setiap baris diberi durasi ' + (dur / 1000) + ' detik. Sesuaikan waktunya di langkah Draf Lirik.');
      }
    }

    cues.sort(function (a, b) { return a.start - b.start || a.end - b.end; });
    return { format: format, cues: cues, warnings: warnings };
  }

  function parseTimed(src, format, warnings) {
    var blocks = src.split(/\n[ \t]*\n+/);
    var cues = [];
    var skipped = 0;
    var prevLines = [];

    blocks.forEach(function (block) {
      var lines = block.split('\n').filter(function (l) { return l.trim() !== ''; });
      if (!lines.length) return;
      var first = lines[0].trim();
      // Blok non-cue VTT: header, NOTE, STYLE, REGION
      if (/^WEBVTT/.test(first) || /^NOTE(\s|$)/.test(first) || /^STYLE\s*$/.test(first) || /^REGION\s*$/.test(first)) {
        // header WEBVTT bisa langsung diikuti cue tanpa baris kosong (jarang) — cari panah
        var idx = indexOfArrow(lines);
        if (/^WEBVTT/.test(first) && idx > 0) lines = lines.slice(idx); else return;
      }
      var ai = indexOfArrow(lines);
      if (ai < 0) { skipped++; return; }
      var m = ARROW_RE.exec(lines[ai]);
      var start = parseTime(m[1]);
      var end = parseTime(m[2]);
      if (start == null || end == null) { skipped++; return; }

      var textLines = lines.slice(ai + 1)
        .filter(function (l) {
          // baris setting VTT yang nyasar (align:, position:, line:, size:, region:)
          return !/^\s*(align|position|line|size|region|vertical)\s*:/i.test(l);
        })
        .map(cleanText)
        .filter(Boolean);

      // Subtitle auto-generate (mis. YouTube) mengulang baris cue sebelumnya → buang duplikat
      var fresh = textLines.filter(function (l) { return prevLines.indexOf(l) < 0; });
      if (textLines.length) prevLines = textLines;
      var txt = fresh.join(' ').replace(/\s+/g, ' ').trim();
      if (!txt) return;
      if (end <= start) end = start + 500;
      cues.push({ start: start, end: end, text: txt });
    });

    // Cue transisi super pendek (≤ 50 ms) biasanya artefak auto-caption
    var before = cues.length;
    cues = cues.filter(function (c) { return c.end - c.start > 50; });
    if (cues.length < before) warnings.push((before - cues.length) + ' cue berdurasi ≤ 50 ms dibuang (artefak auto-caption).');
    if (skipped) warnings.push(skipped + ' blok tanpa timestamp valid dilewati.');
    return cues;
  }

  function indexOfArrow(lines) {
    for (var i = 0; i < lines.length; i++) if (ARROW_RE.test(lines[i])) return i;
    return -1;
  }

  function wordCount(s) {
    var t = String(s || '').trim();
    return t ? t.split(/\s+/).length : 0;
  }

  /** Deteksi subtitle per kata: ≥ 60% cue hanya berisi 1 kata */
  function isPerWord(cues) {
    if (!cues || cues.length < 4) return false;
    var single = cues.filter(function (c) { return wordCount(c.text) === 1; }).length;
    return single / cues.length >= 0.6;
  }

  /**
   * Gabung baris pendek berurutan menjadi satu frasa:
   * gabung jika jarak antar cue ≤ maxGap ms DAN panjang gabungan ≤ maxChars.
   */
  function mergeCues(cues, maxChars, maxGap) {
    maxGap = maxGap == null ? 1000 : maxGap;
    var sorted = cues.slice().sort(function (a, b) { return a.start - b.start; });
    var out = [];
    var cur = null;
    sorted.forEach(function (c) {
      var text = String(c.text).trim();
      if (!text) return;
      if (cur) {
        var gap = c.start - cur.end;
        var joined = cur.text + ' ' + text;
        if (gap <= maxGap && joined.length <= maxChars) {
          cur.text = joined;
          cur.end = Math.max(cur.end, c.end);
          return;
        }
        out.push(cur);
      }
      cur = { start: c.start, end: c.end, text: text };
    });
    if (cur) out.push(cur);
    return out;
  }

  AT.Transcript = {
    parse: parse,
    parseTime: parseTime,
    formatTime: formatTime,
    formatShort: formatShort,
    cleanText: cleanText,
    detectFormat: detectFormat,
    isPerWord: isPerWord,
    mergeCues: mergeCues,
    wordCount: wordCount
  };

  /* Contoh lirik orisinal (bukan lagu berhak cipta) */
  AT.SAMPLE_SRT = [
    '1', '00:00:01,000 --> 00:00:04,200', 'Lampu kota mulai menyala',
    '', '2', '00:00:04,400 --> 00:00:07,600', 'Langkah kecil di trotoar',
    '', '3', '00:00:07,800 --> 00:00:11,000', 'Kopi hangat di <i>kafé</i> ujung jalan',
    '', '4', '00:00:11,200 --> 00:00:14,400', 'Menunggu pagi datang',
    '', '5', '00:00:15,000 --> 00:00:18,000', 'Hei, hei! Nyanyikan',
    '', '6', '00:00:18,200 --> 00:00:21,600', 'Lagu kita di bawah bintang',
    '', '7', '00:00:21,800 --> 00:00:25,000', 'Satu, dua, tiga... ayo!',
    '', '8', '00:00:25,400 --> 00:00:29,000', 'Ardu-Teks bernyanyi ♪', ''
  ].join('\n');

  AT.SAMPLE_VTT_WORDS = [
    'WEBVTT', 'Kind: captions', '',
    'NOTE contoh subtitle per kata (karaoke)', '',
    '00:00:01.000 --> 00:00:01.400 align:start position:0%', '<c>Bintang</c>', '',
    '00:00:01.450 --> 00:00:01.900', '<c>kecil</c>', '',
    '00:00:01.950 --> 00:00:02.500', '<c>di</c>', '',
    '00:00:02.550 --> 00:00:03.200', '<c>langit</c>', '',
    '00:00:03.250 --> 00:00:04.000', '<c>malam</c>', '',
    '00:00:05.200 --> 00:00:05.700', 'menari', '',
    '00:00:05.750 --> 00:00:06.100', 'pelan', '',
    '00:00:06.150 --> 00:00:06.700', 'bersama', '',
    '00:00:06.750 --> 00:00:07.600', 'angin', '',
    '00:00:09.000 --> 00:00:09.600', 'Ardu-Teks', '',
    '00:00:09.650 --> 00:00:10.400', 'menyala!', ''
  ].join('\n');
})(window.ArduTeks = window.ArduTeks || {});
