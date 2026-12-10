-- ============================================================
-- 029: MODE PANTAU KEWAJARAN (allow_negative_sales) UNTUK CLOSING POS
--      1. Tambah kolom `allow_negative_sales` (default false) di public.bahan_baku
--      2. Aktifkan otomatis untuk bumbu, rempah, sayur garnish, minyak, & saus Kitchen
--         (seluruh item Bar, seluruh item Porsian, & bahan utama Kitchen tetap ketat = false)
--      3. Perbarui RPC `catat_penjualan()` agar bahan dengan allow_negative_sales = true
--         tetap dicatat OUT-nya di transaksi_detail (untuk audit kewajaran IN vs OUT),
--         tetapi tidak memblokir Closing POS jika saldo < kebutuhan.
--
--      Catatan: Idempoten (aman dijalankan ulang). Jalankan setelah 001-028.
-- ============================================================

-- 1. Tambah kolom allow_negative_sales di bahan_baku
alter table public.bahan_baku
  add column if not exists allow_negative_sales boolean not null default false;

-- 2. Set default true KHUSUS bumbu, rempah, sayur garnish, minyak, & saus Kitchen
--    (Bahan utama/protein/roti/telur/pasta/utuh Kitchen & semua Bar tetap false)
update public.bahan_baku
set allow_negative_sales = true,
    updated_at = now()
where division = 'kitchen'
  and jenis = 'BAHAN_BAKU'
  and lower(trim(nama)) in (
    -- Sayur & garnish
    'bawang bombay', 'bawang goreng', 'bawang merah', 'bawang putih',
    'daun bawang', 'daun jeruk', 'daun salam',
    'kacang kedelai', 'kacang panjang', 'kacang tanah', 'kecombrang',
    'kentang', 'kol', 'labu siam', 'limo',
    'paprika hijau', 'paprika kuning', 'paprika merah', 'parsley',
    'sawi hijau', 'seledri', 'sereh', 'timun', 'toge',
    'tomat ijo', 'tomat merah', 'wortel',
    -- Cabai & rempah
    'asam jawa', 'asam kandis', 'bay leave', 'biji pala', 'biji wijen',
    'cabai hijau tw', 'cabai merah keriting', 'cabai merah tw',
    'cabai rawit hijau', 'cabai rawit merah', 'cabe giling',
    'cengkeh', 'ebi', 'jahe', 'kapolaga', 'kayu manis',
    'kemiri', 'ketumbar', 'kunyit', 'kunyit bubuk',
    'lada hitam', 'lada putih bubuk', 'lengkuas', 'pekak', 'terasi',
    -- Bumbu, penyedap, minyak, saus, kecap, pelengkap
    'beef knorr', 'blue band', 'chicken knorr', 'cuka', 'fermipan',
    'garam', 'gula pasir', 'kecap asin', 'kecap inggris', 'kecap manis',
    'micin', 'minyak goreng', 'minyak samin', 'royco', 'salad oil',
    'sauce tiram', 'saus tomat', 'sesame oil', 'tomato paste',
    'emping', 'kerupuk warna'
  );

-- 3. Upgrade RPC catat_penjualan() agar allow_negative_sales = true tidak memblokir Closing POS
create or replace function public.catat_penjualan(
  p_tanggal        date,
  p_metode         text,   -- 'POS_IMPORT' | 'MANUAL'
  p_pos_filename   text default null,
  p_pos_import_ref text default null,
  p_catatan        text default null,
  p_items          jsonb default '[]'::jsonb -- [{"menu_id":"uuid","qty":n}, ...]
) returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid       uuid := auth.uid();
  v_penj_id   uuid;
  v_trx_id    uuid;
  v_sumber    transaction_source;
  v_saldo     numeric;
  v_nama      text;
  v_allow_neg boolean := false;
  v_has_cons  boolean := false;
  r           record;
begin
  if v_uid is null then
    raise exception 'Harus login terlebih dahulu';
  end if;
  if p_metode not in ('POS_IMPORT', 'MANUAL') then
    raise exception 'Metode penjualan tidak valid';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Minimal satu menu terjual harus diisi';
  end if;

  if p_pos_import_ref is not null and exists (
    select 1 from public.transaksi where pos_import_ref = p_pos_import_ref
  ) then
    raise exception 'File POS ini sudah pernah di-import sebelumnya (%). Hapus transaksi lama di Riwayat jika ingin import ulang.', p_pos_import_ref;
  end if;

  -- Lock seluruh bahan baku AKTIF yang akan terpotong oleh resep menu terjual
  perform 1
  from public.bahan_baku
  where is_active = true
    and id in (
      select distinct rec.bahan_baku_id
      from jsonb_array_elements(p_items) e
      join public.recipe rec on rec.menu_id = (e->>'menu_id')::uuid
      where (e->>'qty')::numeric > 0
    )
  order by id
  for update;

  -- Validasi kecukupan stok untuk bahan aktif yang TIDAK berstatus allow_negative_sales
  for r in
    select
      rec.bahan_baku_id as id,
      sum(rec.qty * (e->>'qty')::numeric) as total_qty
    from jsonb_array_elements(p_items) e
    join public.recipe rec on rec.menu_id = (e->>'menu_id')::uuid
    join public.bahan_baku bb on bb.id = rec.bahan_baku_id and bb.is_active = true
    where (e->>'qty')::numeric > 0
    group by rec.bahan_baku_id
  loop
    v_has_cons := true;
    select nama, coalesce(allow_negative_sales, false)
    into v_nama, v_allow_neg
    from public.bahan_baku
    where id = r.id;

    v_saldo := coalesce(public.get_saldo_bahan(r.id), 0);
    if not v_allow_neg and v_saldo < r.total_qty then
      raise exception 'Stok % kurang: butuh %, tersedia %', v_nama, r.total_qty, v_saldo;
    end if;
  end loop;

  if not v_has_cons then
    raise exception 'Tidak ada konsumsi bahan baku aktif yang dapat dihitung. Pastikan menu memiliki resep dengan bahan aktif.';
  end if;

  v_sumber := case when p_metode = 'POS_IMPORT' then 'POS_IMPORT'::transaction_source else 'MANUAL_SALE'::transaction_source end;

  insert into public.penjualan
    (tgl_penjualan, metode, pos_filename, catatan, is_posted, posted_at, created_by)
  values
    (p_tanggal, p_metode, p_pos_filename, p_catatan, true, now(), v_uid)
  returning id into v_penj_id;

  insert into public.penjualan_detail (penjualan_id, menu_id, qty_terjual)
  select
    v_penj_id,
    (e->>'menu_id')::uuid,
    sum((e->>'qty')::numeric)
  from jsonb_array_elements(p_items) e
  where (e->>'qty')::numeric > 0
  group by (e->>'menu_id')::uuid;

  insert into public.transaksi
    (tgl_transaksi, jenis, sumber, alasan_out, catatan, is_posted, posted_at, pos_import_ref, penjualan_id, created_by)
  values
    (
      p_tanggal,
      'OUT',
      v_sumber,
      'OPERATIONAL',
      coalesce(p_catatan, 'Penjualan ' || p_metode || ': ' || p_tanggal::text),
      true,
      now(),
      p_pos_import_ref,
      v_penj_id,
      v_uid
    )
  returning id into v_trx_id;

  update public.penjualan
  set transaksi_id = v_trx_id
  where id = v_penj_id;

  -- Catat semua potongan bahan baku aktif (termasuk bumbu allow_negative_sales agar OUT tetap terpantau)
  for r in
    select
      rec.bahan_baku_id as id,
      sum(rec.qty * (e->>'qty')::numeric) as total_qty
    from jsonb_array_elements(p_items) e
    join public.recipe rec on rec.menu_id = (e->>'menu_id')::uuid
    join public.bahan_baku bb on bb.id = rec.bahan_baku_id and bb.is_active = true
    where (e->>'qty')::numeric > 0
    group by rec.bahan_baku_id
  loop
    v_saldo := coalesce(public.get_saldo_bahan(r.id), 0);
    insert into public.transaksi_detail
      (transaksi_id, bahan_baku_id, qty, saldo_sebelum, saldo_sesudah)
    values
      (v_trx_id, r.id, r.total_qty, v_saldo, v_saldo - r.total_qty);
  end loop;

  return v_trx_id;
end;
$$;

revoke all on function public.catat_penjualan(date, text, text, text, text, jsonb) from public, anon;
grant execute on function public.catat_penjualan(date, text, text, text, text, jsonb) to authenticated;

notify pgrst, 'reload schema';
