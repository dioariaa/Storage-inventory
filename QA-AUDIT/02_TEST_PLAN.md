# 02 — REQUIREMENT ANALYSIS & TEST PLAN

**Proyek**: Inventori Berlaris (`inventory-web`)  
**Fase**: PHASE 2 — Requirement Analysis & Test Planning  
**Tanggal**: 2026-12-06  
**Referensi**: [01_PROJECT_DISCOVERY.md](file:///c:/Users/USER/OneDrive/Dokumen/INVENTORY-WEB/QA-AUDIT/01_PROJECT_DISCOVERY.md)

---

## 1. Analisis Requirement Bisnis & Teknis

Berdasarkan kode sumber, skema SQL (`001`–`023`), dan aturan domain (`AGENTS.md`, `AI_GUIDE.md`), sistem harus memenuhi requirement berikut:

| ID Req | Area | Requirement |
|---|---|---|
| **REQ-01** | Autentikasi & Akun | User login/daftar via Supabase Auth. Pendaftaran baru wajib selalu menjadi `staff` (tidak boleh privilege escalation ke `admin`). Logout membersihkan session & cache query. |
| **REQ-02** | Otorisasi & RBAC | Halaman & operasi administratif (Master Data, Hapus Transaksi/Belanja, Rekap Mutasi, Cek Variance, Backup/Tutup Buku/Restore) hanya dapat diakses dan dieksekusi oleh `admin` baik di UI maupun di database (RLS & RPC). |
| **REQ-03** | Master Bahan Baku | Membedakan `jenis` (`BAHAN_BAKU` vs `BAHAN_PRODUKSI`) dan `division` (`bar` vs `kitchen`). Bahan baku tidak dihapus permanen untuk menjaga integritas historis; dinonaktifkan via `is_active = false`. |
| **REQ-04** | Master Menu & Recipe | Menu aktif (`is_active = true`) dengan komposisi resep (`qty > 0`). Bahan nonaktif diabaikan saat closing penjualan (migrasi `021`). |
| **REQ-05** | BOM & Input Masak | Template BOM (`bom_batch` + `bom_batch_detail`) mendukung `is_utama` auto-scaling. `catat_masak()` bersifat atomik: memotong bahan terpakai (`OUT`, `PRODUKSI`) dan menambah hasil `BAHAN_PRODUKSI` (`IN`, `PRODUKSI`) dengan `produksi_id` yang sama; mendukung `allow_negative` hanya untuk pendukung/bumbu (migrasi `023`). |
| **REQ-06** | Barang Masuk & Belanja | Input manual/import Excel PO. `BAR` & `KITCHEN` masuk stok (`MANUAL_IN`) + tercatat di `belanja_harian`; `STAFF_MEAL` & `OPERASIONAL` hanya tercatat di `belanja_harian` (non-stok). Pelacakan harga & deteksi kenaikan >= 10%. |
| **REQ-07** | Barang Keluar & Closing POS | Import POS (dengan `pos_import_ref` anti double-import), POS Grid manual, dan Keluar Manual (Waste/Expired/dll.). Semua mutasi OUT memvalidasi kecukupan stok secara atomik dengan row lock (`FOR UPDATE`). |
| **REQ-08** | Saldo & Konsistensi Mutasi | `saldo_akhir = stok_awal + SUM(IN posted) - SUM(OUT posted)`. Penghapusan nota (`hapus_transaksi`) oleh admin harus menghapus pasangan penjualan/produksi terkait agar saldo kembali konsisten. |
| **REQ-09** | Laporan & Export Excel | `RekapMutasiPage` (termasuk format cetak Kitchen) & `VariancePage` (perbandingan manual vs sistem, warna `#C6EFCE` / `#DDEBF7` / `#FFC7CE` via `xlsx-js-style`). |
| **REQ-10** | Backup, Tutup Buku & Restore | Ekspor JSON/Excel lengkap. `eksekusi_tutup_buku` hanya boleh untuk `cutoff <= current_date - 7`, menolak jika `stok_awal` baru menjadi negatif, dan menjaga `saldo_akhir` 100% identik. `restore_database_snapshot` bersifat atomik (rollback otomatis jika error). |

---

## 2. Scope Pengujian

### In-Scope
1. **Static & White-Box Analysis**: Seluruh kode TypeScript/React (`src/`), RPC PL/pgSQL & RLS policies (`supabase/migrations/001..023`), konfigurasi Vite/Vercel/GitHub Actions.
2. **Unit & Integration Logic Testing**: Eksekusi nyata test terhadap fungsi kalkulasi, parsing Excel, konversi satuan, auto-scaling BOM, price tracking, backup JSON validation, dan variance engine.
3. **API & Database Security Audit**: Pemeriksaan RLS policies, `SECURITY DEFINER` functions, `search_path`, privileges `anon`/`authenticated`, validasi input RPC, potensi IDOR, privilege escalation, race condition, dan audit trail.
4. **Fraud & Abuse Simulation (Non-Destructive / Isolated)**: Analisis & pengujian kontrol terhadap manipulasi qty/harga, bypass approval/role, duplicate submission, replay import POS, penghapusan/manipulasi data sensitif.
5. **Performance, Reliability & Build Verification**: Evaluasi N+1 queries, batas `1000` rows PostgREST (`fetchAllRows`), ukuran bundle, memory/large dataset handling, error boundary, dan failure/rollback behavior.
6. **UI/UX & Compatibility Inspection**: Responsivitas mobile/desktop, validasi form, loading/empty/error states, accessibility dasar.

### Out-of-Scope & Batasan Lingkungan
- **Dilarang pengujian destruktif atau stress/load test terhadap Supabase production** (sebagaimana aturan audit bagian 3.E, 3.G, dan 7).
- Pengujian live mutasi ke database Supabase remote dibatasi (hanya inspeksi konfigurasi/read-only non-destruktif atau simulasi lokal/unit/mocked integration) kecuali tersedia environment staging terisolasi. Pengujian yang membutuhkan eksekusi langsung ke database live berisiko akan ditandai `BLOCKED` atau diuji melalui test harness lokal / analisis SQL statis dengan bukti eksplisit.

---

## 3. Strategi & Metodologi Pengujian

| Metode | Fokus | Alat / Pendekatan |
|---|---|---|
| **White-Box & Static Code Audit** | Celah logika, race condition, inkonsistensi transaksi, missing validation, type-safety | `tsc --noEmit`, `oxlint`, inspeksi baris demi baris TS & PL/pgSQL |
| **Unit & Integration Testing (Isolated)** | Akurasi matematis & edge cases (`varianceCheck`, `bomScaling`, `importBarangMasuk`, `priceTracker`, `databaseBackup`) | Script/test runner lokal (Node/TS test runner atau Vitest pada Phase 3/6 bila disetujui atau Node built-in `node:test` / `tsx` tanpa menambah bloat production) |
| **Black-Box / UI Flow Testing** | Alur pengguna (Login, Dashboard, Transaksi, Master Data, Laporan) & responsive layout | Browser / Dev server (`http://127.0.0.1:5173`) & inspeksi komponen React |
| **Security & Fraud Adversarial Audit** | OWASP Top 10, Supabase RLS, RPC `SECURITY DEFINER`, `localStorage` tampering, XSS/CSV/Formula Injection, CSRF/CORS | Analisis kebijakan SQL `001..023`, uji payload berbahaya pada parser & form |
| **Performance & Reliability Analysis** | Query fan-out, pagination (`fetchAllRows`), client-side O(N²) loops, bundle chunk size, failure atomicity | Analisis kompleksitas algoritma, Vite bundle output, inspeksi rollback transaksi |

---

## 4. Risk Matrix (Prioritas Pengujian)

| Risiko | Kemungkinan | Dampak | Prioritas |
|---|---|---|---|
| **Privilege Escalation / Broken Access Control** (client-side `berlaris-auth` localStorage, RLS permisif pada tabel operasional/BOM, manipulasi parameter RPC) | Tinggi | Kritis | **P0** |
| **Data Corruption / Non-Atomic Multi-Step Writes** (Barang Masuk menyimpan `transaksi` lalu gagal di `belanja_harian`, BOM edit `delete` lalu gagal `insert`, fallback non-RPC) | Tinggi | Kritis | **P0** |
| **Kesalahan Perhitungan Stok, Konversi Satuan, & Variance** (pembulatan, unit mismatch, `allow_negative`, `saldo_sebelum`/`saldo_sesudah` log vs aktual) | Sedang | Tinggi | **P0** |
| **Double Submission / Replay Attack / Race Condition** (klik ganda submit, replay POS import dengan nama file/qty sedikit diubah, fallback client tanpa lock) | Sedang | Tinggi | **P1** |
| **Audit Trail & Tampering** (tidak ada immutable audit log; perubahan `stok_awal` di `BahanBakuPage` tidak tercatat sebagai mutasi) | Tinggi | Tinggi | **P1** |
| **Excel Formula Injection / Malformed Upload DoS** (file Excel/JSON berbahaya di Upload PO, POS Import, Variance, Restore JSON) | Sedang | Sedang | **P1** |
| **Performance Bottleneck pada Dataset Besar** (`fetchAllRows` penuh seluruh `transaksi_detail` di Rekap Mutasi & Variance, `O(N*M)` di frontend, bundle > 2 MB) | Tinggi | Sedang | **P2** |
| **UI/UX & Compatibility Issues** (mobile overflow, missing empty/loading states, inkonsistensi form reset) | Sedang | Rendah | **P2** |

---

## 5. Kriteria Entry & Exit

- **Entry Criteria**:
  - Phase 1 Discovery selesai (`01_PROJECT_DISCOVERY.md` tersedia).
  - Baseline `npm run build` dan `npm run lint` berhasil dijalankan.
- **Exit Criteria (Menuju Final QA Verdict)**:
  - Seluruh test case di `03_TEST_CASES.md` memiliki status jelas (`PASS`, `FAIL`, `BLOCKED`, atau `NOT TESTED` dengan alasan).
  - Seluruh deliverables (`04` s.d. `11`) terdokumentasi dengan bukti nyata.
  - Bug `CRITICAL` dan `HIGH` yang berada dalam scope diperbaiki, diuji ulang (regression), dan terverifikasi lewat `npm run build`.
