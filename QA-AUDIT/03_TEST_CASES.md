# 03 — TEST CASES REGISTER (PHASE 9 STRICT VALIDATION STATUS)

**Proyek**: Inventori Berlaris (`inventory-web`)  
**Terakhir Diperbarui**: 2026-12-06 (Phase 9 Post-Audit Validation)  
**Definisi Status Ketat**:
- **`VERIFIED`**: Terbukti lolos melalui eksekusi nyata (`npm test`, `npm run test:perf`, `npm run lint`, `npm run build`, atau request HTTP live non-destruktif).
- **`FIXED`**: Perbaikan kode telah dibuat & terverifikasi kompilasi/static, namun alur penuh belum diuji live.
- **`PENDING DEPLOY`**: Perbaikan SQL (`024_qa_security_and_atomic_fixes.sql`) & kode sudah siap di branch QA, namun belum diterapkan ke database target.
- **`BLOCKED`**: Tidak dapat dieksekusi karena ketergantungan lingkungan (tidak ada Supabase Staging, `supabase`/`psql`/`docker`, akun test `admin`/`staff`, atau binary Playwright).
- **`NOT TESTED`**: Belum pernah dijalankan secara live.

---

## 1. Modul Autentikasi, Otorisasi & Manajemen Sesi

| Test ID | Module | Scenario | Expected Result | Actual Result | Status | Severity | Evidence |
|---|---|---|---|---|---|---|---|
| **TC-AUTH-01** | Auth & Session | Login dengan kredensial valid | Session terbentuk & redirect `/` | Tidak dijalankan (tanpa akun test staging) | **NOT TESTED** | Critical | - |
| **TC-AUTH-02** | Auth & Session | Login password salah / email tidak terdaftar | Pesan error ramah, `loading=false` | Validasi kode ada; belum diuji UI live | **NOT TESTED** | High | `LoginPage.tsx:10-21` |
| **TC-AUTH-03** | Auth & Session | Registrasi user baru tanpa double request | Role `staff`, tanpa `signIn` ganda | Kode `signIn` ganda dihapus | **FIXED** | High | `LoginPage.tsx:49-62` |
| **TC-AUTH-04** | Auth & Security | Privilege escalation saat SignUp `role: "admin"` | Trigger `016` memaksa `staff` | Belum diuji live ke Auth API | **NOT TESTED** | Critical | `016_qa_p0_fixes.sql:7-26` |
| **TC-AUTH-05** | Auth & Security | Tamper `berlaris-auth` di `localStorage` | `profile` tidak di-persist; reset saat fetch error | `persist` dihapus di `authStore.ts`; uji browser live belum jalan | **FIXED** | Critical | `authStore.ts:21-60` |
| **TC-AUTH-06** | Auth & Session | Logout & `queryClient.clear()` | Session & cache bersih | Kode ada; uji browser live belum jalan | **NOT TESTED** | High | `authStore.ts:99-108` |
| **TC-AUTH-07** | Auth & Security | Akses API PostgREST tanpa login (`anon` key) | Seluruh tabel/view/RPC ditolak 401/403 | 7 endpoint live mengembalikan **HTTP 401 (`42501`)** | **VERIFIED** | Critical | Live fetch Phase 3 |

---

## 2. Modul Dashboard & Monitoring

| Test ID | Module | Scenario | Expected Result | Actual Result | Status | Severity | Evidence |
|---|---|---|---|---|---|---|---|---|
| **TC-DASH-01** | Dashboard | Filter divisi & rentang tanggal | Stat & tabel terfilter akurat | Uji browser live belum jalan | **NOT TESTED** | Medium | `DashboardPage.tsx` |
| **TC-DASH-02** | Dashboard | Pagination > 1000 baris mutasi | `fetchAllRows` mengambil semua baris | Uji dataset live >1000 belum jalan | **NOT TESTED** | High | `DashboardPage.tsx:58-91` |
| **TC-DASH-03** | Dashboard | `get_database_health()` dibatasi Admin only | `staff` ditolak oleh RPC DB | Patch ditambahkan di `024` (belum deploy ke DB) | **PENDING DEPLOY** | Medium | `024:300-303` |

---

## 3. Modul Barang Masuk, Belanja Harian & Pantau Harga

| Test ID | Module | Scenario | Expected Result | Actual Result | Status | Severity | Evidence |
|---|---|---|---|---|---|---|---|---|
| **TC-IN-01** | Barang Masuk | Parse PO Excel (`"Rp 8.500"`, `"1.250.000"`, `"2,5" KG`) & konversi unit | Harga & konversi 100% akurat | Lulus unit test `npm test` (`parseLocaleNumber`, `importBarangMasuk`) | **VERIFIED** | High | `tests/core.test.mjs` (`npm test` PASS) |
| **TC-IN-02** | Barang Masuk | Pemisahan `BAR`/`KITCHEN` (stok) vs `STAFF_MEAL`/`OPERASIONAL` | Hanya `BAR`/`KITCHEN` masuk transaksi stok | Logika UI/SQL ada; belum diuji live | **NOT TESTED** | High | `BarangMasukExcelGrid.tsx`, `024` |
| **TC-IN-03** | Barang Masuk | Validasi input kosong, qty `<= 0`, bahan belum di-map | Validasi menolak sebelum RPC | Belum diuji UI live | **NOT TESTED** | Medium | `BarangMasukExcelGrid.tsx:520-538` |
| **TC-IN-04** | Barang Masuk | Atomicity `catat_belanja_dan_stok` (stok + belanja) | Rollback penuh bila gagal sebagian | RPC & rekonsiliasi `024` (`VAL-03`) siap, belum deploy | **PENDING DEPLOY** | Critical | `024:448-555` |
| **TC-IN-05** | Barang Masuk | Batasi direct `INSERT`/`UPDATE` `belanja_harian` oleh `staff` & `fetchAllRows` | `staff` hanya via RPC status bayar; >1000 baris aman | Kode `fetchAllRows` + `024` siap, belum deploy | **PENDING DEPLOY** | High | `024:410-446`, `BarangMasukRekap.tsx` |
| **TC-IN-06** | Pantau Harga | Perhitungan `effectiveUnitPrice`, kenaikan ≥10% & ≥100% | Akurat | Lulus unit test `npm test` | **VERIFIED** | Medium | `tests/core.test.mjs` (`npm test` PASS) |

---

## 4. Modul Barang Keluar & Closing POS

| Test ID | Module | Scenario | Expected Result | Actual Result | Status | Severity | Evidence |
|---|---|---|---|---|---|---|---|---|
| **TC-OUT-01** | Barang Keluar (POS Import) | Matching menu, `tokenScore` non-NaN, angka ribuan `"1,000"`, `fetchAllRows` | Matching aman & qty akurat | Perbaikan `parseLocaleNumber` teruji; alur UI file upload belum diuji live | **FIXED** | High | `BarangKeluarPenjualan.tsx`, `tests/core.test.mjs` |
| **TC-OUT-02** | Barang Keluar (POS Import) | Anti double-import `pos_import_ref` | Import ulang file sama ditolak | Belum diuji live ke DB | **NOT TESTED** | High | `021:40-44` |
| **TC-OUT-03** | Barang Keluar (POS Import) | Bypass double-import via rename file | Ditolak meski file di-rename | Risiko tersisa (belum pakai hash konten) | **NOT TESTED** | Medium | `BarangKeluarPenjualan.tsx:415` |
| **TC-OUT-04** | Barang Keluar (POS Grid) | Cart, shortage check, Quick Restock, `fetchAllRows` | Bahan nonaktif diabaikan; >1000 recipe aman | Kode `fetchAllRows` diperbaiki; UI live belum diuji | **FIXED** | High | `BarangKeluarPosGrid.tsx` |
| **TC-OUT-05** | Barang Keluar (Manual OUT) | Simpan Manual OUT & item duplikat > saldo | RPC agregasi & `FOR UPDATE` menolak | Belum diuji live ke DB | **NOT TESTED** | High | `018:82-104` |
| **TC-OUT-06** | Barang Keluar (Backlog) | Hapus fallback DML non-atomik client-side | Gagal aman dengan pesan migrasi jika RPC tidak ada | Fallback dihapus di 5 komponen & build lulus | **FIXED** | High | `BarangKeluarPage.tsx`, `PosGrid`, `Penjualan`, `QuickRestockModal` |

---

## 5. Modul BOM & Input Masak

| Test ID | Module | Scenario | Expected Result | Actual Result | Status | Severity | Evidence |
|---|---|---|---|---|---|---|---|---|
| **TC-BOM-01** | Atur BOM | Atomicity `simpan_bom_batch` + validasi `qty_asal > 0` (`VAL-04`) | Tidak hapus detail bila insert gagal; tolak `<= 0` | RPC `024` siap, belum deploy ke DB | **PENDING DEPLOY** | Critical | `024:557-665` |
| **TC-BOM-02** | Atur BOM (Security) | `staff` mencoba menulis `bom_batch` | Ditolak RLS `018` | Pengujian live `staff` diblokir (tanpa staging) | **BLOCKED** | High | `018:9-37` |
| **TC-PROD-01** | Input Masak | Auto-scaling proporsional (`bomScaling`) & input desimal `0.5` | Skala akurat; input `0.5` tidak terhapus | `bomScaling` **VERIFIED** (`npm test`); `qtyStr` UI **FIXED** | **FIXED** | High | `tests/core.test.mjs`, `ProduksiPage.tsx` |
| **TC-PROD-02** | Input Masak | `catat_masak()` cegah bypass `allow_negative` pada bahan utama | Ditolak server walau payload client dimanipulasi | Patch `024` siap, belum deploy ke DB | **PENDING DEPLOY** | Critical | `024:296-339` |
| **TC-PROD-03** | Input Masak | Duplikat baris `p_bahan_in` `allow_negative` campuran | `bool_and` menolak bypass | Belum diuji live ke DB | **NOT TESTED** | Medium | `024:299` |

---

## 6. Modul Riwayat Transaksi & Audit Trail

| Test ID | Module | Scenario | Expected Result | Actual Result | Status | Severity | Evidence |
|---|---|---|---|---|---|---|---|---|
| **TC-HIST-01** | Riwayat | Filter & Mode Nota vs Baris | Grouping akurat | Uji UI live belum jalan | **NOT TESTED** | Medium | `RiwayatPage.tsx` |
| **TC-HIST-02** | Riwayat | Hapus Nota (`hapus_transaksi`) | Hapus pasangan penjualan/produksi + catat `audit_logs` | Upgrade `024` siap, belum deploy | **PENDING DEPLOY** | High | `024:205-261` |
| **TC-HIST-03** | Riwayat (Security) | `staff` mencoba `hapus_transaksi` | Ditolak RLS & RPC | Uji live `staff` diblokir (tanpa staging) | **BLOCKED** | Critical | `024:214` |
| **TC-HIST-04** | Audit Trail | Logging `stok_awal`, `hapus_transaksi`, `tutup_buku`, `restore`, `belanja`, `bom/recipe/menu`, `role` | Seluruh aksi kritis tercatat di `audit_logs` | Skema & trigger `024` (`VAL-02`) siap, belum deploy | **PENDING DEPLOY** | High | `024:17-261, 376-785` |

---

## 7. Modul Master Data (Bahan Baku, Menu, Recipe, Wizard)

| Test ID | Module | Scenario | Expected Result | Actual Result | Status | Severity | Evidence |
|---|---|---|---|---|---|---|---|---|
| **TC-MSTR-01** | Bahan Baku | Audit perubahan `stok_awal` | Trigger mencatat `before` & `after` di `audit_logs` | Trigger `024` siap, belum deploy | **PENDING DEPLOY** | High | `024:62-91` |
| **TC-MSTR-02** | Menu & Wizard | Atomicity `buat_menu_dengan_resep` | Rollback penuh bila gagal di tengah | RPC `024` siap, belum deploy | **PENDING DEPLOY** | High | `024:717-788` |
| **TC-MSTR-03** | Recipe | Atomicity `simpan_recipe_menu` | Tidak hapus resep bila insert gagal | RPC `024` siap, belum deploy | **PENDING DEPLOY** | High | `024:667-715` |

---

## 8. Modul Laporan (Rekap Mutasi & Cek Variance)

| Test ID | Module | Scenario | Expected Result | Actual Result | Status | Severity | Evidence |
|---|---|---|---|---|---|---|---|---|
| **TC-RPT-01** | Rekap Mutasi | Template Kitchen 70 porsi + 6 utuh | Pemetaan slot & pembagian ekstra/bumbu tepat | Lulus unit test `npm test` | **VERIFIED** | High | `tests/core.test.mjs` (`npm test` PASS) |
| **TC-RPT-02** | Rekap & Variance (Backlog) | Bounded query `[minDate, maxDate]` + RPC `get_saldo_bahan_before_date` | Hasil 100% identik dengan full-history | Ekuivalensi matematis **VERIFIED** (`npm test`); RPC `024` **PENDING DEPLOY** | **FIXED** | Medium | `tests/core.test.mjs`, `VariancePage.tsx`, `RekapMutasiPage.tsx` |
| **TC-VAR-01** | Cek Variance | Parse opname, Arabica merge, `findBahanMatch`, `parseLocaleNumber` | Akurat termasuk `"AIR MINERAL"` & ribuan titik | Lulus unit test `npm test` | **VERIFIED** | High | `tests/core.test.mjs` (`npm test` PASS) |
| **TC-VAR-02** | Cek Variance | Export Excel Variance (`xlsx-js-style` header & warna) | Header & warna `#C6EFCE`/`#DDEBF7`/`#FFC7CE` | Dicek statis + sanitasi formula; inspeksi file `.xlsx` hasil klik UI belum jalan | **FIXED** | High | `VariancePage.tsx:238-256` |

---

## 9. Modul Backup, Tutup Buku & Restore Database

| Test ID | Module | Scenario | Expected Result | Actual Result | Status | Severity | Evidence |
|---|---|---|---|---|---|---|---|---|
| **TC-BKP-01** | Backup | Validasi JSON snapshot & penolakan file korup/kosong | File rusak/kosong ditolak | Lulus unit test `npm test` | **VERIFIED** | High | `tests/core.test.mjs` (`npm test` PASS) |
| **TC-BKP-02** | Tutup Buku | `eksekusi_tutup_buku` + audit log (`VAL-02`) | Lipat ke `stok_awal` & catat `audit_logs` | Upgrade `024` siap, belum deploy | **PENDING DEPLOY** | Critical | `024:263-410` |
| **TC-BKP-03** | Restore | `restore_database_snapshot` + audit log (`VAL-02`) | Restore atomik & catat `audit_logs` | Upgrade `024` siap, belum deploy | **PENDING DEPLOY** | Critical | `024:412-745` |

---

## 10. Modul Infrastruktur, Security, Performance, Atomicity & E2E (Phase 9)

| Test ID | Module | Scenario | Expected Result | Actual Result | Status | Severity | Evidence |
|---|---|---|---|---|---|---|---|---|
| **TC-INF-01** | Security | Sanitasi Excel Formula Injection & keep-alive `/auth/v1/health` | Prefix `=+-@\t\r` dinetralkan | `sanitizeExcelCell` lulus `npm test` | **VERIFIED** | High | `tests/core.test.mjs`, `supabase-keepalive.yml` |
| **TC-INF-02** | Security | Tutup direct `INSERT` tabel ledger & penjualan (`024`) | Direct `POST /rest/v1/transaksi` ditolak | Patch `024` siap, belum deploy | **PENDING DEPLOY** | Critical | `024:824-839` |
| **TC-INF-03** | Reliability | `ErrorBoundary` & `QueryErrorState` | Error tertangani | Dicek statis; simulasi offline live belum jalan | **NOT TESTED** | Medium | `ErrorBoundary.tsx` |
| **TC-INF-04** | Build & Lint | `oxlint`, `tsc --noEmit`, `vite build` + lazy chunks | 0 lint error, build exit 0, entry < 500 kB | Lint: 0 errors; Build: exit 0 (`306.08 kB` entry) | **VERIFIED** | Low | Log `task-340` |
| **TC-RBAC-01** | Phase 9 RBAC | Uji akses live role `staff` pada semua tabel/view/RPC di staging | `staff` ditolak pada operasi admin & direct DML | Tidak ada DB staging & akun test `staff` | **BLOCKED** | Critical | `12_PHASE9_VALIDATION_REPORT.md` |
| **TC-RBAC-02** | Phase 9 RBAC | Uji akses live role `admin` pada semua fitur & RPC di staging | `admin` sukses sesuai haknya | Tidak ada DB staging & akun test `admin` | **BLOCKED** | Critical | `12_PHASE9_VALIDATION_REPORT.md` |
| **TC-ATOM-01** | Phase 9 Atomicity | Simulasi kegagalan DB pada Barang Masuk + Belanja, BOM, Keluar, Masak, POS | Tidak ada data parsial / stok tidak konsisten | Tidak ada DB staging/Postgres lokal | **BLOCKED** | Critical | `12_PHASE9_VALIDATION_REPORT.md` |
| **TC-AUDIT-01** | Phase 9 Audit Log | Uji live immutability `audit_logs` & pencatatan via trigger/RPC | `UPDATE`/`DELETE` `audit_logs` gagal; semua mutasi tercatat | Patch `024` (`VAL-01..02`) siap; uji live DB diblokir | **BLOCKED** | Critical | `024:17-60` |
| **TC-E2E-01** | Phase 9 E2E | Playwright E2E `staff` & `admin` workflow (`tests/e2e/inventory.spec.ts`) | Seluruh workflow E2E lulus dengan data dummy bersih | Blueprint spec dibuat; Playwright & staging belum tersedia | **BLOCKED** | High | `tests/e2e/inventory.spec.ts` |
| **TC-PERF-01** | Phase 9 Perf | Synthetic 200 item × 31 hari Variance (`npm run test:perf`) | `< 1500 ms` | **147.8 ms**, heap delta `14.71 MB` | **VERIFIED** | Medium | `tests/perf.test.mjs` (`task-340`) |
| **TC-PERF-02** | Phase 9 Perf | Synthetic 10.000 baris `buildPriceTrends` (`npm run test:perf`) | `< 1500 ms` | **119.0 ms** | **VERIFIED** | Medium | `tests/perf.test.mjs` (`task-340`) |
| **TC-PERF-03** | Phase 9 Perf | Synthetic 500 baris PO × 200 master (`npm run test:perf`) | `< 1500 ms` | **168.8 ms** | **VERIFIED** | Medium | `tests/perf.test.mjs` (`task-340`) |
| **TC-PERF-04** | Phase 9 Perf | Synthetic 300 item `buildKitchenTemplateSections` (`npm run test:perf`) | `< 200 ms` | **3.4 ms** | **VERIFIED** | Low | `tests/perf.test.mjs` (`task-340`) |
