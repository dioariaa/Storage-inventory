# 09 — FIX LOG (PHASE 6 & PHASE 9)

**Proyek**: Inventori Berlaris (`inventory-web`)  
**Git Branch**: `qa/audit-fixes-2026-12-06` (bercabang dari `main` commit `17959e5`)  
**Terakhir Diperbarui**: 2026-12-06 (Phase 9)

---

## Ringkasan Perubahan File & Status Verifikasi

| File | Perubahan | Bug / Item Terkait | Status |
|---|---|---|---|
| `supabase/migrations/024_qa_security_and_atomic_fixes.sql` | Migrasi SQL baru: `audit_logs` immutable (`revoke all` + trigger anti-mutasi), trigger audit lengkap (`stok_awal`, `role`, `belanja_harian`, `menu`, `bom_batch`), upgrade `hapus_transaksi`, `eksekusi_tutup_buku`, `restore_database_snapshot` untuk audit & WIB; `catat_belanja_dan_stok` dengan rekonsiliasi server-side `p_belanja_rows`; `simpan_bom_batch`, `simpan_recipe_menu`, `buat_menu_dengan_resep` dengan validasi ketat; `catat_masak` anti-bypass `allow_negative`; `get_database_health` admin-only; `get_saldo_bahan_before_date`; tutup direct `INSERT` ledger/penjualan/belanja. | `BUG-01..03`, `05..06`, `08..09`, `14`, `VAL-01..05`, `TC-RPT-02` | **PENDING DEPLOY** (belum dijalankan di DB staging/live) |
| `src/lib/utils.ts` | Menambahkan `parseLocaleNumber()` dan `sanitizeExcelCell()`. | `BUG-04`, `BUG-13` | **VERIFIED** (`npm test`) |
| `src/lib/importBarangMasuk.ts`, `src/lib/varianceCheck.ts` | Menggunakan `parseLocaleNumber()`, memperbaiki `findBahanMatch()` (cegah `"AIR"` cocok ke `"AIR MINERAL"`). | `BUG-04`, `BUG-10` | **VERIFIED** (`npm test`) |
| `src/lib/exportBelanjaExcel.ts`, `src/lib/priceTracker.ts`, `src/lib/kitchenMutasiTemplate.ts` | Menerapkan `sanitizeExcelCell()` pada ekspor Excel. | `BUG-13` | **VERIFIED** (`npm test` + `npm run build`) |
| `src/pages/RekapMutasiPage.tsx`, `src/pages/VariancePage.tsx` | Menerapkan `sanitizeExcelCell()` + optimasi `TC-RPT-02` (`get_saldo_bahan_before_date` + range `[minDate, maxDate]` dengan fallback aman). | `BUG-13`, `TC-RPT-02` | **FIXED / VERIFIED (Math & Build); RPC PENDING DEPLOY** |
| `src/pages/BarangKeluarPage.tsx`, `src/components/barang-keluar/BarangKeluarPosGrid.tsx`, `src/components/barang-keluar/BarangKeluarPenjualan.tsx`, `src/components/barang-keluar/QuickRestockModal.tsx` | Menghapus fallback DML non-atomik client-side (`TC-OUT-06`); menambah `fetchAllRows`, `parseLocaleNumber`, `readAsArrayBuffer`, guard `tokenScore` & `findBestMenuMatch`. | `TC-OUT-06`, `BUG-04`, `11`, `12` | **FIXED** (`npm run build` PASS) |
| `src/components/barang-masuk/BarangMasukExcelGrid.tsx`, `src/components/barang-masuk/BarangMasukRekap.tsx` | Menggunakan `catat_belanja_dan_stok` (`024`), hapus nested raw DML fallback, tambah `fetchAllRows`, `update_status_bayar_belanja`, & cache invalidation. | `BUG-02`, `BUG-05`, `BUG-12`, `TC-OUT-06` | **FIXED / PENDING DEPLOY (`024`)** |
| `src/pages/BomPage.tsx`, `src/pages/RecipePage.tsx`, `src/components/menu/TambahMenuWizardModal.tsx` | Menggunakan RPC atomik `simpan_bom_batch`, `simpan_recipe_menu`, `buat_menu_dengan_resep` (dengan fallback sementara sebelum `024` deploy). | `BUG-03`, `BUG-09` | **FIXED / PENDING DEPLOY (`024`)** |
| `src/stores/authStore.ts`, `src/pages/LoginPage.tsx`, `src/pages/MenuPage.tsx`, `src/pages/ProduksiPage.tsx`, `src/App.tsx`, `.github/workflows/supabase-keepalive.yml` | Hapus persist `profile` di `localStorage`, hapus double `signIn`, preserve `created_by` saat edit menu, `qtyStr` desimal di `ProduksiPage`, `React.lazy` code splitting, keepalive `/auth/v1/health`. | `BUG-07`, `15`, `16`, `17`, `18` | **FIXED / VERIFIED (Build `306.08 kB`)** |
| `tests/core.test.mjs`, `tests/perf.test.mjs`, `tests/e2e/inventory.spec.ts`, `package.json` | 13 unit/regression tests, 4 synthetic performance benchmarks, template Playwright E2E (siap pakai untuk staging). | Quality & Automation | **VERIFIED** (`core` & `perf` PASS); **BLOCKED** (`e2e`) |
