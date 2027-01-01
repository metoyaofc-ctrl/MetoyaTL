# Panduan Step-by-Step Setup Login, Database & Scraper (metoyatl)

Panduan ini dibuat khusus untuk pemula agar Anda bisa menghubungkan **Firebase Authentication (Google & Email)**, **Firestore Database**, dan **Auto-Update Scraper**.

> **Catatan:** Tanpa konfigurasi Firebase pun, website metoyatl **sudah bisa langsung dijalankan** menggunakan **Mode Demo** (data mock + penyimpanan sementara di `localStorage`).

---

## Langkah 1: Buat Project di Firebase Console
1. Buka https://console.firebase.google.com/ dan login dengan akun Google Anda.
2. Klik **Add project** (Tambah proyek), beri nama misalnya `metoyatl-app`.
3. Nonaktifkan Google Analytics jika tidak dibutuhkan, lalu klik **Create project**.

## Langkah 2: Daftarkan Web App & Ambil API Key
1. Di halaman utama proyek Firebase, klik ikon **Web (`</>`)**.
2. Beri nickname aplikasi, misalnya `metoyatl-web`, lalu klik **Register app**.
3. Salin 6 nilai dari `firebaseConfig`: `apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, `appId`.

## Langkah 3: Masukkan Konfigurasi ke `.env.local`
1. Duplikat file `.env.example` di root folder `D:\MetoyaTL` lalu ubah namanya menjadi `.env.local`.
2. Tempel nilai dari langkah 2:
   ```env
   NEXT_PUBLIC_FIREBASE_API_KEY=AIzaSy...
   NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=metoyatl-app.firebaseapp.com
   NEXT_PUBLIC_FIREBASE_PROJECT_ID=metoyatl-app
   NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=metoyatl-app.appspot.com
   NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=1234567890
   NEXT_PUBLIC_FIREBASE_APP_ID=1:1234567890:web:abc123
   ```
3. Restart server (`npm run dev`). Aplikasi otomatis beralih dari Mode Demo ke **Mode Firebase Asli**.

## Langkah 4: Aktifkan Login Google & Email/Password
1. Di Firebase Console, buka **Build → Authentication → Get started**.
2. Tab **Sign-in method**:
   - Aktifkan **Email/Password** → Save.
   - Aktifkan **Google**, pilih email support → Save.
3. Di tab **Settings → Authorized domains**, pastikan `localhost` terdaftar (dan tambahkan domain hosting Anda nanti, misal `metoyatl.vercel.app`).

## Langkah 5: Aktifkan Firestore Database & Pasang Security Rules
1. Buka **Build → Firestore Database → Create database**.
2. Pilih lokasi terdekat (`asia-southeast2` Jakarta / `asia-southeast1` Singapore).
3. Pilih mode **Production mode**, lalu klik **Create**.
4. Buka tab **Rules**, hapus isinya, lalu copy-paste seluruh isi **`firestore.rules`** → klik **Publish**.

## Langkah 6: Hubungkan ke Bookmark, History & Komentar
Semua sudah terhubung otomatis di `src/lib/store.ts`:
- **Bookmark**: `users/{uid}/bookmarks/{seriesId}`
- **History**: `users/{uid}/history/{seriesId}`
- **Komentar**: `comments/{commentId}`

## Langkah 7: Menjalankan Scraper Otomatis (Opsional)
1. Masuk ke folder scraper dan install dependensi:
   ```bash
   cd scraper
   npm install
   ```
2. Uji coba aman (mode DRY-RUN):
   ```bash
   npm run scrape
   ```
3. Untuk auto-push ke Firestore: simpan service account JSON sebagai `FIREBASE_SERVICE_ACCOUNT_JSON` dan set `SCRAPER_DRY_RUN=false`.
4. Workflow Cron otomatis tersedia di `.github/workflows/auto-update.yml` (setiap 30 menit).
