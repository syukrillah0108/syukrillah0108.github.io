# Ardu-Teks

Ubah transkrip lagu (`.srt` / `.vtt`) menjadi kode Arduino (`.ino`) yang menampilkan **lirik berjalan sinkron** di layar mikrokontroler: LCD karakter I2C, OLED SSD1306, atau LED matrix MAX7219.

Aplikasi ini hanya memakai HTML, CSS, dan JavaScript vanilla. Tidak ada framework, build step, atau backend, dan tidak ada data yang dikirim ke server.

---

## Menjalankan

| Cara | Langkah |
|---|---|
| **Langsung** | Buka `index.html` di browser (bisa lewat `file://`). |
| **Static server** | `python3 -m http.server 8000`, lalu buka <http://localhost:8000>. |
| **GitHub Pages** | Push repo → *Settings → Pages* → *Deploy from a branch* → pilih `main` / root. |

Progres wizard tersimpan otomatis di `localStorage` browser.

## Alur wizard

1. **Board**: Arduino Uno, Nano, Mega 2560, ESP32, ESP8266 NodeMCU, STM32 Blue Pill, Black Pill F411, Nucleo-F401RE.
2. **Layar**: LCD 16x2 / 20x4 I2C, OLED 128x64 / 128x32, MAX7219 FC-16. Di langkah ini juga diatur alamat I2C, jumlah modul, pin CS, pin tombol SYNC, dan opsi mulai otomatis.
3. **Import transkrip**: drag & drop atau pilih file `.srt` / `.vtt` / `.txt`, tempel teks, atau klik **Muat contoh lirik**.
   - Tag VTT (`<c>`, `<v>`, `<i>`, timestamp karaoke) serta blok `NOTE` / `STYLE` / `REGION` dan setting cue (`align:` / `position:` …) dibuang otomatis.
   - File `.txt` tanpa timestamp: tiap baris diberi durasi 3 detik.
4. **Draf lirik**: tabel yang bisa diedit (waktu `mm:ss,ms` atau `mm:ss.ms`), tambah atau hapus baris.
   - **Gabung baris** menyatukan cue berurutan jika jaraknya ≤ 1000 ms **dan** panjang gabungannya ≤ *maks karakter per baris* (default 32).
   - Subtitle per kata (≥ 60% cue hanya satu kata) terdeteksi otomatis, lalu muncul saran untuk menggabung. Penggabungan bisa dibatalkan.
5. **Animasi**: statis, running text, flash, blink, smooth slide, typewriter, per kata. Kecepatan diatur dalam ms/langkah, ada opsi tahan teks, dan preview langsung. Di bawah preview ada daftar layar untuk mencoba layar lain dengan cepat.
6. **Simulasi**: layar digambar di `<canvas>` dengan skala piksel integer. Ada tombol putar/jeda, timeline yang bisa digeser, lompat per baris, kecepatan 0.5×/1×/2×, dan opsi putar bersama file audio. Di bawahnya ada pilihan cepat layar (plus jumlah modul MAX7219) dan animasi, lalu wiring dan daftar library.
7. **Kode**: file `.ino` lengkap dengan tombol **Salin** dan **Download .ino**, ditambah peringatan (karakter non-ASCII, baris kepanjangan, memori AVR, dan lainnya).

## Cara kerja di board

- Lirik disimpan di **PROGMEM**: array teks `LYRICS[]`, waktu mulai `T_START[]`, dan waktu selesai `T_END[]` (dalam ms), lalu dibaca dengan `pgm_read_ptr` / `pgm_read_dword` / `strncpy_P`. Kompatibel dengan AVR, ESP32, ESP8266, dan STM32.
- **Sinkronisasi**: putar lagu, lalu tekan tombol **SYNC** tepat saat lagu mulai. Saat itu `t0 = millis()`. Menekan lagi akan mengulang lagu dari awal. Set `AUTO_START 1` jika ingin mulai saat board menyala.
- **Scheduler non-blocking**: setiap `loop()` menghitung `t = millis() - t0`, mencari baris aktif, lalu menghitung *state* animasi. Layar hanya digambar ulang jika state berubah (`lastState`), sehingga tidak berkedip.
- Teks ditampilkan **di tengah**. Baris panjang dipecah per kata ke beberapa baris layar (LCD/OLED). Di MAX7219, teks yang lebih lebar dari layar otomatis menjadi running text.
- Animasi bisa diganti tanpa membuka web lagi: ubah `#define ANIM_MODE` dan `ANIM_SPEED` di bagian atas sketch.
- Serial Monitor menampilkan log baris aktif (9600 baud untuk AVR, 115200 untuk board lain).

| Animasi | Perilaku |
|---|---|
| Statis | Teks diam di tengah. |
| Running text | Teks bergeser dari kanan ke kiri dan berulang. OLED bergeser per piksel; MAX7219 memakai `PA_SCROLL_LEFT` + `displayReset()`. |
| Flash | Nyala dan mati bergantian setiap `ANIM_SPEED`. |
| Blink | Tampil, lalu mati 120 ms di akhir setiap `ANIM_SPEED`. |
| Smooth slide | Masuk dari kanan, lalu berhenti di tengah. MAX7219 memakai `PA_SCROLL_LEFT` lalu *settle*. |
| Typewriter | Huruf muncul satu per satu (substring 0..n). |
| Per kata | Kata muncul satu per satu seperti karaoke. |

Typewriter dan Per kata memakai `ANIM_SPEED` sebagai jeda **maksimum**. Jika barisnya pendek, jeda dipercepat otomatis supaya seluruh teks sudah tampil pada ¾ durasi baris.

**Tahan teks** (`HOLD_TEXT 1`, default): teks tetap tampil saat jeda antar baris dan baru hilang saat ditimpa baris berikutnya. Baris terakhir ditahan sampai pesan "Selesai". Dengan `HOLD_TEXT 0`, teks hilang tepat di waktu selesai sesuai transkrip.

Logika simulasi di `js/simulate.js` adalah salinan langsung dari kode C di `js/codegen.js` (`layoutText`, `computeState`, `renderState`). Untuk LCD dan OLED, isi layar simulasi sudah diverifikasi **identik per frame** dengan sketch yang dikompilasi native. Untuk MAX7219, efek scroll dijalankan oleh MD_Parola sehingga simulasinya berupa pendekatan.

## Wiring

### LCD / OLED (I2C)

| Modul | Uno / Nano | Mega 2560 | ESP32 | ESP8266 NodeMCU | Blue / Black Pill | Nucleo-F401RE |
|---|---|---|---|---|---|---|
| VCC | 5V | 5V | VIN (5V) | VIN (5V) | 5V | 5V |
| GND | GND | GND | GND | GND | GND | GND |
| SDA | A4 | 20 | GPIO21 | D2 (GPIO4) | PB7 | D14 (PB9) |
| SCL | A5 | 21 | GPIO22 | D1 (GPIO5) | PB6 | D15 (PB8) |

Alamat default: LCD `0x27` (beberapa modul memakai `0x3F`), OLED `0x3C` (kadang `0x3D`).

### MAX7219 FC-16 (SPI)

| Modul | Uno / Nano | Mega 2560 | ESP32 | ESP8266 NodeMCU | Blue / Black Pill | Nucleo-F401RE |
|---|---|---|---|---|---|---|
| VCC | 5V | 5V | VIN (5V) | VIN (5V) | 5V | 5V |
| GND | GND | GND | GND | GND | GND | GND |
| DIN | 11 | 51 | GPIO23 | D7 | PA7 | D11 |
| CS | 10 | 10 | 5 | D8 | PA4 | D10 |
| CLK | 13 | 52 | GPIO18 | D5 | PA5 | D13 |

### Tombol SYNC

Tombol tekan dipasang antara pin SYNC dan **GND**. Resistor tidak perlu karena memakai `INPUT_PULLUP`.

| Board | Pin default |
|---|---|
| Uno / Nano / Mega | 2 |
| ESP32 | 4 |
| ESP8266 NodeMCU | D3. Ini pin boot, jadi jangan ditekan saat board menyala. |
| Blue Pill / Black Pill | PA0 (tombol KEY bawaan di Black Pill) |
| Nucleo-F401RE | D2 |

## Library

Install lewat *Arduino IDE → Sketch → Include Library → Manage Libraries…*

| Layar | Library |
|---|---|
| LCD 16x2 / 20x4 | **LiquidCrystal_I2C** (Frank de Brabander) |
| OLED SSD1306 | **Adafruit SSD1306** + **Adafruit GFX Library** (BusIO ikut terpasang) |
| MAX7219 | **MD_Parola** + **MD_MAX72XX** (majicDesigns) |

Core board: *Arduino AVR Boards*, *esp32* (Espressif), *esp8266* (ESP8266 Community), dan *STM32 MCU based boards* (STMicroelectronics).

> Arduino IDE meminta file `.ino` berada di folder dengan nama yang sama, misalnya `arduteks_uno_lcd1602/arduteks_uno_lcd1602.ino`. IDE akan menawarkan untuk membuatkannya saat file dibuka.

## Karakter non-ASCII

Font layar hanya mendukung ASCII. Huruf beraksen ditransliterasi (`é` → `e`, `ñ` → `n`), tanda kutip miring dan em-dash diganti padanan ASCII-nya, dan karakter lain (emoji, `♪`, aksara non-Latin) **dibuang**, baik di kode maupun di simulasi. Langkah 7 menampilkan peringatan berisi daftar karakter tersebut. Di renderer simulasi, karakter yang tidak dikenal font 5x7 di-skip, bukan diganti `?`. Khusus LCD, `\` dan `~` diganti `/` dan `-` karena ROM HD44780 menampilkannya sebagai `¥` dan `→`.

## Struktur file

```
index.html         shell + urutan <script>
css/styles.css     tema gelap, responsif
js/srt.js          parser SRT/VTT/TXT, format & parse waktu, gabung baris, contoh lirik
js/boards.js       data board (chip, pin I2C/SPI, pin SYNC, baud, FQBN)
js/displays.js     data layar + pembuat tabel wiring
js/animations.js   data animasi (kode ANIM_*, kecepatan default)
js/codegen.js      sanitasi teks + generator .ino
js/simulate.js     font 5x7, engine simulasi (cermin kode C), renderer canvas
js/app.js          state wizard, validasi, UI, simulasi, generate
```

## Lisensi

MIT. Contoh lirik di aplikasi adalah teks orisinal, bukan lirik lagu berhak cipta.
