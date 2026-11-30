-- ============================================================
-- 023: KITCHEN BUMBU RECEH TRACKING & PORSIAN SEPARATION
--      1. Nonaktifkan AIR dari stok (tidak pernah dibeli per ML)
--      2. Pastikan 6 item UTUH Kitchen bertipe BAHAN_BAKU (mentah)
--      3. Upgrade RPC catat_masak() agar bumbu/pendukung bisa
--         allow_negative = true (dapur tidak macet, minus langsung
--         terlihat untuk audit admin) sementara bahan utama tetap ketat
--      4. Tambah template BOM pecah porsi untuk item UTUH -> PORSIAN
-- Jalankan di Supabase SQL Editor setelah 001-022.
-- (Catatan: kolom jenis pada v_saldo_bahan_baku sudah tersedia sejak migrasi 016.)
-- ============================================================

-- 1. Nonaktifkan AIR dari pelacakan stok (air keran/galon tidak perlu stok)
update public.bahan_baku
set is_active = false, updated_at = now()
where lower(trim(nama)) = 'air';

-- 2. Pastikan item UTUH / bahan mentah sebelum diporsi berstatus BAHAN_BAKU
update public.bahan_baku
set jenis = 'BAHAN_BAKU', updated_at = now()
where lower(trim(nama)) in (
  'daging kambing utuh',
  'smoked beef utuh',
  'kulit corn tortila utuh',
  'udang kupas',
  'kulit springroll',
  'kecombrang'
);

-- 3. Upgrade RPC catat_masak() — dukung allow_negative per item (khusus bumbu/pendukung)
--    Format p_bahan_in: [{"id":"uuid","qty":n,"allow_negative":true|false}, ...]
--    Backward-compatible: jika allow_negative tidak dikirim, default false (cek ketat).
create or replace function public.catat_masak(
  p_tanggal    date,
  p_bahan_in   jsonb,  -- [{"id":"uuid","qty":n,"allow_negative":bool}, ...]
  p_bahan_out  jsonb,  -- [{"id":"uuid","qty":n}, ...]
  p_catatan    text default null,
  p_created_by uuid default null
) returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id      uuid := gen_random_uuid();
  v_out_id  uuid;
  v_in_id   uuid;
  v_saldo   numeric;
  v_nama    text;
  v_uid     uuid := auth.uid();
  r         record;
begin
  if v_uid is null then
    raise exception 'Harus login terlebih dahulu';
  end if;
  if p_bahan_in is null or jsonb_array_length(p_bahan_in) = 0 then
    raise exception 'Minimal satu bahan terpakai';
  end if;
  if p_bahan_out is null or jsonb_array_length(p_bahan_out) = 0 then
    raise exception 'Minimal satu hasil masak';
  end if;

  -- Lock baris bahan baku yang terlibat agar aman dari race condition
  perform 1
  from public.bahan_baku
  where id in (
    select (e->>'id')::uuid from jsonb_array_elements(p_bahan_in) e
    union
    select (e->>'id')::uuid from jsonb_array_elements(p_bahan_out) e
  )
  order by id
  for update;

  -- Validasi bahan terpakai (agregasi per bahan jika ada duplikat baris)
  for r in
    select
      (e->>'id')::uuid as id,
      sum((e->>'qty')::numeric) as qty,
      bool_and(coalesce((e->>'allow_negative')::boolean, false)) as allow_neg
    from jsonb_array_elements(p_bahan_in) e
    group by (e->>'id')::uuid
  loop
    if r.qty is null or r.qty <= 0 then
      raise exception 'Qty bahan terpakai harus lebih dari 0';
    end if;
    select nama into v_nama from public.bahan_baku where id = r.id;
    if v_nama is null then
      raise exception 'Bahan terpakai tidak ditemukan';
    end if;
    if not r.allow_neg then
      v_saldo := coalesce(public.get_saldo_bahan(r.id), 0);
      if v_saldo < r.qty then
        raise exception 'Stok % kurang: butuh %, tersedia %', v_nama, r.qty, v_saldo;
      end if;
    end if;
  end loop;

  -- Validasi bahan hasil
  for r in
    select (e->>'id')::uuid as id, sum((e->>'qty')::numeric) as qty
    from jsonb_array_elements(p_bahan_out) e
    group by (e->>'id')::uuid
  loop
    if r.qty is null or r.qty <= 0 then
      raise exception 'Qty hasil harus lebih dari 0';
    end if;
    select nama into v_nama from public.bahan_baku
    where id = r.id and jenis = 'BAHAN_PRODUKSI';
    if v_nama is null then
      raise exception 'Hasil masak harus bertipe BAHAN_PRODUKSI (Porsian / Olahan)';
    end if;
  end loop;

  -- OUT: bahan terpakai
  insert into public.transaksi
    (tgl_transaksi, jenis, sumber, catatan, is_posted, posted_at, created_by, produksi_id)
  values
    (p_tanggal, 'OUT', 'PRODUKSI', p_catatan, true, now(), v_uid, v_id)
  returning id into v_out_id;

  for r in
    select (e->>'id')::uuid as id, sum((e->>'qty')::numeric) as qty
    from jsonb_array_elements(p_bahan_in) e
    group by (e->>'id')::uuid
  loop
    v_saldo := coalesce(public.get_saldo_bahan(r.id), 0);
    insert into public.transaksi_detail
      (transaksi_id, bahan_baku_id, qty, saldo_sebelum, saldo_sesudah)
    values
      (v_out_id, r.id, r.qty, v_saldo, v_saldo - r.qty);
  end loop;

  -- IN: hasil masak
  insert into public.transaksi
    (tgl_transaksi, jenis, sumber, catatan, is_posted, posted_at, created_by, produksi_id)
  values
    (p_tanggal, 'IN', 'PRODUKSI', p_catatan, true, now(), v_uid, v_id)
  returning id into v_in_id;

  for r in
    select (e->>'id')::uuid as id, sum((e->>'qty')::numeric) as qty
    from jsonb_array_elements(p_bahan_out) e
    group by (e->>'id')::uuid
  loop
    v_saldo := coalesce(public.get_saldo_bahan(r.id), 0);
    insert into public.transaksi_detail
      (transaksi_id, bahan_baku_id, qty, saldo_sebelum, saldo_sesudah)
    values
      (v_in_id, r.id, r.qty, v_saldo, v_saldo + r.qty);
  end loop;

  return v_id;
end;
$$;

revoke all on function public.catat_masak(date, jsonb, jsonb, text, uuid) from public, anon;
grant execute on function public.catat_masak(date, jsonb, jsonb, text, uuid) to authenticated;

-- 4. Template BOM Pecah Porsi untuk item UTUH -> PORSIAN (hanya dibuat jika kedua bahan ada & belum punya BOM)
--    Admin bisa ubah angka yield / qty kapan saja di halaman Atur BOM.
do $$
declare
  v_pairs text[][] := array[
    array['SMOKED BEEF UTUH', 'SMOKE BEEF @20GR', '1', '50', 'Pecah porsi Smoked Beef Utuh -> @20gr (sesuaikan yield di Atur BOM)'],
    array['DAGING KAMBING UTUH', 'DAGING KAMBING @50GR', '1', '20', 'Pecah porsi Daging Kambing Utuh -> @50gr (sesuaikan yield di Atur BOM)'],
    array['KULIT CORN TORTILA UTUH', 'KULIT CORN TORTILA', '1', '10', 'Pecah porsi Kulit Corn Tortila Utuh (sesuaikan yield di Atur BOM)'],
    array['KULIT SPRINGROLL', 'SPRINGROLL @5PCS/PORSI', '5', '1', 'Pecah porsi Kulit Springroll -> @5pcs/porsi (sesuaikan yield di Atur BOM)']
  ];
  v_pair      text[];
  v_asal_id   uuid;
  v_asal_sat  text;
  v_hasil_id  uuid;
  v_hasil_sat text;
  v_batch_id  uuid;
  v_has_utama boolean;
begin
  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'bom_batch_detail' and column_name = 'is_utama'
  ) into v_has_utama;

  foreach v_pair slice 1 in array v_pairs loop
    select id, satuan into v_asal_id, v_asal_sat
    from public.bahan_baku where lower(trim(nama)) = lower(v_pair[1]) limit 1;

    select id, satuan into v_hasil_id, v_hasil_sat
    from public.bahan_baku where lower(trim(nama)) = lower(v_pair[2]) and jenis = 'BAHAN_PRODUKSI' limit 1;

    if v_asal_id is not null and v_hasil_id is not null
       and not exists (select 1 from public.bom_batch where bahan_hasil_id = v_hasil_id) then
      insert into public.bom_batch (bahan_hasil_id, qty_hasil, satuan_hasil, catatan)
      values (v_hasil_id, v_pair[4]::numeric, coalesce(v_hasil_sat, 'PCS'), v_pair[5])
      returning id into v_batch_id;

      if v_has_utama then
        execute 'insert into public.bom_batch_detail (batch_id, bahan_asal_id, qty_asal, satuan_asal, is_utama) values ($1, $2, $3, $4, true)'
          using v_batch_id, v_asal_id, v_pair[3]::numeric, coalesce(v_asal_sat, 'PCS');
      else
        insert into public.bom_batch_detail (batch_id, bahan_asal_id, qty_asal, satuan_asal)
        values (v_batch_id, v_asal_id, v_pair[3]::numeric, coalesce(v_asal_sat, 'PCS'));
      end if;
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
