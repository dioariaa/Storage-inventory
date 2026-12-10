-- ============================================================
-- 030: PERBAIKAN RESEP & BOM KITCHEN (POIN 2 & POIN 3 — HASIL KONFIRMASI)
--      1. Hapus label unit "@50GR" / "@250GR" pada bumbu yang dipakai per gram
--         (ACAR, BUMBU HITAM, CHILLI PASTE) dan ubah output BOM BUMBU HITAM
--         dari 33 (unit) menjadi 1650 GR (33 x 50 GR) — resep tetap pakai gram sedikit
--      2. Perbaiki 3 cairan yang janggal:
--         - Kwetiauw Sapi: KECAP NASI GORENG 1180ML (2 -> 20 ML)
--         - Tongseng Sapi: KECAP MANIS (2 -> 20 ML)
--         - Cheese Omelette: CREAM COOKING (1 -> 30 ML)
--      3. Komposisi menu (Poin 3):
--         - Soto Mie: tambah KUAH SOTO MIE (1 Porsi)
--         - Sate Ayam (Tanpa Nasi): hapus NASI PUTIH
--         - Tambah bahan baku baru CHEESE CHEDDAR (GR, Kitchen) & pasang 20 GR ke Cheese Omelette
--         - The Big Breakfast: tambah TELUR AYAM (2 Butir)
--         - Nonaktifkan menu musiman PIZZA 4 PORSI (is_active = false)
--
--      Catatan: Idempoten (aman dijalankan ulang), tidak menghapus bahan_baku/menu.
--      Jalankan di Supabase SQL Editor setelah 001-029.
-- ============================================================

-- 1. Rapikan nama bumbu berbasis gram (hapus "@50GR"/"@250GR") & perbaiki yield BOM BUMBU HITAM -> 1650 GR
update public.bahan_baku
set nama = 'ACAR', satuan = 'GR', updated_at = now()
where division = 'kitchen'
  and lower(trim(nama)) = 'acar @50gr'
  and not exists (select 1 from public.bahan_baku x where lower(trim(x.nama)) = 'acar');

update public.bahan_baku
set nama = 'BUMBU HITAM', satuan = 'GR', updated_at = now()
where division = 'kitchen'
  and lower(trim(nama)) = 'bumbu hitam @50gr'
  and not exists (select 1 from public.bahan_baku x where lower(trim(x.nama)) = 'bumbu hitam');

update public.bahan_baku
set nama = 'CHILLI PASTE', satuan = 'GR', updated_at = now()
where division = 'kitchen'
  and lower(trim(nama)) = 'chilli paste @250gr'
  and not exists (select 1 from public.bahan_baku x where lower(trim(x.nama)) = 'chilli paste');

-- Ubah output BOM BUMBU HITAM dari 33 (bekas 33 PCS) menjadi 1650 GR (33 x 50 GR)
update public.bom_batch bb
set qty_hasil = 1650,
    satuan_hasil = 'GR'
from public.bahan_baku bh
where bb.bahan_hasil_id = bh.id
  and lower(trim(bh.nama)) in ('bumbu hitam', 'bumbu hitam @50gr')
  and bb.qty_hasil = 33;

-- Pastikan satuan_hasil BOM untuk ACAR, BUMBU HITAM, CHILLI PASTE, SERUNDENG, BUMBU BAKARAN adalah GR
update public.bom_batch bb
set satuan_hasil = 'GR'
from public.bahan_baku bh
where bb.bahan_hasil_id = bh.id
  and lower(trim(bh.nama)) in ('acar', 'acar @50gr', 'bumbu hitam', 'bumbu hitam @50gr', 'chilli paste', 'chilli paste @250gr', 'serundeng', 'bumbu bakaran')
  and coalesce(bb.satuan_hasil, '') <> 'GR';

-- 2. Perbaiki 3 takaran cairan yang terlalu kecil
--    2a. Kwetiauw Sapi: KECAP NASI GORENG 1180ML (2 -> 20 ML)
update public.recipe r
set qty = 20, updated_at = now()
from public.menu m,
     public.bahan_baku b
where r.menu_id = m.id
  and r.bahan_baku_id = b.id
  and lower(trim(m.nama)) = 'kwetiauw sapi'
  and lower(trim(b.nama)) = 'kecap nasi goreng 1180ml'
  and r.qty = 2;

--    2b. Tongseng Sapi: KECAP MANIS (2 -> 20 ML)
update public.recipe r
set qty = 20, updated_at = now()
from public.menu m,
     public.bahan_baku b
where r.menu_id = m.id
  and r.bahan_baku_id = b.id
  and lower(trim(m.nama)) = 'tongseng sapi'
  and lower(trim(b.nama)) = 'kecap manis'
  and r.qty = 2;

--    2c. Cheese Omelette: CREAM COOKING (1 -> 30 ML)
update public.recipe r
set qty = 30, updated_at = now()
from public.menu m,
     public.bahan_baku b
where r.menu_id = m.id
  and r.bahan_baku_id = b.id
  and lower(trim(m.nama)) = 'cheese omelette'
  and lower(trim(b.nama)) = 'cream cooking'
  and r.qty = 1;

-- 3. Perbaiki komposisi menu (Poin 3)
--    3a. Soto Mie: tambahkan KUAH SOTO MIE (1 Porsi)
insert into public.recipe (menu_id, bahan_baku_id, qty)
select m.id, b.id, 1
from public.menu m,
     public.bahan_baku b
where lower(trim(m.nama)) = 'soto mie'
  and lower(trim(b.nama)) = 'kuah soto mie'
on conflict (menu_id, bahan_baku_id) do nothing;

--    3b. Sate Ayam (kategori Tanpa Nasi): hapus NASI PUTIH dari resep
delete from public.recipe r
using public.menu m,
      public.bahan_baku b
where r.menu_id = m.id
  and r.bahan_baku_id = b.id
  and lower(trim(m.nama)) = 'sate ayam'
  and lower(trim(b.nama)) = 'nasi putih';

--    3c. Tambah bahan baku baru CHEESE CHEDDAR (GR, Kitchen, BAHAN_BAKU)
insert into public.bahan_baku (nama, satuan, stok_awal, minimum_stok, is_active, division, jenis)
select 'CHEESE CHEDDAR', 'GR', 0, 0, true, 'kitchen', 'BAHAN_BAKU'
where not exists (
  select 1 from public.bahan_baku
  where lower(trim(nama)) = 'cheese cheddar'
);

--    3d. Cheese Omelette: tambahkan CHEESE CHEDDAR (20 GR)
insert into public.recipe (menu_id, bahan_baku_id, qty)
select m.id, b.id, 20
from public.menu m,
     public.bahan_baku b
where lower(trim(m.nama)) = 'cheese omelette'
  and lower(trim(b.nama)) = 'cheese cheddar'
on conflict (menu_id, bahan_baku_id) do update
set qty = excluded.qty,
    updated_at = now();

--    3e. The Big Breakfast: tambahkan TELUR AYAM (2 Butir)
insert into public.recipe (menu_id, bahan_baku_id, qty)
select m.id, b.id, 2
from public.menu m,
     public.bahan_baku b
where lower(trim(m.nama)) = 'the big breakfast'
  and lower(trim(b.nama)) = 'telur ayam'
on conflict (menu_id, bahan_baku_id) do update
set qty = excluded.qty,
    updated_at = now();

--    3f. Nonaktifkan menu musiman PIZZA 4 PORSI (kategori AGUSTUSAN)
update public.menu
set is_active = false, updated_at = now()
where lower(trim(nama)) = 'pizza 4 porsi'
  and is_active = true;

notify pgrst, 'reload schema';
