# 11 — FINAL QA REPORT & RELEASE GATE VERDICT (PHASE 9)

**Proyek**: Inventori Berlaris (`inventory-web`)  
**Branch Audit & Perbaikan**: `qa/audit-fixes-2026-12-06`  
**Tanggal**: 2026-12-06  
**Auditor**: Independent QA/QC & Application Security Validation (Phase 1–9)

---

## 1. RELEASE GATE VERDICT: **`FAIL (RELEASE BLOCKED — PENDING STAGING MIGRATION & LIVE VERIFICATION)`**

Sesuai kriteria ketat **Phase 9 Release Gate**:
> *"Aplikasi belum boleh dinyatakan PASS jika: Migration belum diverifikasi; Critical atau High vulnerability masih terbuka; Hak akses admin dan staff belum diuji; Atomicity transaksi penting belum terbukti; Regression test gagal; Ada potensi kehilangan atau manipulasi data yang belum ditangani."*

Meskipun seluruh perubahan source code aplikasi client-side, unit test (`13/13`), synthetic performance test (`4/4`), linter (`0 error`), typecheck, dan production build (`exit 0`) telah lulus di branch `qa/audit-fixes-2026-12-06`, status **Release Gate** ditetapkan sebagai **`FAIL / RELEASE BLOCKED`** dengan 4 alasan objektif:

1. **Migrasi SQL [024_qa_security_and_atomic_fixes.sql](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/supabase/migrations/024_qa_security_and_atomic_fixes.sql) berstatus `PENDING DEPLOY`**: Belum dieksekusi di database Supabase staging maupun production (dilarang menyentuh production selama audit; `supabase` CLI / `psql` / `docker` tidak tersedia). Hingga `024` dijalankan dan diverifikasi, kerentanan Critical/High sisi DB (`BUG-01`, `BUG-02/VAL-03`, `BUG-03`, `BUG-05`, `BUG-06`, `BUG-08/VAL-02`, `BUG-09`, `BUG-14`, `VAL-01`, `VAL-04`, `VAL-05`) **masih aktif di server target**.
2. **RBAC `staff` vs `admin` Live DB (`TC-RBAC-01`, `TC-RBAC-02`) berstatus `BLOCKED`**: Belum dapat diuji langsung karena tidak ada staging DB dan akun test `staff` & `admin` terpisah (baru akses `anon` yang terverifikasi HTTP `401`).
3. **Database Atomicity Rollback & Immutable Audit Log Live (`TC-ATOM-01`, `TC-AUDIT-01`) berstatus `BLOCKED`**: Simulasi kegagalan parsial di tengah transaksi PostgreSQL dan penolakan `UPDATE`/`DELETE` pada `audit_logs` baru direview pada skrip SQL `024`, belum dieksekusi live.
4. **End-to-End Browser Workflow (`TC-E2E-01`) berstatus `BLOCKED`**: Blueprint [inventory.spec.ts](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/tests/e2e/inventory.spec.ts) sudah disiapkan, tetapi Playwright dan staging belum tersedia untuk eksekusi nyata.

---

## 2. Ringkasan Metrik Test Case (`03_TEST_CASES.md`)

Total test case terdaftar: **54 test cases** (45 inti + 9 tambahan Phase 9) dengan klasifikasi status ketat:

| Status Phase 9 | Jumlah | Persentase | Cakupan |
|---|---:|---:|---|
| **`VERIFIED`** | **12** | 22.2% | 7 unit/logika bisnis (`TC-IN-01`, `TC-IN-06`, `TC-RPT-01`, `TC-VAR-01`, `TC-BKP-01`, `TC-INF-01` + `TC-RPT-02` math), 4 synthetic perf (`TC-PERF-01..04`), 1 live `anon` HTTP 401 (`TC-AUTH-07`), serta `oxlint` + `vite build` (`TC-INF-04`). |
| **`FIXED`** | **8** | 14.8% | Perbaikan client code sudah selesai & lolos kompilasi/build (`TC-AUTH-03`, `TC-AUTH-05`, `TC-OUT-01`, `TC-OUT-04`, `TC-OUT-06`, `TC-PROD-01`, `TC-RPT-02`, `TC-VAR-02`), namun alur penuh browser/DB live belum diuji. |
| **`PENDING DEPLOY`** | **13** | 24.1% | Patch SQL di `024_qa_security_and_atomic_fixes.sql` sudah siap (`TC-DASH-03`, `TC-IN-04`, `TC-IN-05`, `TC-BOM-01`, `TC-PROD-02`, `TC-HIST-02`, `TC-HIST-04`, `TC-MSTR-01..03`, `TC-BKP-02..03`, `TC-INF-02`), menunggu eksekusi di staging/target DB. |
| **`BLOCKED`** | **7** | 13.0% | Pengujian live DB & UI otomatis yang membutuhkan staging DB, akun test `staff`/`admin`, atau Playwright (`TC-BOM-02`, `TC-HIST-03`, `TC-RBAC-01`, `TC-RBAC-02`, `TC-ATOM-01`, `TC-AUDIT-01`, `TC-E2E-01`). |
| **`NOT TESTED`** | **14** | 25.9% | Skenario UI/DB interaktif yang belum dijalankan secara live (`TC-AUTH-01`, `02`, `04`, `06`, `TC-DASH-01..02`, `TC-IN-02..03`, `TC-OUT-02..03`, `TC-OUT-05`, `TC-PROD-03`, `TC-HIST-01`, `TC-INF-03`). |

### Ringkasan Temuan Bug & Kerentanan (`08_BUG_REPORT.md` — 23 Temuan dalam 22 Baris)
- **`VERIFIED` (unit/bundle)**: **3** (`BUG-04`, `BUG-10`, `BUG-13`) + parsial `BUG-16` (bundle & ekuivalensi `TC-RPT-02`).
- **`FIXED` (client code)**: **6** (`BUG-07`, `BUG-11`, `BUG-12`, `BUG-15`, `BUG-17`, `BUG-18`) + parsial `BUG-09` (hapus fallback DML `TC-OUT-06`).
- **`PENDING DEPLOY` (`024`)**: **10** baris murni (`BUG-01`, `BUG-02/VAL-03`, `BUG-03`, `BUG-05`, `BUG-06`, `BUG-08/VAL-02`, `VAL-01`, `VAL-04`, `BUG-14`, `VAL-05`) + bagian RPC pada `BUG-09` & `BUG-16`.
- **`OPEN` (Residual Risk)**: **1** (`RESIDUAL-01` — bypass anti double-import POS via rename nama file).

---

## 3. Catatan Perubahan Perilaku Bisnis yang Teridentifikasi

Sesuai ketentuan dokumentasi risiko perubahan perilaku bisnis sebelum deployment:
1. **Penghapusan Fallback DML Non-RPC (`TC-OUT-06`)**: Sebelumnya, jika RPC `018` / `021` / `024` belum terpasang di DB, [BarangKeluarPage.tsx](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/src/pages/BarangKeluarPage.tsx), [BarangKeluarPosGrid.tsx](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/src/components/barang-keluar/BarangKeluarPosGrid.tsx), [BarangKeluarPenjualan.tsx](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/src/components/barang-keluar/BarangKeluarPenjualan.tsx), [QuickRestockModal.tsx](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/src/components/barang-keluar/QuickRestockModal.tsx), dan [BarangMasukExcelGrid.tsx](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/src/components/barang-masuk/BarangMasukExcelGrid.tsx) melakukan multi-insert langsung ke tabel `transaksi`/`penjualan`. Kini fallback DML non-atomik tersebut dihapus total dan akan **melempar pesan error eksplisit** agar Admin menjalankan migrasi `018`/`021`/`024` terlebih dahulu. Konsekuensinya: **deploy frontend wajib dibarengi atau didahului oleh eksekusi SQL `024`**.
2. **Penyelarasan Zona Waktu Server ke WIB (`Asia/Jakarta`) (`VAL-05`)**: Fungsi `update_status_bayar_belanja` dan `eksekusi_tutup_buku` pada `024` kini memakai `(now() at time zone 'Asia/Jakarta')::date` alih-alih `current_date` (UTC), sehingga tanggal pembayaran/tutup buku di server tidak lagi mundur 1 hari pada transaksi pukul `00:00–06:59 WIB`.
3. **Pengetatan Validasi `catat_belanja_dan_stok` (`VAL-03`) & `simpan_bom_batch` (`VAL-04`)**:
   - `catat_belanja_dan_stok` tidak lagi menerima daftar `p_items_stok` terpisah yang berpotensi tidak sinkron dengan `p_belanja_rows`; item stok kini diturunkan langsung dari baris `p_belanja_rows` yang `po_to IN ('BAR', 'KITCHEN')` dan mewajibkan `bahan_baku` aktif.
   - `simpan_bom_batch` dan `buat_menu_dengan_resep` menolak `qty <= 0` atau bahan duplikat.
4. **Bounded Query + Fallback Sementara (`TC-RPT-02`)**: [VariancePage.tsx](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/src/pages/VariancePage.tsx) dan [RekapMutasiPage.tsx](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/src/pages/RekapMutasiPage.tsx) memanggil RPC `get_saldo_bahan_before_date` (tersedia setelah `024`), dan fallback ke query terikat `<= maxDate` / `<= dateTo` jika RPC mengembalikan `PGRST202`/`42883` sebelum `024` di-deploy.

---

## 4. Langkah Konkret Sebelum Layak Production (Go-Live Checklist)

1. **Siapkan Supabase Staging + Backup Snapshot Production**:
   - Ambil backup JSON via menu Backup & Data serta snapshot database Supabase saat ini sebelum menyentuh production.
   - Buat project/branch Supabase Staging terpisah serta 2 akun test (`admin` dan `staff` di `auth.users` + `public.profiles`).
2. **Deploy & Verifikasi `024_qa_security_and_atomic_fixes.sql` di Staging**:
   - Jalankan [024_qa_security_and_atomic_fixes.sql](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/supabase/migrations/024_qa_security_and_atomic_fixes.sql) di SQL Editor Staging (tidak error, idempoten, `notify pgrst, 'reload schema'` berjalan).
   - Verifikasi seluruh tabel `RLS enabled`, `audit_logs` hanya bisa `SELECT` oleh `authenticated`, dan direct `INSERT` ke `transaksi`/`penjualan`/`belanja_harian` ditolak.
3. **Jalankan Uji RBAC, Atomicity, Audit Log & Playwright E2E di Staging**:
   - Uji akses `staff` vs `admin` (`TC-RBAC-01`, `TC-RBAC-02`).
   - Simulasikan error di tengah `catat_belanja_dan_stok`, `simpan_bom_batch`, `catat_masak`, dan `jual_barang_batch` untuk membuktikan rollback penuh (`TC-ATOM-01`).
   - Pastikan `UPDATE`/`DELETE` `audit_logs` ditolak dan semua mutasi tercatat (`TC-AUDIT-01`).
   - Jalankan `npx playwright test` pada [inventory.spec.ts](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/tests/e2e/inventory.spec.ts) dengan environment staging (`TC-E2E-01`) lalu bersihkan data dummy.
4. **Go-Live Terkoordinasi**:
   - Jalankan `024` terlebih dahulu di Supabase Production, segera diikuti merge & deploy branch `qa/audit-fixes-2026-12-06` ke `main` agar frontend (yang kini mewajibkan RPC) dan backend SQL sinkron.
   - Pertimbangkan backlog lanjutan untuk menutup `RESIDUAL-01` (hash konten file POS untuk anti double-import).

---

## 5. Daftar Deliverables Audit (`/QA-AUDIT`)

1. [01_PROJECT_DISCOVERY.md](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/QA-AUDIT/01_PROJECT_DISCOVERY.md)
2. [02_TEST_PLAN.md](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/QA-AUDIT/02_TEST_PLAN.md)
3. [03_TEST_CASES.md](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/QA-AUDIT/03_TEST_CASES.md)
4. [04_FUNCTIONAL_TEST_REPORT.md](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/QA-AUDIT/04_FUNCTIONAL_TEST_REPORT.md)
5. [05_SECURITY_AUDIT.md](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/QA-AUDIT/05_SECURITY_AUDIT.md)
6. [06_FRAUD_ASSESSMENT.md](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/QA-AUDIT/06_FRAUD_ASSESSMENT.md)
7. [07_PERFORMANCE_REPORT.md](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/QA-AUDIT/07_PERFORMANCE_REPORT.md)
8. [08_BUG_REPORT.md](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/QA-AUDIT/08_BUG_REPORT.md)
9. [09_FIX_LOG.md](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/QA-AUDIT/09_FIX_LOG.md)
10. [10_REGRESSION_REPORT.md](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/QA-AUDIT/10_REGRESSION_REPORT.md)
11. [11_FINAL_QA_REPORT.md](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/QA-AUDIT/11_FINAL_QA_REPORT.md)
12. [12_PHASE9_VALIDATION_REPORT.md](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/QA-AUDIT/12_PHASE9_VALIDATION_REPORT.md)
