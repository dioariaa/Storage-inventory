# 12 — PHASE 9: VALIDATION, BACKLOG RESOLUTION & RELEASE READINESS REPORT

**Proyek**: Inventori Berlaris (`inventory-web`)  
**Fase**: PHASE 9 — Post-Audit Validation & Release Readiness  
**Tanggal**: 2026-12-06  
**Branch**: `qa/audit-fixes-2026-12-06`

---

## 1. Status Environment & Pembatasan Pengujian Live

| Komponen / Kebutuhan | Status Aktual | Dampak terhadap Phase 9 |
|---|---|---|
| **Supabase CLI (`supabase`)** | **Tidak terpasang** | Tidak dapat menjalankan `supabase start` / PostgreSQL lokal untuk eksekusi uji migrasi `024`. |
| **PostgreSQL Client (`psql`) / Docker** | **Tidak terpasang** | Tidak ada instance DB lokal terisolasi untuk uji DDL/RLS/atomicity/trigger. |
| **Staging Database & Akun Test (`admin` / `staff`)** | **Tidak tersedia** | Hanya tersedia `.env.local` menuju Supabase Production. Pengujian tulis/destruktif pada DB live **BLOCKED**. |
| **Playwright (`playwright`)** | **Tidak terpasang** | Belum ada `@playwright/test` maupun binary browser. Blueprint [tests/e2e/inventory.spec.ts](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/tests/e2e/inventory.spec.ts) sudah dibuat, eksekusi live **BLOCKED**. |
| **Node.js & Runner Lokal (`Node v26.13.1`)** | **Tersedia** | `npm test` (13/13 PASS), `npm run test:perf` (4/4 PASS), `npm run lint` (0 errors), dan `npm run build` (exit 0) teruji lokal. |

---

## 2. Perbaikan Temuan Review `024_qa_security_and_atomic_fixes.sql` (`VAL-01` s.d. `VAL-06`)

Seluruh celah SQL yang ditemukan pada review awal [024_qa_security_and_atomic_fixes.sql](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/supabase/migrations/024_qa_security_and_atomic_fixes.sql) telah diperbaiki pada skrip SQL (status: **`PENDING DEPLOY`** karena belum dijalankan pada database target):

| ID | Severity | Temuan Awal | Perbaikan di `024_qa_security_and_atomic_fixes.sql` | Status |
|---|---|---|---|---|
| **VAL-01** | HIGH | Default privilege `004` masih memberi `INSERT/UPDATE/DELETE` pada `audit_logs` ke `authenticated`, dan FK `user_id` berisiko memblokir hapus akun | Drop `audit_logs_user_id_fkey`, tambah `revoke all on public.audit_logs from public, anon, authenticated; grant select on public.audit_logs to authenticated;`, serta trigger `trg_audit_logs_immutable` (`BEFORE UPDATE OR DELETE`) yang melempar exception. | **PENDING DEPLOY** |
| **VAL-02** | HIGH | `audit_logs` belum mencatat mutasi kritis lain (`profiles.role`, `belanja_harian`, `menu`, `bom_batch`, `tutup_buku`, `restore`, `simpan_bom_batch`, `simpan_recipe_menu`, `buat_menu_dengan_resep`) | Menambah trigger audit pada `profiles` (`role`), `belanja_harian` (`UPDATE`/`DELETE` non-archive via `app.audit_source`), `menu` (`UPDATE`/`DELETE`), `bom_batch` (`DELETE`), serta insert eksplisit ke `audit_logs` pada RPC `eksekusi_tutup_buku`, `restore_database_snapshot`, `simpan_bom_batch`, `simpan_recipe_menu`, `buat_menu_dengan_resep`, `hapus_transaksi`, dan `update_status_bayar_belanja`. | **PENDING DEPLOY** |
| **VAL-03** | CRITICAL | Policy `belanja_insert_auth` masih izinkan direct `INSERT` ke `belanja_harian`; `catat_belanja_dan_stok` terima `p_items_stok` & `p_belanja_rows` tanpa verifikasi silang | Mengganti policy menjadi `belanja_insert_via_rpc` (`with check (false)`). `catat_belanja_dan_stok` kini menurunkan baris stok `MANUAL_IN` langsung dari `p_belanja_rows` (`po_to IN ('BAR', 'KITCHEN')`), memvalidasi `bahan_baku_id` aktif & `qty > 0` sebelum insert. | **PENDING DEPLOY** |
| **VAL-04** | HIGH | Tidak ada validasi `qty > 0`, duplikasi bahan, dan field wajib pada `simpan_bom_batch`, `simpan_recipe_menu`, `buat_menu_dengan_resep`, serta `stok_awal < 0` | Menambahkan pengecekan eksplisit `qty > 0`, anti-duplikat `bahan_baku_id`, eksistensi bahan/menu, dan `stok_awal >= 0` di dalam RPC terkait. | **PENDING DEPLOY** |
| **VAL-05** | MEDIUM | Inkonsistensi UTC vs WIB (`current_date`) di `update_status_bayar_belanja` & `eksekusi_tutup_buku` | Menggunakan `(now() at time zone 'Asia/Jakarta')::date` serta pengecekan `IF NOT FOUND` pada `update_status_bayar_belanja`. | **PENDING DEPLOY** |
| **VAL-06** | MEDIUM | Verifikasi idempotensi re-run migrasi `024` | Seluruh DDL/policy/trigger memakai `IF NOT EXISTS` / `DROP IF EXISTS` / `CREATE OR REPLACE` dan diakhiri `notify pgrst, 'reload schema';` (wajib dijalankan sesudah `001`–`023`). | **PENDING DEPLOY** |

---

## 3. Penyelesaian Backlog Phase 9 (`TC-OUT-06` & `TC-RPT-02`)

### A. `TC-OUT-06`: Penghapusan Fallback DML Non-RPC & Non-Atomik
- **Root Cause**: 5 file UI sebelumnya memiliki fallback multi-insert client-side langsung ke `transaksi`, `transaksi_detail`, `penjualan`, dan `penjualan_detail` apabila RPC mengembalikan `PGRST202`/`42883`. Hal ini bertentangan dengan penutupan direct `INSERT` RLS di `024` dan berisiko orphan records / stok minus bila RPC belum terpasang.
- **Perbaikan**: Jalur fallback DML non-atomik dihapus pada [BarangKeluarPage.tsx](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/src/pages/BarangKeluarPage.tsx), [BarangKeluarPosGrid.tsx](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/src/components/barang-keluar/BarangKeluarPosGrid.tsx), [BarangKeluarPenjualan.tsx](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/src/components/barang-keluar/BarangKeluarPenjualan.tsx), [QuickRestockModal.tsx](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/src/components/barang-keluar/QuickRestockModal.tsx), dan [BarangMasukExcelGrid.tsx](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/src/components/barang-masuk/BarangMasukExcelGrid.tsx), diganti pesan error jelas agar Admin menjalankan migrasi SQL `018`/`021`/`024`.
- **Status**: **`FIXED`** (lint & build lulus; eksekusi error-path UI live belum dijalankan).

### B. `TC-RPT-02`: Bounded Queries di `VariancePage` & `RekapMutasiPage`
- **Root Cause**: `VariancePage` menarik seluruh histori `transaksi_detail` tanpa filter tanggal bahkan sebelum file opname dipilih; `RekapMutasiPage` menarik seluruh `transaksi_detail <= dateTo` hanya untuk menghitung `saldoAwal` sebelum `dateFrom`.
- **Perbaikan**:
  1. Menambah RPC `get_saldo_bahan_before_date(p_date date)` pada `024_qa_security_and_atomic_fixes.sql` (`authenticated` only).
  2. Memperbarui [VariancePage.tsx](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/src/pages/VariancePage.tsx) (`enabled: Boolean(minDate && maxDate)`) dan [RekapMutasiPage.tsx](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/src/pages/RekapMutasiPage.tsx) untuk memakai `get_saldo_bahan_before_date` + fetch `transaksi_detail` terbatas pada `[minDate, maxDate]` / `[dateFrom, dateTo]` (dengan fallback aman `<= maxDate` / `<= dateTo` jika `024` belum di-deploy).
  3. Menambahkan test ekuivalensi matematis di [tests/core.test.mjs](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/tests/core.test.mjs).
- **Status**: Ekuivalensi matematis **`VERIFIED`** (`npm test` 13/13 PASS); RPC DB `get_saldo_bahan_before_date` **`PENDING DEPLOY`**.

---

## 4. Ringkasan Eksekusi Pengujian Terbaru (`task-340`)

- `npm test` (`tests/core.test.mjs`): **13/13 PASS, 0 FAIL** (`2871.82 ms`).
- `npm run test:perf` (`tests/perf.test.mjs`): **4/4 PASS, 0 FAIL** (`3191.28 ms`; 200×31 Variance `147.8 ms` / heap `+14.71 MB`; 10k price trends `119.0 ms`; 500 PO `168.8 ms`; 300 kitchen `3.4 ms`).
- `npm run lint` (`oxlint`): **0 errors, 3 pre-existing warnings** pada 61 file (`745 ms`).
- `npm run build` (`tsc --noEmit && vite build`): **exit code 0** (`9.97 s`, entry `306.08 kB`).
- Live DB RBAC, Atomicity Rollback, Immutable `audit_logs`, & Playwright E2E (`tests/e2e/inventory.spec.ts`): **`BLOCKED`** (tanpa Supabase Staging, akun test, dan Playwright).

---

## 5. Release Gate Verdict

**`FAIL (RELEASE BLOCKED — PENDING STAGING MIGRATION 024 & LIVE VERIFICATION)`** — lihat rincian lengkap di [11_FINAL_QA_REPORT.md](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/QA-AUDIT/11_FINAL_QA_REPORT.md).
