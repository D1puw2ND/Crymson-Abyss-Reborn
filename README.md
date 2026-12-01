# Crimson Abyss: Reborn — Standalone Source Code

Salinan lengkap source code **Crimson Abyss: Reborn** (HTML, CSS, ES Modules JavaScript, konfigurasi, dan sistem audio/sprite prosedural) yang dapat diedit dan dijalankan secara mandiri di luar PlayDrop.

Complete editable source code for **Crimson Abyss: Reborn** that runs standalone in any modern browser without requiring PlayDrop hosting.

## Struktur Folder / Folder Structure

```
.
├── index.html                 # Entry HTML, CSS UI, HUD & touch controls
├── package.json               # Konfigurasi proyek & skrip dev
├── serve.mjs                  # Server HTTP lokal ringan (Node.js)
├── README.md                  # Panduan menjalankan & hosting
└── src/
    ├── main.js                # Entry point, menu UI, Settings, kontrol & loop utama
    ├── sdk-bootstrap.js       # Integrasi SDK opsional (otomatis nonaktif di luar PlayDrop)
    └── abyss/
        ├── engine.js          # Gameplay, physics, AI musuh, Boss, lighting & efek sprite
        ├── sprites.js         # Generator sprite pixel-art prosedural (tanpa aset eksternal)
        ├── data.js            # Data senjata, skill, upgrade toko, misi, prestasi & bioma
        ├── audio.js           # Synthesizer musik & SFX Web Audio API
        ├── save.js            # Sistem penyimpanan progres & checkpoint (localStorage)
        ├── i18n.js            # Lokalisasi Bahasa Indonesia & English
        ├── exporter.js        # Fitur ekspor source code ke arsip ZIP
        └── source-bundle.js   # Stub bundle sumber untuk mode langsung dari file
```

## Cara Menjalankan Secara Lokal / Run Locally

Game ini menggunakan ES Modules (`<script type="module">`), sehingga perlu dijalankan melalui server HTTP lokal (bukan membuka `file://` secara langsung):

### Opsi 1 — Node.js (disertakan)
```bash
node serve.mjs
```
Lalu buka `http://localhost:3000` di browser.

### Opsi 2 — Python 3
```bash
python3 -m http.server 8080
```
Lalu buka `http://localhost:8080` di browser.

### Opsi 3 — VS Code Live Server / npx serve
```bash
npx serve .
```

## Cara Hosting di Platform Lain / Hosting Elsewhere

Karena seluruh kode bersifat statis (tanpa backend wajib dan tanpa dependensi aset eksternal), Anda cukup mengunggah seluruh isi folder ini ke layanan static hosting mana pun:

- **Netlify**: Drag & drop folder hasil ekstrak ZIP ke [app.netlify.com/drop](https://app.netlify.com/drop).
- **Vercel**: Jalankan `npx vercel` di dalam folder ini.
- **GitHub Pages**: Push ke repositori GitHub lalu aktifkan Pages dari branch `main` (root `/`).
- **itch.io**: Kompres ulang folder ini menjadi ZIP lalu unggah sebagai proyek HTML5 dengan `index.html` di root.
- **Server Sendiri (Nginx / Apache / Caddy)**: Arahkan document root ke folder ini.

## Aset & Dependensi / Assets & Dependencies

- **Tanpa aset eksternal**: Semua sprite pixel-art, efek partikel, pencahayaan, musik, dan efek suara dihasilkan secara prosedural melalui Canvas 2D dan Web Audio API.
- **Tanpa ketergantungan PlayDrop**: `src/sdk-bootstrap.js` otomatis mendeteksi lingkungan standalone dan melewati pemuatan SDK PlayDrop sehingga game berjalan penuh secara offline/mandiri.
