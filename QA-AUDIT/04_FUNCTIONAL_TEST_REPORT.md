# 04 — FUNCTIONAL, INTEGRATION & API TEST REPORT

**Proyek**: Inventori Berlaris (`inventory-web`)  
**Fase**: PHASE 3 — Functional, Integration, & API Testing  
**Tanggal**: 2026-12-06

---

## 1. Ringkasan Eksekusi Pengujian Nyata

Pengujian fungsional dijalankan menggunakan kombinasi:
1. **Isolated Automated Logic & Parser Tests (`node --test` + `jiti`)** pada modul `src/lib/*` (`audit_phase3.cjs`): **10 test suites -> 8 PASS, 2 FAIL**.
2. **Non-Destructive Live Supabase REST API Check** (read-only `GET`/`POST` dengan `anon` key tanpa modifikasi data): **7 endpoint -> seluruhnya HTTP 401 (`42501`)** (akses anonim diblokir sesuai migrasi `016`).
3. **White-Box Code & SQL RPC Trace** untuk seluruh flow CRUD, transaksi multi-step, fallback client-side, validasi form, dan ekspor Excel.

---

## 2. Hasil Test Runner Otomatis (Baseline Sebelum Perbaikan)

Perintah: `node --test "<scratch>/audit_phase3.cjs"`  
Hasil: **10 total, 8 PASS, 2 FAIL**.

| Test | Hasil | Temuan |
|---|---|---|
| `varianceCheck.toISO` | **PASS** | Validasi tanggal ISO, DD/MM/YYYY, Excel serial, dan penolakan `2026-02-31` / `31/02/2026` akurat. |
| `varianceCheck.parseOpnameRows` (rekap_mutasi) | **PASS** | Parsing & deteksi hitung fisik (`isCount`) serta variance `-50` akurat. |
| `varianceCheck.parseOpnameRows` (opname_bar Arabica merge) | **PASS** | 5 baris `ARABICA ...` tergabung menjadi `BEANS ARABICA (ALL ORIGIN)`. |
| `varianceCheck.findBahanMatch` | **FAIL** | Input `"AIR MINERAL"` cocok ke `"AIR"` (tap water, nonaktif) alih-alih `"MINERAL WATER"`, karena rule *containment bonus* (baris 582 `varianceCheck.ts`) memberi skor `0.883` untuk kata tunggal `"AIR"` terhadap frasa 2 kata `"AIR MINERAL"`. |
| `importBarangMasuk.parsePoExcelRows` | **FAIL** | Input harga `"Rp 8.500"` di-parse menjadi **`8.5`** (seharusnya **`8500`**)! Pada `importBarangMasuk.ts` (`parseNumber`) dan `varianceCheck.ts` (`num`), angka dengan pemisah ribuan titik tanpa koma (mis. `"8.500"` atau `"1.250.000"`) langsung di-cast `Number("8.500") = 8.5` dan `Number("1.250.000") = NaN -> 0`. |
| `bomScaling` (`computeScaleFactor`, `roundQty`, `resolveUtamaIds`) | **PASS** | Auto-scaling, pembulatan 3 desimal, dan mode Batch Standar bekerja sesuai spesifikasi. |
| `priceTracker` (`buildPriceTrends`, `compareDraftRowPrice`) | **PASS** | Deteksi lonjakan ≥10% dan anomali ≥100% akurat. |
| `databaseBackup.parseAndValidateBackupJson` | **PASS** | Penolakan JSON korup/kosong dan parsing payload v2 akurat. |
| `kitchenMutasiTemplate.buildKitchenTemplateSections` | **PASS** | Pemetaan slot 70 porsi + 6 utuh & pemisahan ekstra porsi vs bumbu akurat. |
| `utils` (`formatDate`, `formatNumber`, `formatRupiah`, `getErrorMessage`) | **PASS** | Penanganan `NaN`, `null`, string kosong, dan tanggal invalid aman. |

---

## 3. Temuan Fungsional, Integrasi & API Lainnya (White-Box Audit)

1. **Bug Kritis Non-Atomic Multi-Step Write (Partial Data Save)**:
   - **`BarangMasukExcelGrid.tsx:541-660`**: Menjalankan RPC `catat_transaksi_manual` terlebih dahulu (stok bertambah di DB), baru kemudian `.from("belanja_harian").insert(...)`. Jika insert `belanja_harian` gagal, stok terlanjur bertambah tanpa catatan belanja & hutang vendor.
   - **`BomPage.tsx:238-263`**: Update BOM menjalankan `update bom_batch` -> `delete bom_batch_detail` -> `insert bom_batch_detail`. Jika step 3 gagal, detail BOM hilang seluruhnya.
   - **`RecipePage.tsx:337-347`**: Simpan resep menjalankan `delete recipe` -> `insert recipe`. Jika step 2 gagal, seluruh resep menu terhapus.
   - **`TambahMenuWizardModal.tsx:157-213`**: Membuat `bahan_baku` -> `menu` -> `recipe` secara terpisah. Kegagalan di step tengah meninggalkan `bahan_baku` atau `menu` yatim tanpa resep.
2. **Bug Parsing Angka & Matching di POS Import (`BarangKeluarPenjualan.tsx`)**:
   - Baris 303: `parseFloat(String(row[colQtyIdx]).replace(",", "."))` mengubah angka ribuan berkoma seperti `"1,000"` menjadi `1` (1 unit bukan 1000).
   - Baris 139 (`tokenScore`): jika salah satu array token kosong (`min(ta.size, tb.size) === 0`), menghasilkan `NaN`.
   - Baris 174: `normalize(x.nama).includes(n) || n.includes(normalize(x.nama))` dapat mencocokkan nama pendek (mis. `"es"` atau string kosong `""` hasil normalisasi tanda baca) secara salah ke menu pertama yang mengandung substring tersebut.
3. **PostgREST 1000-Row Limit Missing `fetchAllRows` (`BarangMasukRekap.tsx` & lainnya)**:
   - `BarangMasukRekap.tsx:55` mengambil `belanja_harian` tanpa `fetchAllRows`, sehingga rentang tanggal dengan >1000 baris akan terpotong diam-diam.
   - Demikian pula `BahanBakuPage.tsx`, `MenuPage.tsx`, `DashboardPage.tsx` (`v_saldo_bahan_baku`), `BarangKeluarPenjualan.tsx` (`allRecipes`, `menu`, `v_saldo_bahan_baku`), dan `BarangKeluarPosGrid.tsx` belum memakai `fetchAllRows` (berisiko jika `recipe` > 1000 baris seiring pertumbuhan menu).
4. **Cache Invalidation Tidak Lengkap (`BarangMasukRekap.tsx` & `MenuPage.tsx`)**:
   - `BarangMasukRekap.tsx` saat update/delete tidak meng-invalidate `["belanja-harian-all-history"]`, sehingga halaman Pantau Harga & alert Dashboard tetap menampilkan data lama/terhapus sampai `staleTime` habis.
   - `MenuPage.tsx:103` saat edit menu mengirim `created_by: profile?.id`, menimpa pembuat asli menu.
5. **Validasi API/RPC (`018`, `021`, `022`, `023`)**:
   - `catat_penjualan` (`021`): Belum memvalidasi `(e->>'qty')::numeric` null/non-negatif di loop awal jika ada item invalid bersama item valid, meskipun filter `where (e->>'qty')::numeric > 0` mengabaikan baris `<= 0`.
   - `catat_masak` (`023`): Menjadikan parameter `p_bahan_in` & `p_bahan_out` tanpa mengecek `jsonb_typeof(...) <> 'array'` (berbeda dari `016` yang sempat mengecek `jsonb_typeof`, di `023` cek `jsonb_typeof` terhapus saat `create or replace function`!). Jika dikirim objek JSON `{}` bukan array `[]`, `jsonb_array_length` akan melempar error internal Postgres alih-alih pesan validasi rapi.
   - `LoginPage.tsx:49-53`: Setelah `signUp()`, kode selalu memanggil `signIn()` lagi meski `signUp` sudah menghasilkan session aktif (double network request).

---

## 4. Pengujian Non-Destruktif Live API Endpoint

| Endpoint (Metode) | Auth | Status Aktual | Kesimpulan |
|---|---|---|---|
| `GET /rest/v1/bahan_baku?select=id&limit=1` | `anon` | HTTP 401 (`42501`) | PASS (Akses anon diblokir) |
| `GET /rest/v1/profiles?select=id,role&limit=1` | `anon` | HTTP 401 (`42501`) | PASS (Akses anon diblokir) |
| `GET /rest/v1/transaksi?select=id&limit=1` | `anon` | HTTP 401 (`42501`) | PASS (Akses anon diblokir) |
| `GET /rest/v1/belanja_harian?select=id&limit=1` | `anon` | HTTP 401 (`42501`) | PASS (Akses anon diblokir) |
| `GET /rest/v1/bom_batch?select=id&limit=1` | `anon` | HTTP 401 (`42501`) | PASS (Akses anon diblokir) |
| `GET /rest/v1/v_saldo_bahan_baku?select=id&limit=1` | `anon` | HTTP 401 (`42501`) | PASS (Akses anon diblokir) |
| `POST /rest/v1/rpc/get_database_health` | `anon` | HTTP 401 (`42501`) | PASS (Akses anon diblokir) |
