-- ============================================================
-- 028: TAMBAHKAN PENANDA "(BAR)" PADA ITEM BAR YANG KEMBAR DENGAN KITCHEN
--      Sebelumnya 3 item sudah punya penanda: JAHE (BAR), SEREH (BAR), TIMUN (BAR).
--      Migrasi ini menambahkan "(BAR)" pada 7 item Bar lain yang kembar/mirip
--      dengan item Kitchen agar tidak tertukar di layar dropdown, laporan, & input:
--        1. DIAMOND FRESHMILK @946GR  -> DIAMOND FRESHMILK @946GR (BAR)
--        2. SANTAN KARA CAIR @200ML   -> SANTAN KARA CAIR @200ML (BAR)
--        3. GULA PASIR PUTIH @1KG     -> GULA PASIR PUTIH @1KG (BAR)
--        4. CENGKEH @100GR            -> CENGKEH @100GR (BAR)
--        5. KAPULAGA @100GR           -> KAPULAGA @100GR (BAR)
--        6. KAYU MANIS @100GR         -> KAYU MANIS @100GR (BAR)
--        7. TAPE                      -> TAPE (BAR)
--
--      Catatan keamanan:
--      - Hanya mengubah kolom `nama` (UUID `id` tetap), sehingga seluruh
--        Resep Bar yang sudah divalidasi Head Bar tetap 100% utuh.
--      - `canonicalizeBahanName()` di Cek Variance & Import PO otomatis
--        mengabaikan "(BAR)", sehingga pencocokan Excel lama tetap jalan 100%.
--      - Idempoten (aman dijalankan ulang). Jalankan setelah 001-027.
-- ============================================================

update public.bahan_baku b
set nama = b.nama || ' (BAR)',
    updated_at = now()
where b.division = 'bar'
  and b.nama in (
    'DIAMOND FRESHMILK @946GR',
    'SANTAN KARA CAIR @200ML',
    'GULA PASIR PUTIH @1KG',
    'CENGKEH @100GR',
    'KAPULAGA @100GR',
    'KAYU MANIS @100GR',
    'TAPE'
  )
  and not exists (
    select 1 from public.bahan_baku existing
    where lower(trim(existing.nama)) = lower(trim(b.nama || ' (BAR)'))
  );

notify pgrst, 'reload schema';
