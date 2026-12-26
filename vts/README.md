# Suara ke Isyarat

Untuk mengobrol antara teman tuli dan orang yang tidak bisa bahasa isyarat, di satu layar: ucapan menjadi teks dan
gerakan bahasa isyarat (model 3D) secara langsung, dan balasannya diketik. Halaman statis tanpa server: cukup dibuka di
**Google Chrome** di Android atau komputer.

- Tampilannya seperti chat: ucapan di kiri, pesan yang diketik di kanan. Pesan yang diketik tidak diperagakan.
- Bahasa isyaratnya dipilih di kanan atas: **BISINDO** (265 label) atau **SIBI** (120 label). Pilihan terakhir diingat.
- Kata yang sedang diperagakan disorot kuning.
- Di Chrome komputer (versi 135+), tombol **Dengarkan tab** mengambil suara dari tab lain, misalnya Google Meet atau YouTube.
  Pilih tabnya dan nyalakan "Bagikan juga audio tab". Letakkan kedua jendela berdampingan, karena model 3D berhenti
  bergerak selama halaman ini tertutup. Suara pengguna sendiri tidak ikut terdengar.
- Pakaian dan rambut ikut bergerak: ujung lengan jas jatuh dan bersandar di pergelangan saat lengan diangkat, dasi berayun,
  badan jas terangkat, dan rambut sedikit terlambat dari kepala. Besarnya diatur di bagian atas `js/gerak/kain.js`.
- Kata yang belum punya gerakan ditampilkan sebagai tulisan di depan model.
- Bila ucapan terlalu cepat, gerakan dipercepat, lalu kata yang sudah terlalu lama tertinggal dilompati. Teksnya tetap lengkap.

Suara diolah oleh layanan pengenal suara Chrome, jadi butuh internet. Halaman ini tidak merekam atau menyimpan suara.
Teks obrolan disimpan di browser perangkat itu saja (`localStorage`), dan bisa dihapus satu per satu atau semuanya.
Gerakan mengikuti urutan kata bahasa Indonesia, jadi ini alat bantu, bukan terjemahan tata bahasa isyarat yang lengkap.

## Menjalankan di komputer
```
python3 -m http.server 8080
```
Buka `http://localhost:8080`. Mic hanya diizinkan di `localhost` atau alamat `https`.

## Menambah bahasa isyarat
1. Unduh label project dari studio `isyarat-web` (tombol unduh JSON).
2. Taruh berkasnya di folder `label/`.
3. Tambahkan namanya di `label/daftar.json`:
   ```json
   ["BISINDO-label.json", "SIBI-label.json"]
   ```
Nama di pilihan diambil dari nama berkas. Memperbarui label cukup dengan menimpa berkas lamanya.

## Mengatur kata: `kamus.json`
| Bagian | Isi |
|---|---|
| `lewati` | Kata yang tidak digerakkan (yang, di, ke, …). Kata yang punya label tetap digerakkan. |
| `samakan` | Kata lain untuk label yang sudah ada, misalnya `"mengerti": "paham"` |
| `jangan_potong` | Kata yang imbuhannya tidak boleh dilepas karena artinya berubah, misalnya "sebelum" bukan "belum" |

Imbuhan dilepas otomatis bila kata dasarnya punya label (membuka → buka).

Bila berkas labelnya punya isyarat imbuhan, seperti SIBI, imbuhan itu ikut diperagakan: membacakan → me- + baca + -kan.
Label imbuhan dikenali dari namanya: `Awalan me`, `Akhiran kan`, `Partikel lah`. Imbuhan yang belum punya label (per-, -ku, -mu)
dilewati.

## Isi folder
| Lokasi | Isi |
|---|---|
| `js/app.js` | Menyambungkan suara, chat, dan gerakan |
| `js/riwayat.js`, `js/laci.js` | Penyimpanan riwayat obrolan dan laci sampingnya (tombol kiri atas) |
| `js/suara.js` | Pengenal suara Chrome |
| `js/kalimat.js` | Memilih kata mana yang digerakkan |
| `js/pemutar.js` | Model 3D dan antrean gerakan |
| `js/gerak/` | Mesin gerak dari studio (`sim.js` disesuaikan untuk ucapan langsung; `kain.js` dan pemanggilnya di `viewer.js` hanya ada di sini) |
| `models/` | Model 3D. Nama berkasnya diatur di `js/app.js` |
| `lib/three/` | three.js 0.186.1 (MIT) |

## Sumber label BISINDO
Gerakan dibuat dengan mengacu pada sumber berikut. Sumber tiap label tercatat di berkas labelnya.

| Sumber | Lisensi | Label |
|---|---|---|
| Wikimedia Commons (Wikibility/Badak Ironman; "Disabilitas": Wikibility/Angphotorion) | CC BY-SA 4.0 | 75 |
| Kaggle "BISINDO-Native" (Mahardika Pratama) | Apache 2.0 | 63 |
| Kaggle "Dataset_Bisindo_Video_Fixed" (Carlen Asadel Axelle) | MIT | 41 |
| Kaggle "BISINDO 40 Kata mp4" (anggiyohanespardede) | MIT | 37 |
| Kaggle WL-BISINDO, varian Banten (Kindy dkk. 2025) | CC BY-NC 4.0 | 22 |
| Kaggle "Dataset BISINDO Huruf, Angka dan Kata" (tatyaaulya) | CC BY 4.0 | 11 |
| Kaggle "bisindo-dataset" (Maria Natio) | MIT | 5 |
| Kaggle "Dataset Bahasa Isyarat Dinamis (BISINDO)" (Muhammad Rizki Ramadan) | MIT | 5 |
| Kaggle "dataset bisindo" (Aulia Rizki) | MIT | 3 |
| Kaggle "Bahasa Isyarat Indonesia Dinamis" (muhammaddhiaulhaq) | MIT | 3 |

## Sumber label SIBI
| Sumber | Lisensi | Label |
|---|---|---|
| Kaggle "Indonesian Sign Number Video Dataset" (Nadila Arsyifa) | CC BY 4.0 | 36 |
| Kaggle "SIBI video-keypoint pair" (Elvin Sestomi) | MIT | 30 |
| Kamus SIBI, Lembaga Litbang SIBI & Kemdikbud (pmpk.kemdikbud.go.id/sibi) | Hak cipta dilindungi; hanya rujukan bentuk isyarat | 26 |
| Kaggle "SIBI Sign Language" (Yuli Mulia Dinah) | CC BY 4.0 | 11 |
| Kaggle "SIBI dataset VideoMAE" (Lucky Immanuel) | CC0 | 9 |
| Kaggle "dataset-sibi" (zakiahmadbasyary) | CC BY-SA 4.0 | 8 |
