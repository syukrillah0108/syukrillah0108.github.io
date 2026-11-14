/* Ardu-Teks — data animasi
 * Nilai `code` harus sama dengan konstanta ANIM_* di kode Arduino (codegen.js).
 */
(function (AT) {
  'use strict';

  AT.ANIMATIONS = [
    { id: 'static', code: 0, name: 'Statis', icon: '▭', speed: 200,
      desc: 'Teks tampil diam di tengah layar selama baris aktif.' },
    { id: 'marquee', code: 1, name: 'Running text', icon: '⇠', speed: 150,
      desc: 'Teks berjalan dari kanan ke kiri lalu berulang (marquee).' },
    { id: 'flash', code: 2, name: 'Flash', icon: '✷', speed: 400,
      desc: 'Teks nyala dan mati bergantian setiap langkah.' },
    { id: 'blink', code: 3, name: 'Blink', icon: '◐', speed: 700,
      desc: 'Teks tampil, mati sebentar (120 ms) di akhir setiap langkah.' },
    { id: 'slide', code: 4, name: 'Smooth slide', icon: '⇤', speed: 60,
      desc: 'Teks meluncur masuk dari kanan lalu berhenti di tengah.' },
    { id: 'typewriter', code: 5, name: 'Typewriter', icon: '⌨', speed: 90,
      desc: 'Huruf muncul satu per satu seperti mesin ketik.' },
    { id: 'word', code: 6, name: 'Per kata', icon: '❝', speed: 350,
      desc: 'Kata muncul satu per satu seperti karaoke.' }
  ];

  /** Animasi "pengungkap" yang kecepatannya disesuaikan dengan durasi baris */
  AT.REVEAL_ANIMS = ['typewriter', 'word'];

  AT.SPEED_MIN = 20;
  AT.SPEED_MAX = 1000;
  AT.BLINK_OFF_MS = 120;

  AT.getAnimation = function (id) {
    return AT.ANIMATIONS.find(function (a) { return a.id === id; }) || null;
  };

  /** Durasi mati pada mode blink — sama dengan makro BLINK_OFF_MS di .ino */
  AT.blinkOff = function (speed) {
    return speed > AT.BLINK_OFF_MS * 2 ? AT.BLINK_OFF_MS : Math.floor(speed / 2);
  };
})(window.ArduTeks = window.ArduTeks || {});
