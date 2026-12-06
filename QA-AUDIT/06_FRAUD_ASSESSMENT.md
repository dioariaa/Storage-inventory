# 06 — FRAUD & ABUSE ASSESSMENT REPORT

**Proyek**: Inventori Berlaris (`inventory-web`)  
**Terakhir Diperbarui**: 2026-12-06 (Phase 9 Post-Audit Validation)

---

## 1. Skenario Adversarial & Status Mitigasi

| Skenario Abuse / Fraud | Vektor Serangan | Status Phase 9 | Penjelasan |
|---|---|---|---|
| **1. Manipulasi Nominal / Harga Belanja** | `staff` mengubah `harga_satuan`/`total_harga`/`status_bayar` lewat `PATCH /rest/v1/belanja_harian` atau `INSERT` langsung | **FIXED (PENDING DEPLOY)** | `024` menutup direct `INSERT`/`UPDATE` untuk `staff` pada `belanja_harian` dan menyediakan RPC `update_status_bayar_belanja` + rekonsiliasi `catat_belanja_dan_stok`. |
| **2. Pembuatan Transaksi Fiktif / Spoofing `created_by`** | `staff` melakukan `POST /rest/v1/transaksi` langsung melewati RPC | **FIXED (PENDING DEPLOY)** | `024` menutup direct `INSERT` (`with check (false)`) + fallback client DML dihapus (`TC-OUT-06`). |
| **3. Bypass Cek Stok via `allow_negative`** | `staff` mengirim `allow_negative: true` pada bahan utama/produksi di `catat_masak` | **FIXED (PENDING DEPLOY)** | `024` memblokir `allow_negative` untuk `BAHAN_PRODUKSI` dan bahan `is_utama = true` di server. |
| **4. Manipulasi `stok_awal` / Master / Hapus Transaksi Tanpa Jejak** | Admin mengubah `stok_awal`, `role`, harga belanja, BOM, resep, atau menghapus nota | **FIXED (PENDING DEPLOY)** | `024` menambahkan `public.audit_logs` (*immutable* via revoke default privileges + trigger anti-`UPDATE/DELETE`) yang mencatat `user_id`, `action`, `before_data`, `after_data`, `source`, `created_at`. |
| **5. Bypass Anti Double-Import POS (Rename File)** | User me-rename file POS sebelum meng-import ulang | **OPEN (RESIDUAL RISK — MEDIUM)** | `pos_import_ref` di `BarangKeluarPenjualan.tsx` menyertakan `posFilename`. Disarankan ke depan menambahkan hash konten/ringkasan item kanonik. |
| **6. Duplicate Submission / Race Condition** | Klik ganda atau 2 request bersamaan saat stok menipis | **FIXED (PENDING DEPLOY)** | Fallback non-atomic client DML dihapus (`TC-OUT-06`), semua mutasi stok wajib via RPC `FOR UPDATE`. Verifikasi concurrency DB live masih `BLOCKED` (menunggu staging). |
| **7. Eskalasi Role via `localStorage` / SignUp Metadata** | Tamper `berlaris-auth` atau kirim `role: admin` saat SignUp | **FIXED (CODE/SQL)** | `authStore` menghapus `persist` di `localStorage` dan trigger `016` memaksa `staff`. Uji live account `NOT TESTED` / `BLOCKED`. |

---

## 2. Validasi Immutable Audit Log (Section 4 Phase 9)

- **Status**: **FIXED (PENDING DEPLOY)** — Verifikasi eksekusi live **`BLOCKED`** (membutuhkan staging DB).
- **Cakupan di `024_qa_security_and_atomic_fixes.sql`**:
  - `UPDATE_STOK_AWAL` (trigger `trg_bahan_baku_audit_stok_awal` dengan sumber `BAHAN_BAKU_UPDATE` atau `EKSEKUSI_TUTUP_BUKU` / `RESTORE_SNAPSHOT_RPC`).
  - `DELETE_TRANSAKSI` (`hapus_transaksi`).
  - `EKSEKUSI_TUTUP_BUKU` & `RESTORE_DATABASE` (`024` upgrade atas `022`).
  - `UPDATE_BELANJA` / `DELETE_BELANJA` (trigger `trg_belanja_harian_audit`, di-skip saat arsip massal tutup buku agar log tidak membengkak).
  - `CREATE_BOM_BATCH` / `UPDATE_BOM_BATCH` / `DELETE_BOM_BATCH`, `UPDATE_RECIPE_MENU`, `CREATE_MENU_DENGAN_RESEP`, `UPDATE_MENU` / `DELETE_MENU`.
  - `UPDATE_USER_ROLE` (trigger `trg_profiles_audit_role`).
- **Immutability**: `revoke all` dari `public, anon, authenticated` + `grant select` hanya untuk `authenticated` + RLS `SELECT` hanya `admin` + trigger `trg_audit_logs_immutable` (`before update or delete` -> exception) + penghapusan FK `on delete set null`.
