# 10 — REGRESSION TEST REPORT (PHASE 9 UPDATED)

**Proyek**: Inventori Berlaris (`inventory-web`)  
**Fase**: PHASE 9 — Post-Audit Validation & Regression Testing  
**Tanggal**: 2026-12-06  
**Branch**: `qa/audit-fixes-2026-12-06`

---

## 1. Automated Unit & Regression Test (`npm test`)

Perintah: `npm test` (`node --test tests/core.test.mjs`)  
Waktu Eksekusi (`task-340`): `2871.82 ms`  
Hasil: **13 total, 13 PASS, 0 FAIL, 0 SKIPPED**

| Test Case | Status | Catatan Verifikasi |
|---|---|---|
| `utils.parseLocaleNumber` | **PASS** | `"Rp 8.500"` -> `8500`, `"1.250.000"` -> `1250000`, `"1.250,5"` -> `1250.5`, `"0.500"` -> `0.5`, `"1,000"` -> `1000`, `NaN`/`null` -> `0`. |
| `utils.sanitizeExcelCell` | **PASS** | Prefix `=`, `+`, `-`, `@`, `\t`, `\r` diberi apostrof `'`; angka & string normal utuh. |
| `varianceCheck.toISO` | **PASS** | Format ISO, DD/MM/YYYY, Excel serial, penolakan tanggal invalid (`2026-02-31`, `31/02/2026`, `1999-01-01`). |
| `varianceCheck.parseOpnameRows` (`rekap_mutasi`) | **PASS** | Perhitungan `manualBal = 850`, `sistemBal = 900`, `variance = -50`, `firstDiv = 2026-12-02`. |
| `varianceCheck.parseOpnameRows` (`opname_bar` Arabica merge) | **PASS** | Penggabungan `ARABICA GAYO` + `ARABICA BALI` -> `BEANS ARABICA (ALL ORIGIN)`. |
| `varianceCheck.findBahanMatch` | **PASS** | `"AIR MINERAL"` -> `"MINERAL WATER"`, `"AIR KELAPA"` tidak salah cocok ke `"AIR"`, `"AIR"` -> `"AIR"`. |
| `importBarangMasuk` (`parsePoExcelRows` & `convertPoQty`) | **PASS** | Harga `"Rp 8.500"` -> `8500`, `"1.250.000"` -> `1250000`, konversi unit PCS/KG/DUS akurat. |
| `bomScaling` | **PASS** | `computeScaleFactor`, `roundQty`, `resolveUtamaIds` lulus seluruh kasus. |
| `priceTracker` | **PASS** | Deteksi lonjakan harga `20%` (`isSignificantRise`) dan ekstrem `>= 100%` (`isExtreme`). |
| `databaseBackup.parseAndValidateBackupJson` | **PASS** | Menolak JSON korup & backup kosong; memvalidasi snapshot valid. |
| `kitchenMutasiTemplate.buildKitchenTemplateSections` | **PASS** | Pemetaan slot template Kitchen & pemisahan ekstra porsi vs bumbu akurat. |
| `utils` formatters | **PASS** | `formatDate`, `formatNumber`, `formatRupiah`, `getErrorMessage` aman. |
| `TC-RPT-02` bounded vs full-history equivalence (`VariancePage` / `RekapMutasiPage`) | **PASS** | Hasil `opening`, `inSys`, `outSys`, dan `sistemBal` antara mode bounded (`get_saldo_bahan_before_date` + `[minDate, maxDate]`) dan full-history identik 100% sampai desimal presisi. |

---

## 2. Synthetic Performance Test (`npm run test:perf`)

Perintah: `npm run test:perf` (`node --test tests/perf.test.mjs`)  
Waktu Eksekusi (`task-340`): `3191.28 ms`  
Hasil: **4 total, 4 PASS, 0 FAIL, 0 SKIPPED**

| Test Case | Skala Dataset Sintetis | Waktu Eksekusi | Memory / Status |
|---|---|---|---|
| **PERF-01** (`varianceCheck`) | 200 bahan × 31 hari (12.400 mutasi + 200 opname) | `147.80 ms` (komputasi inti `140.8 ms`) | Heap delta `+14.71 MB` — **PASS** (`< 1500 ms`) |
| **PERF-02** (`priceTracker`) | 10.000 baris `belanja_harian` | `119.03 ms` (inti `106.9 ms`) | **PASS** (`< 1500 ms`) |
| **PERF-03** (`importBarangMasuk`) | 500 baris PO × 200 master bahan | `168.81 ms` (inti `167.4 ms`) | **PASS** (`< 1500 ms`) |
| **PERF-04** (`kitchenMutasiTemplate`) | 300 bahan dapur | `3.39 ms` (inti `2.5 ms`) | **PASS** (`< 200 ms`) |

---

## 3. Static Typecheck, Linter & Production Build (`task-340`)

| Pemeriksaan | Perintah | Hasil Aktual |
|---|---|---|
| **Linter** | `npm run lint` (`oxlint`) | **PASS** — **0 errors**, 3 pre-existing warnings (`button.tsx:48`, `BahanBakuPage.tsx:138`, `BarangKeluarPage.tsx:95`) pada 61 file dalam `745 ms`. |
| **TypeScript + Vite Production Build** | `npm run build` (`tsc --noEmit && vite build`) | **PASS (exit code 0)** — 3.280 modul ter-transform dalam `9.97 s`. Entry JS: **`306.08 kB`** (gzip **`96.15 kB`**); lazy chunk `xlsx.min`: `862.99 kB` (gzip `317.91 kB`). |

---

## 4. Pengujian yang Masih `BLOCKED` / Belum Dijalankan

Seluruh pengujian di bawah ini **TIDAK** dinyatakan lulus karena belum tersedia Supabase Staging, akun test `admin`/`staff`, `supabase` CLI / `psql` / `docker`, atau binary Playwright:

1. **SQL Migration Execution & Trigger Validation (`024_qa_security_and_atomic_fixes.sql`)** — **PENDING DEPLOY / BLOCKED**.
2. **Role-Based Access Control (RBAC) Live (`staff` vs `admin` pada semua tabel/view/RPC)** — **BLOCKED** (`TC-RBAC-01`, `TC-RBAC-02`). Hanya akses `anon` yang sudah **VERIFIED** mengembalikan HTTP 401.
3. **Database Atomicity Rollback Simulation** (`catat_belanja_dan_stok`, `simpan_bom_batch`, `catat_masak`, `jual_barang_batch`, `tutup_buku`, `restore`) — **BLOCKED** (`TC-ATOM-01`).
4. **Immutable `audit_logs` Live Test** (`UPDATE`/`DELETE` `audit_logs` ditolak, semua perubahan tercatat) — **BLOCKED** (`TC-AUDIT-01`).
5. **Playwright E2E Suite (`tests/e2e/inventory.spec.ts`)** — Blueprint spec sudah dibuat secara lokal, eksekusi live **BLOCKED** (`TC-E2E-01`).
