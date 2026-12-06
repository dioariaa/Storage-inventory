# 05 — SECURITY AUDIT REPORT (OWASP TOP 10 & SUPABASE RLS)

**Proyek**: Inventori Berlaris (`inventory-web`)  
**Terakhir Diperbarui**: 2026-12-06 (Phase 9 Post-Audit Validation)

---

## 1. Status Temuan Keamanan (Pemisahan Tegas Phase 9)

| ID | Temuan | Severity | Status Phase 9 | Keterangan Bukti |
|---|---|---|---|---|
| **SEC-01** | Direct PostgREST `INSERT` bypass pada `transaksi`, `transaksi_detail`, `penjualan`, `penjualan_detail` | **CRITICAL** | **FIXED (PENDING DEPLOY)** | Diperbaiki di `024` (`with check (false)`) + fallback direct DML di frontend dihapus (`TC-OUT-06`). Belum dieksekusi di staging/live DB (`BLOCKED`). |
| **SEC-02 / VAL-03** | `staff` dapat ubah harga/qty `belanja_harian` & direct `INSERT` melewati RPC | **HIGH / CRITICAL** | **FIXED (PENDING DEPLOY)** | `024` menutup `INSERT` & `UPDATE` langsung non-admin pada `belanja_harian`, menambah RPC `update_status_bayar_belanja` + rekonsiliasi `catat_belanja_dan_stok`. |
| **SEC-03** | Bypass cek stok via client-controlled `allow_negative` di `catat_masak()` | **HIGH** | **FIXED (PENDING DEPLOY)** | `024` melarang `allow_negative` pada `BAHAN_PRODUKSI` dan bahan `is_utama = true` di server + restore `jsonb_typeof` check. |
| **SEC-04** | Client-side `authStore` mem-persist `profile.role` di `localStorage` | **HIGH** | **FIXED (VERIFIED STATIC)** | `src/stores/authStore.ts` menghapus `persist`, menyetel `loading: true` saat reload sesi, dan me-reset `profile: null` pada kegagalan fetch. Uji login live `NOT TESTED`. |
| **SEC-05** | Excel Formula Injection (CWE-1236) pada ekspor `.xlsx` | **MEDIUM** | **VERIFIED** | `sanitizeExcelCell()` diterapkan di seluruh 6 file ekspor dan lolos unit test `npm test` (13/13 PASS). |
| **SEC-06** | `get_database_health()` terbuka ke `staff` | **MEDIUM** | **FIXED (PENDING DEPLOY)** | `024` membatasi eksekusi hanya untuk `admin`. |
| **VAL-01** | Default privilege `004` tetap menyisakan `INSERT/UPDATE/DELETE` pada `audit_logs` untuk `authenticated` | **HIGH** | **FIXED (PENDING DEPLOY)** | `024` me-`revoke all` dari `public, anon, authenticated`, hanya `grant select` ke `authenticated`, plus trigger `trg_audit_logs_immutable`. |
| **SEC-07** | `supabase-keepalive.yml` mem-ping tabel terkunci `anon` (HTTP 401) | **LOW** | **FIXED** | Diubah ke `/auth/v1/health`. |
| **ANON-01** | Pencabutan akses `anon` (`016`) pada tabel/view/RPC | **CRITICAL** | **VERIFIED** | Teruji langsung terhadap 7 endpoint Supabase live -> seluruhnya **HTTP 401 (`42501`)**. |

---

## 2. Matriks Hak Akses (Role-Based Access Control Matrix)

*Catatan Status Uji Live*: Kolom `Anonymous` **VERIFIED** pada 7 endpoint live; kolom `Staff` dan `Admin` adalah desain kebijakan SQL (`001`–`024`) yang pengujian eksekusi live-nya berstatus **`BLOCKED`** (menunggu Supabase Staging & akun test).

| Resource (Tabel / View / RPC) | Anonymous (`anon`) | Staff (`authenticated`) | Admin (`authenticated`) | Status Verifikasi |
|---|---|---|---|---|
| `profiles` | Ditolak (HTTP 401) | `SELECT` milik sendiri; `UPDATE` nama saja (tidak bisa ubah `role`) | `SELECT`/`UPDATE` semua; perubahan `role` tercatat di `audit_logs` (`024`) | `anon`: **VERIFIED**; `staff`/`admin`: **BLOCKED** |
| `bahan_baku`, `menu`, `recipe`, `bom_batch`, `bom_batch_detail` | Ditolak (HTTP 401) | `SELECT` saja (`INSERT`/`UPDATE`/`DELETE` ditolak RLS) | Full CRUD (via UI/RPC atomik `024`); perubahan tercatat di `audit_logs` | `anon`: **VERIFIED**; `staff`/`admin`: **BLOCKED** |
| `transaksi`, `transaksi_detail`, `penjualan`, `penjualan_detail` | Ditolak (`016`) | `SELECT` saja; direct `INSERT` ditutup (`024`); mutasi hanya lewat RPC | `SELECT` & `DELETE` (via `hapus_transaksi` yang mencatat `audit_logs`); direct `INSERT` ditutup (`024`) | `anon`: **VERIFIED**; `staff`/`admin`: **BLOCKED** |
| `belanja_harian` | Ditolak (HTTP 401) | `SELECT` saja; tulis hanya via `catat_belanja_dan_stok` & `update_status_bayar_belanja` (`024`) | `SELECT`/`UPDATE`/`DELETE` (tercatat di `audit_logs` `024`) | `anon`: **VERIFIED**; `staff`/`admin`: **BLOCKED** |
| `app_maintenance` | Ditolak (`016`) | `SELECT` saja | `SELECT`/`UPDATE` | **BLOCKED** (Staging) |
| `audit_logs` (`024`) | Ditolak (`024`) | Ditolak (`SELECT`/`INSERT`/`UPDATE`/`DELETE` = 0 akses) | `SELECT` saja (**Immutable**: `UPDATE`/`DELETE` ditolak grant & trigger) | **PENDING DEPLOY / BLOCKED** |
| `v_saldo_bahan_baku`, `v_mutasi_dashboard`, `v_mutasi_menu` | Ditolak (HTTP 401) | `SELECT` (`security_invoker = true`) | `SELECT` (`security_invoker = true`) | `anon`: **VERIFIED**; `staff`/`admin`: **BLOCKED** |
| `catat_transaksi_manual`, `catat_penjualan`, `catat_masak`, `catat_belanja_dan_stok`, `update_status_bayar_belanja` | Ditolak | Eksekusi diizinkan (memakai `auth.uid()`, lock `FOR UPDATE`) | Eksekusi diizinkan | **PENDING DEPLOY / BLOCKED** |
| `hapus_transaksi`, `simpan_bom_batch`, `simpan_recipe_menu`, `buat_menu_dengan_resep`, `get_database_health`, `record_backup_event`, `preview_tutup_buku`, `eksekusi_tutup_buku`, `restore_database_snapshot` | Ditolak | Ditolak (`get_my_role() <> 'admin'`) | Eksekusi diizinkan | `anon` (`get_database_health`): **VERIFIED**; `staff`/`admin`: **BLOCKED** |
