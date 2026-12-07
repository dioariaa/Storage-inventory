-- ============================================================
-- 027: PERBAIKAN ANOMALI KRITIS RESEP KITCHEN (BAGIAN 1A - 1C)
--      1A. Samakan satuan bahan Master (Porsi -> ML/GR) untuk 8 bahan
--          yang seluruh resepnya sudah memotong dalam ML/GR, dan
--          perbaiki Tongseng Sapi SAMBAL BAWANG (20 -> 1 Porsi)
--      1B. Ubah satuan Pack -> PCS pada Roti Tawar, Roti Slider, dan
--          Sosis Bratwurst agar potongan resep (1-3 pcs) tidak memotong
--          1-3 pack penuh
--      1C. Perbaiki kontradiksi antar menu (Iga Bakar, Nasi Ayam
--          Kecombrang, Spaghetti Aglio Olio, Nasi Ayam Asam Manis),
--          samakan satuan SPAGHETTI @130GR & AYAM DADU @20GR ke GR,
--          dan ganti SMOKED BEEF UTUH -> SMOKE BEEF @20GR (20 GR)
--          pada Smoke Beef Sandwich & The Big Breakfast
--
--      Catatan: Idempoten (aman dijalankan ulang), tidak menghapus
--      bahan_baku apa pun. Jalankan setelah 001-026.
-- ============================================================

-- ============================================================
-- BAGIAN 1A: Satuan Master Porsi -> ML / GR & Tongseng Sapi
-- ============================================================

update public.bahan_baku
set satuan = 'ML', updated_at = now()
where division = 'kitchen'
  and lower(trim(nama)) = 'kuah soto @200ml';

update public.bahan_baku
set satuan = 'GR', updated_at = now()
where division = 'kitchen'
  and lower(trim(nama)) in (
    'mozarella pizza',
    'kwetiaw @130gr',
    'macaroni elbow @130gr',
    'kulit corn tortila',
    'nasgor buntut @30gr',
    'iga suir kwetiau @30gr',
    'sosis 40gr'
  );

-- Tongseng Sapi: SAMBAL BAWANG (satuan Porsi, 13 menu lain pakai 1) -> 20 jadi 1
update public.recipe r
set qty = 1, updated_at = now()
from public.menu m,
     public.bahan_baku b
where r.menu_id = m.id
  and r.bahan_baku_id = b.id
  and lower(trim(m.nama)) = 'tongseng sapi'
  and lower(trim(b.nama)) = 'sambal bawang'
  and r.qty = 20;

-- ============================================================
-- BAGIAN 1B: Satuan Master Pack -> PCS (Roti & Sosis)
-- ============================================================

update public.bahan_baku
set satuan = 'PCS', updated_at = now()
where division = 'kitchen'
  and lower(trim(nama)) in (
    'roti tawar @1pack (8pcs)',
    'roti slider @1pack (3pcs)',
    'sosis bratwurse (hanzel) 5pcs/pack'
  );

-- ============================================================
-- BAGIAN 1C: Kontradiksi Antar Menu & Mentah vs Porsian
-- ============================================================

-- Samakan satuan SPAGHETTI @130GR & AYAM DADU @20GR ke GR
update public.bahan_baku
set satuan = 'GR', updated_at = now()
where division = 'kitchen'
  and lower(trim(nama)) in (
    'spaghetti @130gr',
    'ayam dadu @20gr'
  );

-- Iga Bakar: IGA SAPI @150GR (1 -> 150 GR)
update public.recipe r
set qty = 150, updated_at = now()
from public.menu m,
     public.bahan_baku b
where r.menu_id = m.id
  and r.bahan_baku_id = b.id
  and lower(trim(m.nama)) = 'iga bakar'
  and lower(trim(b.nama)) = 'iga sapi @150gr'
  and r.qty = 1;

-- Nasi Ayam Kecombrang: AYAM SUIR @20GR (2 -> 40 GR; 2 porsi x 20 GR)
update public.recipe r
set qty = 40, updated_at = now()
from public.menu m,
     public.bahan_baku b
where r.menu_id = m.id
  and r.bahan_baku_id = b.id
  and lower(trim(m.nama)) = 'nasi ayam kecombrang'
  and lower(trim(b.nama)) = 'ayam suir @20gr'
  and r.qty = 2;

-- Spaghetti Aglio Olio: SMOKE BEEF @20GR (1 -> 20 GR)
update public.recipe r
set qty = 20, updated_at = now()
from public.menu m,
     public.bahan_baku b
where r.menu_id = m.id
  and r.bahan_baku_id = b.id
  and lower(trim(m.nama)) = 'spaghetti aglio olio'
  and lower(trim(b.nama)) = 'smoke beef @20gr'
  and r.qty = 1;

-- Spaghetti Aglio Olio: SPAGHETTI @130GR (1 -> 130 GR)
update public.recipe r
set qty = 130, updated_at = now()
from public.menu m,
     public.bahan_baku b
where r.menu_id = m.id
  and r.bahan_baku_id = b.id
  and lower(trim(m.nama)) = 'spaghetti aglio olio'
  and lower(trim(b.nama)) = 'spaghetti @130gr'
  and r.qty = 1;

-- Nasi Ayam Asam Manis: AYAM DADU @20GR (2 -> 40 GR; 2 porsi x 20 GR)
update public.recipe r
set qty = 40, updated_at = now()
from public.menu m,
     public.bahan_baku b
where r.menu_id = m.id
  and r.bahan_baku_id = b.id
  and lower(trim(m.nama)) = 'nasi ayam asam manis'
  and lower(trim(b.nama)) = 'ayam dadu @20gr'
  and r.qty = 2;

-- Smoke Beef Sandwich & The Big Breakfast: ganti SMOKED BEEF UTUH -> SMOKE BEEF @20GR (20 GR)
do $$
declare
  v_utuh_id   uuid;
  v_porsi_id  uuid;
  v_menu_id   uuid;
  v_menu_name text;
begin
  select id into v_utuh_id  from public.bahan_baku where lower(trim(nama)) = 'smoked beef utuh' limit 1;
  select id into v_porsi_id from public.bahan_baku where lower(trim(nama)) = 'smoke beef @20gr' limit 1;

  if v_utuh_id is not null and v_porsi_id is not null then
    foreach v_menu_name in array array['smoke beef sandwich', 'the big breakfast'] loop
      select id into v_menu_id from public.menu where lower(trim(nama)) = v_menu_name limit 1;
      if v_menu_id is not null then
        if exists (
          select 1 from public.recipe
          where menu_id = v_menu_id and bahan_baku_id = v_utuh_id
        ) then
          if exists (
            select 1 from public.recipe
            where menu_id = v_menu_id and bahan_baku_id = v_porsi_id
          ) then
            delete from public.recipe
            where menu_id = v_menu_id and bahan_baku_id = v_utuh_id;
          else
            update public.recipe
            set bahan_baku_id = v_porsi_id,
                qty           = 20,
                updated_at    = now()
            where menu_id = v_menu_id and bahan_baku_id = v_utuh_id;
          end if;
        end if;
      end if;
    end loop;
  end if;
end $$;

notify pgrst, 'reload schema';
