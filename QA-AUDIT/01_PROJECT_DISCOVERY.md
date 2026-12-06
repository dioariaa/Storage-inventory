# 01 — PROJECT DISCOVERY & ARCHITECTURE REVIEW

**Proyek**: Inventori Berlaris (`inventory-web`) — Sistem Inventori Berlaris Kopi & Resto  
**Tanggal Audit (Phase 1)**: 2026-12-06  
**Workspace**: `c:\Users\USER\OneDrive\Dokumen\INVENTORY-WEB`  
**Status Fase**: Discovery Selesai (Read-Only — Belum ada modifikasi source code)

---

## 1. Tech Stack

| Layer | Teknologi & Versi (dari `package.json`) | Catatan |
|---|---|---|
| **Frontend Framework** | React `^19.3.1`, React DOM `^19.3.1`, TypeScript `~7.0.2` | SPA dengan `BrowserRouter` (`react-router-dom ^7.18.6`) |
| **Build Tool** | Vite `^8.3.6`, `@vitejs/plugin-react ^6.1.2` | Alias `@` -> `./src`, SPA rewrite via `vercel.json` |
| **Styling & UI** | Tailwind CSS `^3.4.19`, Radix UI Primitives, `lucide-react ^1.77.0`, `class-variance-authority`, `clsx`, `tailwind-merge` | Design tokens tambahan di `design-system/pos-grid/` |
| **State & Data Fetching** | `@tanstack/react-query ^5.108.3`, Zustand `^5.1.0` (`persist`), `react-hook-form ^7.92.0`, `@hookform/resolvers ^7.0.8`, `zod ^4.6.7` | `staleTime: 60s`, `retry: 1` di `queryClient.ts` |
| **Excel / Spreadsheet** | `xlsx-js-style ^1.2.0` | Wajib untuk styling cell export (Rekap, Belanja, Variance, Backup) |
| **Utilities** | `date-fns ^4.4.0` | — |
| **Backend / BaaS** | Supabase (`@supabase/supabase-js ^2.119.2`) | PostgreSQL, PostgREST REST API, Supabase Auth, RLS, PL/pgSQL RPCs |
| **Linter / Typecheck** | `oxlint ^1.90.0` (`.oxlintrc.json`), `tsc --noEmit` | Baseline: `npm run lint` -> 0 errors, 3 warnings; `npm run build` -> exit 0 (bundle JS 2,081.61 kB) |
| **Automated Testing** | **Tidak tersedia** | Belum ada unit/integration/E2E framework (`vitest`/`jest`/`playwright`) di `package.json` |
| **Hosting / CI** | Vercel (`vercel.json`), GitHub Actions (`.github/workflows/supabase-keepalive.yml`) | Keep-alive ping ke Supabase setiap 3 hari |

---

## 2. Struktur Folder

```text
INVENTORY-WEB/
├── .github/workflows/
│   └── supabase-keepalive.yml       # Cron ping Supabase Free Tier
├── design-system/pos-grid/          # MASTER.md, tokens.css, tokens.json
├── public/                          # Static assets (logo-square.jpg, dll.)
├── src/
│   ├── App.tsx                      # Root router, providers, role routes
│   ├── main.tsx                     # Entry point
│   ├── components/
│   │   ├── auth/PrivateRoute.tsx    # PrivateRoute & AdminRoute guards
│   │   ├── barang-keluar/           # BarangKeluarPenjualan, BarangKeluarPosGrid, QuickRestockModal
│   │   ├── barang-masuk/            # BarangMasukExcelGrid, BarangMasukRekap, BarangMasukPantauHarga
│   │   ├── common/                  # ConfirmDialog, ErrorBoundary, PageHeader, QueryErrorState, ToastViewport
│   │   ├── layout/                  # AppLayout, Sidebar
│   │   ├── menu/                    # TambahMenuWizardModal
│   │   └── ui/                      # Komponen UI (Radix + Tailwind)
│   ├── lib/
│   │   ├── bomScaling.ts            # Heuristik bahan utama & scaling BOM
│   │   ├── databaseBackup.ts        # Backup JSON/Excel, health check, validasi snapshot
│   │   ├── exportBelanjaExcel.ts    # Export rekap belanja harian
│   │   ├── importBarangMasuk.ts     # Parser Excel PO & matching bahan
│   │   ├── kitchenMutasiTemplate.ts # Template cetak mutasi Kitchen 70 porsi + 6 utuh
│   │   ├── priceTracker.ts          # Analisis tren & lonjakan harga belanja
│   │   ├── queryClient.ts           # TanStack Query client config
│   │   ├── supabase.ts              # Supabase client & fetchAllRows() pagination helper
│   │   ├── utils.ts                 # Formatter tanggal, angka, Rupiah, error message
│   │   └── varianceCheck.ts         # Parser opname & perhitungan variance sistem vs manual
│   ├── pages/                       # 13 halaman utama (Dashboard, Transaksi, Master Data, Laporan)
│   ├── providers/AuthProvider.tsx   # Listener session Supabase Auth
│   ├── stores/                      # authStore.ts (Zustand persist), toastStore.ts
│   └── types/database.ts            # Definisi tipe TypeScript database
├── supabase/migrations/             # 23 file migrasi SQL (001 s.d. 023)
├── .env.example / .env.local        # Konfigurasi VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY
├── package.json / tsconfig*.json    # Konfigurasi build & TypeScript
└── vercel.json                      # SPA fallback rewrite
```

---

## 3. Arsitektur Frontend & Backend

### A. Arsitektur Frontend
- **Single-Page Application (React 19 + Vite)** tanpa custom backend server; berkomunikasi langsung ke Supabase PostgREST, Auth, dan PostgreSQL RPC via HTTPS.
- **Routing (`src/App.tsx`)**:
  - Public: `/login` (`LoginPage`).
  - Authenticated (`PrivateRoute`): `/` (`DashboardPage`), `/barang-masuk` (`BarangMasukPage`), `/barang-keluar` (`BarangKeluarPage`), `/produksi` (`ProduksiPage`), `/riwayat` (`RiwayatPage`).
  - Admin-only (`AdminRoute`): `/bahan-baku` (`BahanBakuPage`), `/bom` (`BomPage`), `/menu` (`MenuPage`), `/recipe` (`RecipePage`), `/rekap-mutasi` (`RekapMutasiPage`), `/variance` (`VariancePage`), `/backup` (`BackupDatabasePage`).
  - Catch-all `*` redirect ke `/`.

### B. Arsitektur Backend (Supabase)
- **PostgreSQL + PostgREST**: Tabel diakses langsung dari client menggunakan `@supabase/supabase-js` (dengan `anon` key + JWT user terautentikasi) serta melalui fungsi RPC PL/pgSQL `SECURITY DEFINER`.
- **Fallback Pattern di Frontend**: Beberapa fitur memiliki fallback client-side jika migrasi terbaru belum dijalankan (misalnya fallback insert langsung di `BarangKeluarPage`, `BarangKeluarPosGrid`, `QuickRestockModal`, `RiwayatPage` jika RPC 018 belum ada; serta fallback `localStorage` di `BarangMasukExcelGrid`, `BarangMasukRekap`, `priceTracker` jika tabel `belanja_harian` di migrasi 020 belum ada).

---

## 4. Database Schema, Relasi, Views & RPC Functions

### A. Tabel Utama
1. **`public.profiles`**: `id` (FK -> `auth.users.id` ON DELETE CASCADE), `full_name`, `role` (`user_role`: `'admin' | 'staff'`), `created_at`, `updated_at`.
2. **`public.bahan_baku`**: `id`, `nama` (UNIQUE), `satuan`, `stok_awal` (>= 0), `minimum_stok` (>= 0 or null), `is_active`, `division` (`'bar' | 'kitchen'`, migrasi 010), `jenis` (`'BAHAN_BAKU' | 'BAHAN_PRODUKSI'`, migrasi 012), `created_by` (FK -> `profiles.id`).
3. **`public.menu`**: `id`, `nama` (UNIQUE), `kategori`, `harga` (migrasi 003), `is_active`, `division` (`'bar' | 'kitchen'`, migrasi 010), `created_by` (FK -> `profiles.id`).
4. **`public.recipe`**: `id`, `menu_id` (FK -> `menu.id` ON DELETE RESTRICT), `bahan_baku_id` (FK -> `bahan_baku.id` ON DELETE RESTRICT), `qty` (> 0), UNIQUE `(menu_id, bahan_baku_id)`.
5. **`public.bom_batch`** (migrasi 012): `id`, `bahan_hasil_id` (FK -> `bahan_baku.id` ON DELETE CASCADE, UNIQUE), `qty_hasil`, `satuan_hasil`, `catatan`.
6. **`public.bom_batch_detail`** (migrasi 012 & 019): `id`, `batch_id` (FK -> `bom_batch.id` ON DELETE CASCADE), `bahan_asal_id` (FK -> `bahan_baku.id` ON DELETE RESTRICT), `qty_asal`, `satuan_asal`, `is_utama` (boolean, migrasi 019), UNIQUE `(batch_id, bahan_asal_id)`.
7. **`public.transaksi`**: `id`, `tgl_transaksi`, `jenis` (`IN | OUT`), `sumber` (`MANUAL_IN | MANUAL_OUT | POS_IMPORT | MANUAL_SALE | PRODUKSI`), `alasan_out`, `catatan`, `is_posted`, `posted_at`, `pos_import_ref` (UNIQUE), `penjualan_id` (uuid, tanpa FK constraint eksplisit di 001), `produksi_id` (uuid, migrasi 013), `created_by` (FK -> `profiles.id`).
8. **`public.transaksi_detail`**: `id`, `transaksi_id` (FK -> `transaksi.id` ON DELETE CASCADE), `bahan_baku_id` (FK -> `bahan_baku.id` ON DELETE RESTRICT), `qty` (> 0), `saldo_sebelum`, `saldo_sesudah`.
9. **`public.penjualan`**: `id`, `tgl_penjualan`, `metode` (`POS_IMPORT | MANUAL`), `pos_filename`, `catatan`, `is_posted`, `posted_at`, `transaksi_id` (FK -> `transaksi.id`), `created_by` (FK -> `profiles.id`).
10. **`public.penjualan_detail`**: `id`, `penjualan_id` (FK -> `penjualan.id` ON DELETE CASCADE), `menu_id` (FK -> `menu.id` ON DELETE RESTRICT), `qty_terjual` (> 0).
11. **`public.belanja_harian`** (migrasi 020): `id`, `tgl_belanja`, `nama_barang`, `vendor`, `harga_satuan`, `po_to` (`BAR | KITCHEN | STAFF_MEAL | OPERASIONAL`), `qty_order`, `satuan_order`, `total_harga`, `status_bayar`, `tgl_payment`, `bahan_baku_id` (FK -> `bahan_baku.id` ON DELETE SET NULL), `qty_masuk_stok`, `satuan_stok`, `transaksi_id` (FK -> `transaksi.id` ON DELETE SET NULL), `catatan`, `created_by` (FK -> `profiles.id` ON DELETE SET NULL).
12. **`public.app_maintenance`** (migrasi 022): Single-row table (`id = 1`) mencatat `last_backup_at`, `last_backup_by`, `last_archive_at`, `last_archive_cutoff`, `last_archive_deleted_rows`.

### B. Views (Database)
- `v_saldo_bahan_baku` (diperbarui di 016 dengan `security_invoker = true` dan kolom `jenis`).
- `v_mutasi_dashboard` (diperbarui di 016 dengan `security_invoker = true`).
- `v_mutasi_menu` (ditambahkan di 008, `security_invoker = true` di 016).

### C. Stored Procedures / RPC Endpoints
| Fungsi RPC | Akses | Tujuan |
|---|---|---|
| `get_saldo_bahan(uuid)` | `authenticated` | Menghitung stok akhir bahan baku (`stok_awal + IN - OUT`) |
| `menu_recipe_lengkap(uuid)` | `authenticated` | Cek kelengkapan recipe aktif pada menu |
| `get_my_role()` | `SECURITY DEFINER` | Mengembalikan role user saat ini dari `profiles` |
| `get_mutasi_bahan_range(date, date)` | `authenticated` | Agregasi total IN/OUT per bahan baku pada rentang tanggal |
| `catat_produksi(date, uuid, numeric, text, uuid)` | `authenticated` (`SECURITY DEFINER`) | Produksi otomatis berbasis BOM (legacy/tidak dipanggil UI saat ini) |
| `catat_masak(date, jsonb, jsonb, text, uuid)` | `authenticated` (`SECURITY DEFINER`) | Input Masak fleksibel (015, diperketat 016, `allow_negative` di 023) |
| `catat_transaksi_manual(date, text, text, text, jsonb)` | `authenticated` (`SECURITY DEFINER`) | Atomik IN / OUT manual dengan row lock `FOR UPDATE` (018) |
| `catat_penjualan(date, text, text, text, text, jsonb)` | `authenticated` (`SECURITY DEFINER`) | Atomik closing POS/Manual Sale + anti double-import (018, 021) |
| `hapus_transaksi(uuid)` | Admin only (`SECURITY DEFINER`) | Hapus nota transaksi beserta penjualan/produksi pasangannya (018) |
| `get_database_health()` | `authenticated` (`SECURITY DEFINER`) | Monitor ukuran DB vs 500 MB & statistik tabel (022) |
| `record_backup_event()` | Admin only (`SECURITY DEFINER`) | Mencatat timestamp & pelaku backup (022) |
| `preview_tutup_buku(date, boolean)` | Admin only (`SECURITY DEFINER`) | Dry-run arsip/tutup buku & cek potensi stok negatif (022) |
| `eksekusi_tutup_buku(date, boolean)` | Admin only (`SECURITY DEFINER`) | Melipat mutasi lama ke `stok_awal` & hapus transaksi lama (022) |
| `restore_database_snapshot(jsonb, text)` | Admin only (`SECURITY DEFINER`) | Restore snapshot JSON mode `merge` / `replace` (022) |

---

## 5. Endpoint API & Pola Akses Data

Karena menggunakan Supabase BaaS, seluruh endpoint berada di bawah `VITE_SUPABASE_URL`:
- **Auth API**: `/auth/v1/token` (Sign In), `/auth/v1/signup` (Sign Up), `/auth/v1/logout` (Sign Out).
- **PostgREST Table/View Endpoints**: `/rest/v1/{profiles, bahan_baku, menu, recipe, bom_batch, bom_batch_detail, transaksi, transaksi_detail, penjualan, penjualan_detail, belanja_harian, app_maintenance, v_saldo_bahan_baku, v_mutasi_dashboard, v_mutasi_menu}`.
- **PostgREST RPC Endpoints**: `/rest/v1/rpc/{catat_masak, catat_transaksi_manual, catat_penjualan, hapus_transaksi, get_saldo_bahan, get_mutasi_bahan_range, get_database_health, record_backup_event, preview_tutup_buku, eksekusi_tutup_buku, restore_database_snapshot}`.

---

## 6. Autentikasi, Otorisasi & Role Pengguna

- **Autentikasi**: Supabase Auth (Email + Password) via `src/stores/authStore.ts` dan `src/providers/AuthProvider.tsx`. Session disimpan oleh Supabase client (`persistSession: true`, `autoRefreshToken: true`).
- **Role Pengguna**: 2 role pada enum `user_role`:
  1. **`staff`**: Akses Dashboard, Barang Masuk (sheet, rekap, pantau harga), Barang Keluar (POS Import, POS Grid, Manual OUT), Input Masak, Riwayat Transaksi (tanpa tombol hapus nota).
  2. **`admin`**: Seluruh akses `staff` + Master Data (`Bahan Baku`, `Atur BOM`, `Menu`, `Recipe`, Wizard Menu & Resep), Hapus Nota Transaksi, Hapus Belanja Harian, Laporan (`Rekap Mutasi`, `Cek Variance`), serta `Backup & Data` (Backup, Tutup Buku, Restore).
- **Catatan Awal Otorisasi (untuk pengujian mendalam di Phase 4)**:
  - `authStore.ts` mem-persist `profile` di `localStorage` (`berlaris-auth`), serta `AdminRoute` di frontend memeriksa `profile?.role === "admin"`.
  - Di level database, migrasi `016` memperketat RLS `profiles` dan trigger `handle_new_user()`, serta mencabut akses `anon`. Namun perlu diaudit apakah semua tabel (`transaksi`, `transaksi_detail`, `penjualan`, `belanja_harian`) memiliki celah RLS jika diakses langsung via REST API oleh user `staff`, dan apakah `get_database_health` / `bom_batch` / `transaksi` sudah konsisten dengan kebutuhan keamanan.
  - Perhatikan juga `.github/workflows/supabase-keepalive.yml` melakukan query ke `/rest/v1/bahan_baku?select=id&limit=1` menggunakan `ANON_KEY` — setelah migrasi `016` mencabut `SELECT` dari role `anon`, ping ini kemungkinan mengembalikan HTTP 401/403 (tidak >= 500 sehingga job tetap pass, namun penting dicatat untuk evaluasi).

---

## 7. Business Logic Utama

1. **Perhitungan Saldo Stok**: `saldo_akhir = stok_awal + SUM(IN posted) - SUM(OUT posted)` melalui view `v_saldo_bahan_baku` dan fungsi `get_saldo_bahan()`.
2. **Barang Masuk & Belanja Harian**: Mendukung input manual ala Excel & upload file PO Excel. Kategori `BAR` dan `KITCHEN` masuk ke `belanja_harian` sekaligus mencatat transaksi `MANUAL_IN` ke stok; kategori `STAFF_MEAL` dan `OPERASIONAL` hanya tercatat di `belanja_harian` (non-stok). Menyertakan pelacakan harga & alert kenaikan harga >= 10%.
3. **Barang Keluar (POS & Manual)**:
   - **Import POS (Excel/CSV)**: Mencocokkan nama menu (+ varian Panas/Dingin, alias map, token similarity), melewati item Kitchen jika belum ada di Master Menu, menghitung kebutuhan bahan baku aktif dari `recipe`, lalu memanggil `catat_penjualan()` dengan `pos_import_ref` untuk anti double-import.
   - **Kasir / POS Grid**: Keranjang manual per menu -> kalkulasi konsumsi bahan aktif -> `catat_penjualan()`.
   - **Manual OUT**: Waste/Expired/Testing/Operational/Other -> `catat_transaksi_manual()`.
   - **Quick Restock**: Modal tambah stok cepat jika ditemukan kekurangan stok saat closing POS atau Input Masak.
4. **BOM & Input Masak**:
   - Template BOM (`bom_batch` + `bom_batch_detail`) mendukung penanda `is_utama` (migrasi 019) untuk auto-scaling proporsional bumbu/pendukung.
   - `catat_masak()` mencatat pasangan transaksi `OUT` (bahan terpakai) dan `IN` (hasil `BAHAN_PRODUKSI`) dengan `produksi_id` yang sama. Migrasi 023 mendukung `allow_negative` pada bahan pendukung/bumbu.
5. **Rekap Mutasi & Variance Check**:
   - `RekapMutasiPage`: Matriks saldo awal + IN/OUT harian + saldo akhir (termasuk format cetak Kitchen).
   - `VariancePage`: Upload file Excel opname manual, pencocokan nama bahan, komparasi arus IN/OUT manual vs sistem, klasifikasi warna (`#C6EFCE` 0, `#DDEBF7` surplus, `#FFC7CE` deficit).
6. **Proteksi Database (Backup, Tutup Buku, Restore)**:
   - Ekspor snapshot JSON/Excel seluruh 10 tabel operasional.
   - Tutup buku melipat mutasi posted `<= cutoff_date` ke `bahan_baku.stok_awal` agar `saldo_akhir` tetap identik sebelum menghapus transaksi lama.
   - Restore JSON mode `merge` (upsert) atau `replace` (hapus semua lalu insert ulang).

---

## 8. Integrasi Pihak Ketiga & Konfigurasi Environment

- **Supabase Cloud**: Auth, PostgreSQL, PostgREST.
- **Konfigurasi Environment**:
  - `.env.example` dan `.env.local` mendefinisikan `VITE_SUPABASE_URL` dan `VITE_SUPABASE_ANON_KEY` (nilai key dirahasiakan sesuai aturan keamanan proyek).
  - Fallback hardcoded di `src/lib/supabase.ts`: `"https://placeholder.supabase.co"` dan `"placeholder-key"` jika env tidak tersedia.
- **Deployment**: `vercel.json` (SPA rewrite `/(.*) -> /index.html`).

---

## 9. Fitur Belum Selesai / Legacy / Potensi Inkonsistensi Awal

Berdasarkan inspeksi kode & migrasi:
1. **Enum & Fungsi Legacy**:
   - `recipe_status` enum (`'DRAFT', 'COMPLETE'`) didefinisikan di `001_initial_schema.sql` namun tidak dipakai oleh tabel mana pun.
   - RPC `catat_produksi()` (migrasi 013 & 016) masih ada di database, sedangkan UI `ProduksiPage` hanya menggunakan `catat_masak()`.
2. **Fallback Client-Side untuk Migrasi Lama**:
   - `BarangKeluarPage`, `BarangKeluarPosGrid`, `QuickRestockModal`, `RiwayatPage` masih memiliki fallback DML langsung jika RPC 018 belum ada; dan `BarangMasukExcelGrid`, `BarangMasukRekap`, `priceTracker` memiliki fallback `localStorage` jika tabel `belanja_harian` belum ada. Perlu diuji konsistensi & risiko keamanannya.
3. **Ketiadaan Automated Test Suite**:
   - Belum ada test unit/integrasi untuk business logic krusial (`varianceCheck.ts`, `bomScaling.ts`, `importBarangMasuk.ts`, `priceTracker.ts`, `databaseBackup.ts`, maupun UI/API).
4. **Inkonsistensi Kecil Tipe & Validasi**:
   - `src/types/database.ts` belum mendaftarkan tabel `bom_batch`, `bom_batch_detail`, `belanja_harian`, `app_maintenance`, dan RPC baru (`catat_masak`, `catat_penjualan`, dll.) sehingga banyak pemanggilan menggunakan `as any`.
   - `tsconfig.json` (`noUnusedLocals: false`) vs `tsconfig.app.json` (`noUnusedLocals: true`) memiliki perbedaan setting.

---

## 10. Daftar Modul yang Akan Diaudit (Scope Phase 2–5)

1. **Modul Autentikasi & Manajemen Sesi** (`LoginPage`, `AuthProvider`, `authStore`, `PrivateRoute`, `profiles` RLS & trigger)
2. **Modul Dashboard & Monitoring** (`DashboardPage`, `v_saldo_bahan_baku`, `v_mutasi_dashboard`, `v_mutasi_menu`)
3. **Modul Barang Masuk, Belanja Harian & Pantau Harga** (`BarangMasukPage`, `BarangMasukExcelGrid`, `BarangMasukRekap`, `BarangMasukPantauHarga`, `importBarangMasuk.ts`, `priceTracker.ts`, `exportBelanjaExcel.ts`)
4. **Modul Barang Keluar & Closing POS** (`BarangKeluarPage`, `BarangKeluarPenjualan`, `BarangKeluarPosGrid`, `QuickRestockModal`, `catat_penjualan`, `catat_transaksi_manual`)
5. **Modul Input Masak & BOM** (`ProduksiPage`, `BomPage`, `bomScaling.ts`, `catat_masak`, `catat_produksi`)
6. **Modul Riwayat Transaksi** (`RiwayatPage`, `hapus_transaksi`)
7. **Modul Master Data (Bahan Baku, Menu, Recipe, Wizard)** (`BahanBakuPage`, `MenuPage`, `RecipePage`, `TambahMenuWizardModal`)
8. **Modul Laporan (Rekap Mutasi & Cek Variance)** (`RekapMutasiPage`, `kitchenMutasiTemplate.ts`, `VariancePage`, `varianceCheck.ts`)
9. **Modul Backup, Tutup Buku & Restore Database** (`BackupDatabasePage`, `databaseBackup.ts`, migrasi `022`)
10. **Modul Infrastruktur, Keamanan DB/RLS, Build & Reliability** (Supabase RLS/Grants, `.env`/bundle exposure, Vercel/GitHub Actions, ErrorBoundary, concurrency/race conditions)
