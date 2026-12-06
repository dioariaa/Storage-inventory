# 07 — PERFORMANCE, RELIABILITY & UI/UX REPORT

**Proyek**: Inventori Berlaris (`inventory-web`)  
**Terakhir Diperbarui**: 2026-12-06 (Phase 9 Post-Audit Validation)

---

## 1. Benchmark Dataset Sintetis (`npm run test:perf`) — **VERIFIED**

Pengujian dijalankan lokal terhadap modul logika dengan dataset sintetis (`tests/perf.test.mjs`):

| Test ID | Skenario & Volume Data Sintetis | Target | Hasil Aktual | Status |
|---|---|---|---|---|
| **PERF-01** | `parseOpnameRows` + `findBahanMatch` + `computeVariance` pada **200 item × 31 hari** (6.200 sel) | `< 1500 ms` | **147.8 ms** (inner loop `140.8 ms`, heap delta **`14.71 MB`**) | **VERIFIED (PASS)** |
| **PERF-02** | `buildPriceTrends` pada **10.000 baris `belanja_harian`** (250 item × 40 riwayat) | `< 1500 ms` | **119.0 ms** (inner `106.9 ms`) | **VERIFIED (PASS)** |
| **PERF-03** | `parsePoExcelRows` + `matchPoItemToBahan` + `convertPoQty` pada **500 baris PO × 200 item master** | `< 1500 ms` | **168.8 ms** (inner `167.4 ms`) | **VERIFIED (PASS)** |
| **PERF-04** | `buildKitchenTemplateSections` pada **300 item Kitchen** | `< 200 ms` | **3.4 ms** (inner `2.5 ms`) | **VERIFIED (PASS)** |

---

## 2. Optimasi Query & Bundle (Phase 6 & Phase 9)

1. **Bundle Code-Splitting (`src/App.tsx`) — VERIFIED**:
   - Route-level `React.lazy` + `Suspense` memangkas bundle JS awal dari `2,081.61 kB` (gzip `656.92 kB`) menjadi **`306.08 kB`** (gzip **`96.14 kB`**).
2. **Backlog `TC-RPT-02` (Unbounded Query `VariancePage` & `RekapMutasiPage`) — FIXED (Equivalence VERIFIED; RPC `024` PENDING DEPLOY)**:
   - Menambahkan RPC `get_saldo_bahan_before_date(p_date)` di `024`.
   - `VariancePage.tsx` kini hanya memuat `transaksi_detail` setelah file Excel diunggah (`enabled: Boolean(minDate && maxDate)`) dan dibatasi pada rentang `[minDate, maxDate]` ketika RPC `024` aktif (fallback aman `<= maxDate` sebelum `024` dijalankan).
   - `RekapMutasiPage.tsx` memakai `get_saldo_bahan_before_date(dateFrom)` + query `[dateFrom, dateTo]`.
   - Ekuivalensi matematis `computeVariance` antara full-history dan precomputed opening + bounded range telah **VERIFIED** pada `tests/core.test.mjs` (test ke-13).
3. **Pagination `fetchAllRows` (`BUG-12`) — FIXED**:
   - Ditambahkan pada `BarangMasukRekap` (`belanja_harian`), `BarangKeluarPenjualan` (`menu`, `v_saldo_bahan_baku`, `recipe`), dan `BarangKeluarPosGrid` (`menu`, `recipe`, `v_saldo_bahan_baku`).
   - *Sisa Catatan*: `BahanBakuPage` (`bahan_baku`, `v_saldo_bahan_baku`), `MenuPage` (`menu`), dan `DashboardPage` (`v_saldo_bahan_baku`) belum memakai `fetchAllRows` (aman selama master item < 1.000 baris, perlu ditambahkan bila master > 1.000).
4. **Database Query Efficiency Live (Staging)**:
   - Pengukuran latency query PostgreSQL live (`EXPLAIN ANALYZE`) dengan dataset besar pada database staging berstatus **`BLOCKED`** (belum ada database staging).

---

## 3. Reliability & Failure Handling

- **Backlog `TC-OUT-06` (Fallback Non-RPC Barang Keluar & Masuk) — FIXED (CODE)**:
  - Seluruh jalur fallback direct DML multi-step pada `BarangKeluarPage.tsx`, `BarangKeluarPosGrid.tsx`, `BarangKeluarPenjualan.tsx`, `QuickRestockModal.tsx`, dan nested fallback di `BarangMasukExcelGrid.tsx` telah dihapus. Jika RPC atomik (`018`/`021`/`024`) belum tersedia, UI menolak secara aman dengan pesan instruktif agar tidak pernah terjadi transaksi parsial.
- **Simulasi Kegagalan Transaksi Live di Database**: Berstatus **`BLOCKED`** karena tidak tersedia Supabase Staging.
