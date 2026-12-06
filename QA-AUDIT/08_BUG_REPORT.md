# 08 — CONSOLIDATED BUG & VULNERABILITY REPORT (PHASE 9 STATUS)

**Proyek**: Inventori Berlaris (`inventory-web`)  
**Terakhir Diperbarui**: 2026-12-06 (Phase 9 Post-Audit Validation)  
**Total Temuan**: **23 Temuan** (18 dari Phase 3–5 + 5 temuan validasi `024` dari Phase 9)

---

## Ringkasan Status Bug

| Status | Jumlah Baris | Keterangan |
|---|---|---|
| **VERIFIED** | **3** (+1 parsial) | `BUG-04`, `BUG-10`, `BUG-13` (lulus `npm test`), serta `BUG-16` (bundle & ekuivalensi `TC-RPT-02` teruji; RPC `024` `PENDING DEPLOY`) |
| **FIXED** | **6** (+1 parsial) | `BUG-07`, `BUG-11`, `BUG-12`, `BUG-15`, `BUG-17`, `BUG-18` (kode diperbaiki & build/lint lulus; UI live belum diuji), serta `BUG-09` (fallback `TC-OUT-06` dihapus; RPC wizard `PENDING DEPLOY`) |
| **PENDING DEPLOY** | **10** (+2 parsial) | `BUG-01`, `BUG-02 / VAL-03`, `BUG-03`, `BUG-05`, `BUG-06`, `BUG-08 / VAL-02`, `VAL-01`, `VAL-04`, `BUG-14`, `VAL-05` + komponen RPC dari `BUG-09` & `BUG-16` — menunggu eksekusi SQL `024` di staging/live |
| **OPEN (RESIDUAL RISK)** | **1** | `RESIDUAL-01` — Bypass anti double-import POS via rename file (`pos_import_ref` berbasis nama file) |

---

## Daftar Temuan Utama & Status Terkini

| ID | Severity | Judul | Lokasi | Status Phase 9 |
|---|---|---|---|---|
| **BUG-01** | CRITICAL | Direct PostgREST `INSERT` bypass pada `transaksi`, `transaksi_detail`, `penjualan`, `penjualan_detail` | `001`, `024:824-839` | **PENDING DEPLOY** (ditutup di `024` + fallback DML dihapus di `TC-OUT-06`) |
| **BUG-02 / VAL-03** | CRITICAL | Non-atomic Barang Masuk + Belanja + direct `INSERT` `belanja_harian` + rekonsiliasi `p_belanja_rows` | `BarangMasukExcelGrid.tsx`, `024:410-555` | **PENDING DEPLOY** (`catat_belanja_dan_stok` + `belanja_insert_via_rpc` di `024`) |
| **BUG-03** | CRITICAL | Non-atomic `DELETE` + `INSERT` pada edit BOM & save Recipe | `BomPage.tsx`, `RecipePage.tsx`, `024:557-715` | **PENDING DEPLOY** (`simpan_bom_batch` & `simpan_recipe_menu` di `024`) |
| **BUG-04** | HIGH | Parser ribuan titik mengubah `"Rp 8.500"` -> `8.5` & `"1.250.000"` -> `0` | `utils.ts`, `importBarangMasuk.ts`, `varianceCheck.ts`, `BarangKeluarPenjualan.tsx` | **VERIFIED** (`parseLocaleNumber` di `npm test` 13/13 PASS) |
| **BUG-05** | HIGH | `staff` dapat ubah nominal/qty di `belanja_harian` (`belanja_update_auth`) | `020`, `024:416-446` | **PENDING DEPLOY** (`belanja_update_admin` + `update_status_bayar_belanja` di `024`) |
| **BUG-06** | HIGH | Bypass stok via client-controlled `allow_negative` di `catat_masak` | `023`, `024:296-339` | **PENDING DEPLOY** (validasi server `BAHAN_BAKU` & non-`is_utama` di `024`) |
| **BUG-07** | HIGH | `authStore` mem-persist `profile.role` di `localStorage` & tidak reset saat gagal fetch | `src/stores/authStore.ts` | **FIXED** (`persist` dihapus, `loading: true` saat refresh; uji login live `NOT TESTED`) |
| **BUG-08 / VAL-02** | HIGH | Ketiadaan audit trail komprehensif (`audit_logs`) | `024:17-261, 376-788` | **PENDING DEPLOY** (`audit_logs` + trigger `stok_awal`, `role`, `belanja`, `menu`, `bom`, + log di RPC `hapus_transaksi`, `tutup_buku`, `restore`) |
| **VAL-01** | HIGH | Default privilege `004` tetap beri `INSERT/UPDATE/DELETE` pada `audit_logs` untuk `authenticated` | `024:36-57` | **PENDING DEPLOY** (`revoke all ... from public, anon, authenticated` + trigger `trg_audit_logs_immutable`) |
| **VAL-04** | HIGH | Missing validasi `qty_asal > 0` & duplikat di `simpan_bom_batch` / `buat_menu_dengan_resep` | `024:557-788` | **PENDING DEPLOY** (validasi eksplisit di `024`) |
| **BUG-09** | HIGH | Non-atomic `TambahMenuWizardModal` & fallback DML non-RPC (`TC-OUT-06`) | `TambahMenuWizardModal.tsx`, `BarangKeluar*`, `QuickRestockModal.tsx`, `024:717-788` | **FIXED / PENDING DEPLOY** (fallback dihapus; RPC `buat_menu_dengan_resep` menunggu deploy `024`) |
| **BUG-10** | HIGH | `findBahanMatch` salah cocok `"AIR MINERAL"` -> `"AIR"` | `src/lib/varianceCheck.ts` | **VERIFIED** (`npm test` 13/13 PASS) |
| **BUG-11** | HIGH | `tokenScore` `NaN` & substring match terlalu pendek di POS Import | `BarangKeluarPenjualan.tsx` | **FIXED** (`minSize === 0` guard, `n.length >= 4`, `readAsArrayBuffer`) |
| **BUG-12** | HIGH | Query tanpa `fetchAllRows` di `BarangMasukRekap` & `allRecipes` + missing invalidation | `BarangMasukRekap.tsx`, `BarangKeluar*` | **FIXED** (`fetchAllRows` & invalidasi `belanja-harian-all-history` ditambahkan) |
| **BUG-13** | MEDIUM | Excel Formula Injection (CWE-1236) | `utils.ts` + 5 file ekspor | **VERIFIED** (`sanitizeExcelCell` lulus `npm test`) |
| **BUG-14** | MEDIUM | `get_database_health()` terbuka untuk `staff` | `022`, `024:341-408` | **PENDING DEPLOY** (dibatasi `admin` di `024`) |
| **BUG-15** | MEDIUM | `MenuPage` timpa `created_by` saat update & `LoginPage` double `signIn` | `MenuPage.tsx`, `LoginPage.tsx` | **FIXED** |
| **BUG-16 / TC-RPT-02** | MEDIUM | Bundle 2.08 MB & unbounded history queries `VariancePage` / `RekapMutasiPage` | `App.tsx`, `VariancePage.tsx`, `RekapMutasiPage.tsx`, `024:790-822` | **VERIFIED (Bundle & Math) / PENDING DEPLOY (RPC `get_saldo_bahan_before_date`)** |
| **VAL-05** | MEDIUM | Inkonsistensi UTC vs WIB pada `update_status_bayar_belanja` & `eksekusi_tutup_buku` | `024:282, 434` | **PENDING DEPLOY** (memakai `Asia/Jakarta` di `024`) |
| **BUG-17** | LOW | Input angka `ProduksiPage` hapus `"0"` saat ketik `0.5` | `src/pages/ProduksiPage.tsx` | **FIXED** (`qtyStr`) |
| **BUG-18** | LOW | `supabase-keepalive.yml` ping tabel non-anon (HTTP 401) | `.github/workflows/supabase-keepalive.yml` | **FIXED** (`/auth/v1/health`) |
| **RESIDUAL-01** | MEDIUM | Anti double-import `pos_import_ref` berbasis nama file dapat dilewati via rename | `BarangKeluarPenjualan.tsx:415` | **OPEN** (direkomendasikan memakai hash konten file/payload di iterasi berikutnya) |
