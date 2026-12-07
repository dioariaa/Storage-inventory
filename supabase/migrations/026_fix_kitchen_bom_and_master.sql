-- ============================================================
-- 026: PERBAIKAN MASTER BAHAN BAKU & BOM KITCHEN
--      Berdasarkan audit live Bahan Baku (185 Kitchen) & 25 BOM
--      serta pencocokan satuan terhadap tabel public.recipe:
--      1. Buat 3 item mentah UTUH (BUNTUT, IGA, PAHA DUNGDUNG) &
--         perbaiki 3 BOM self-referencing (memasak dirinya sendiri)
--      2. Perbaiki satuan Master & yield BOM agar 100% cocok dengan
--         potongan resep (GR vs Porsi) & perbaiki input 1 GR -> 1000 GR
--      3. Hapus baris AIR (nonaktif / tampil '?') dari 7 BOM
--      4. Tandai BEBEK UTUH sebagai Bahan Utama (is_utama = true)
--      5. Seragamkan penulisan satuan Kitchen (GR, ML, PCS) & nama TOGE
--      6. Pindahkan TELUR AYAM, PISANG TANDUK, KETUPAT ke BAHAN_BAKU
--
--      Catatan: Tidak ada penghapusan bahan_baku; aman dijalankan ulang.
--      Jalankan di Supabase SQL Editor setelah 001-025.
-- ============================================================

-- 1. Buat 3 bahan mentah UTUH yang sebelumnya belum ada (penyebab BOM self-referencing)
insert into public.bahan_baku (nama, satuan, stok_awal, minimum_stok, is_active, division, jenis)
select v.nama, 'GR', 0, 0, true, 'kitchen', 'BAHAN_BAKU'
from (values
  ('BUNTUT SAPI UTUH'),
  ('IGA SAPI UTUH'),
  ('PAHA DUNGDUNG UTUH')
) as v(nama)
where not exists (
  select 1 from public.bahan_baku b
  where lower(trim(b.nama)) = lower(trim(v.nama))
);

-- Ganti bahan input self-referencing di 3 BOM dengan item UTUH-nya & pastikan is_utama = true
do $$
declare
  v_map text[][] := array[
    array['BUNTUT SAPI @150GR', 'BUNTUT SAPI UTUH'],
    array['IGA SAPI @150GR',    'IGA SAPI UTUH'],
    array['PAHA DUNGDUNG',      'PAHA DUNGDUNG UTUH']
  ];
  v_pair     text[];
  v_hasil_id uuid;
  v_utuh_id  uuid;
  v_batch_id uuid;
begin
  foreach v_pair slice 1 in array v_map loop
    select id into v_hasil_id from public.bahan_baku where lower(trim(nama)) = lower(v_pair[1]) limit 1;
    select id into v_utuh_id  from public.bahan_baku where lower(trim(nama)) = lower(v_pair[2]) limit 1;

    if v_hasil_id is not null and v_utuh_id is not null then
      select id into v_batch_id from public.bom_batch where bahan_hasil_id = v_hasil_id limit 1;
      if v_batch_id is not null then
        -- Jika baris self-ref masih ada dan baris UTUH belum ada, ganti in-place
        if exists (
          select 1 from public.bom_batch_detail
          where batch_id = v_batch_id and bahan_asal_id = v_hasil_id
        ) then
          if exists (
            select 1 from public.bom_batch_detail
            where batch_id = v_batch_id and bahan_asal_id = v_utuh_id
          ) then
            delete from public.bom_batch_detail
            where batch_id = v_batch_id and bahan_asal_id = v_hasil_id;
          else
            update public.bom_batch_detail
            set bahan_asal_id = v_utuh_id,
                satuan_asal   = 'GR',
                is_utama      = true
            where batch_id = v_batch_id and bahan_asal_id = v_hasil_id;
          end if;
        end if;
      end if;
    end if;
  end loop;
end $$;

-- 2. Hapus baris AIR (is_active = false) dari bom_batch_detail agar tidak tampil '?' di 7 BOM
delete from public.bom_batch_detail d
using public.bahan_baku b
where d.bahan_asal_id = b.id
  and lower(trim(b.nama)) = 'air'
  and b.is_active = false;

-- 3. Tandai BEBEK UTUH sebagai Bahan Utama (is_utama = true) pada BOM BEBEK UNGKEP
update public.bom_batch_detail d
set is_utama = true
from public.bom_batch bb,
     public.bahan_baku bh,
     public.bahan_baku ba
where d.batch_id = bb.id
  and bh.id = bb.bahan_hasil_id
  and ba.id = d.bahan_asal_id
  and lower(trim(bh.nama)) = 'bebek ungkep'
  and lower(trim(ba.nama)) = 'bebek utuh';

-- 4. Perbaiki satuan bahan_baku Kitchen agar sinkron dengan pemotongan resep (GR / ML / PCS)
--    (Seluruh menu untuk 6 item di bawah ini memotong resep dalam satuan GR: 150, 40, 20)
update public.bahan_baku
set satuan = 'GR', updated_at = now()
where division = 'kitchen'
  and lower(trim(nama)) in (
    'buntut sapi @150gr',
    'iga sapi @150gr',
    'paha dungdung',
    'daging sapi soto betawi @40gr',
    'ayam suir @20gr',
    'smoke beef @20gr'
  );

-- Susu & Santan Kitchen dipakai dalam ML di seluruh BOM
update public.bahan_baku
set satuan = 'ML', updated_at = now()
where division = 'kitchen'
  and lower(trim(nama)) in ('freshmilk diamond / uht', 'santan kara');

-- Seragamkan kapitalisasi satuan Kitchen (Gram/gram -> GR, Pcs -> PCS) & nama Toge -> TOGE
update public.bahan_baku
set satuan = 'GR', updated_at = now()
where division = 'kitchen' and lower(trim(satuan)) = 'gram';

update public.bahan_baku
set satuan = 'PCS', updated_at = now()
where division = 'kitchen' and lower(trim(satuan)) = 'pcs';

update public.bahan_baku
set nama = 'TOGE', updated_at = now()
where division = 'kitchen' and nama = 'Toge';

-- Pindahkan item mentah yang sebelumnya terklasifikasi Porsian (BAHAN_PRODUKSI) ke BAHAN_BAKU
update public.bahan_baku
set jenis = 'BAHAN_BAKU', updated_at = now()
where division = 'kitchen'
  and lower(trim(nama)) in ('telur ayam', 'pisang tanduk', 'ketupat')
  and not exists (select 1 from public.bom_batch bb where bb.bahan_hasil_id = bahan_baku.id);

-- 5. Perbaiki takaran input salah ketik pada BOM:
--    - DAGING KAMBING UTUH & SMOKED BEEF UTUH: 1 GR -> 1000 GR
--    - CHICKEN KNORR pada SAUCE CREAM 150ML: 1000 GR -> 100 GR
update public.bom_batch_detail d
set qty_asal = 1000, satuan_asal = 'GR', is_utama = true
from public.bom_batch bb,
     public.bahan_baku bh,
     public.bahan_baku ba
where d.batch_id = bb.id
  and bh.id = bb.bahan_hasil_id
  and ba.id = d.bahan_asal_id
  and (
    (lower(trim(bh.nama)) = 'daging kambing @50gr' and lower(trim(ba.nama)) = 'daging kambing utuh')
    or
    (lower(trim(bh.nama)) = 'smoke beef @20gr' and lower(trim(ba.nama)) = 'smoked beef utuh')
  )
  and d.qty_asal = 1;

update public.bom_batch_detail d
set qty_asal = 100, satuan_asal = 'GR'
from public.bom_batch bb,
     public.bahan_baku bh,
     public.bahan_baku ba
where d.batch_id = bb.id
  and bh.id = bb.bahan_hasil_id
  and ba.id = d.bahan_asal_id
  and lower(trim(bh.nama)) = 'sauce cream 150ml'
  and lower(trim(ba.nama)) = 'chicken knorr'
  and d.qty_asal = 1000;

-- Seragamkan satuan_asal pada bom_batch_detail mengikuti satuan bahan_baku
update public.bom_batch_detail d
set satuan_asal = b.satuan
from public.bahan_baku b
where d.bahan_asal_id = b.id
  and upper(trim(coalesce(d.satuan_asal, ''))) <> upper(trim(b.satuan));

-- 6. Perbaiki yield & satuan_hasil BOM agar 100% cocok dengan satuan Master & potongan resep:
--    - AYAM SUIR @20GR: 82.5 porsi x 20 GR = 1650 GR (resep potong 20 GR)
--    - SMOKE BEEF @20GR: 50 porsi x 20 GR = 1000 GR (resep potong 20/40 GR)
--    - SAUCE BOLOGNAISE @80GR: 17 porsi x 80 GR = 1360 GR (resep potong 80 GR)
--    - SAMBAL IJO @20GR: 38 porsi x 20 GR = 760 GR (resep potong 20 GR)
--    - DAGING SAPI SOTO BETAWI @40GR: 1.5 KG daging + 500 GR sandung lamur = 2000 GR (resep potong 40 GR)
--    - KECAP NASI GORENG 1180ML: total cairan 30+100+50+1000 = 1180 ML (resep potong ML)
update public.bom_batch bb
set qty_hasil = 1650, satuan_hasil = 'GR'
from public.bahan_baku bh
where bb.bahan_hasil_id = bh.id and lower(trim(bh.nama)) = 'ayam suir @20gr';

update public.bom_batch bb
set qty_hasil = 1000, satuan_hasil = 'GR'
from public.bahan_baku bh
where bb.bahan_hasil_id = bh.id and lower(trim(bh.nama)) = 'smoke beef @20gr';

update public.bom_batch bb
set qty_hasil = 1360, satuan_hasil = 'GR'
from public.bahan_baku bh
where bb.bahan_hasil_id = bh.id and lower(trim(bh.nama)) = 'sauce bolognaise @80gr';

update public.bom_batch bb
set qty_hasil = 760, satuan_hasil = 'GR'
from public.bahan_baku bh
where bb.bahan_hasil_id = bh.id and lower(trim(bh.nama)) = 'sambal ijo @20gr';

update public.bom_batch bb
set qty_hasil = 2000, satuan_hasil = 'GR'
from public.bahan_baku bh
where bb.bahan_hasil_id = bh.id and lower(trim(bh.nama)) = 'daging sapi soto betawi @40gr'
  and bb.qty_hasil is null;

update public.bom_batch bb
set qty_hasil = 1180, satuan_hasil = 'ML'
from public.bahan_baku bh
where bb.bahan_hasil_id = bh.id and lower(trim(bh.nama)) = 'kecap nasi goreng 1180ml'
  and bb.qty_hasil is null;

-- Samakan satuan_hasil BOM dengan bahan_baku.satuan (mis. RATATOUILLE/SAMBAL BAWANG/SAUCE CREAM -> Porsi, DOUGH PIZZA -> PCS)
update public.bom_batch bb
set satuan_hasil = bh.satuan
from public.bahan_baku bh
where bb.bahan_hasil_id = bh.id
  and coalesce(bb.satuan_hasil, '') <> bh.satuan;

notify pgrst, 'reload schema';
