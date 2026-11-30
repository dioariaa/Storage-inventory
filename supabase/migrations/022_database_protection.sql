-- ============================================================
-- 022: PROTEKSI DATABASE SUPABASE FREE TIER
--      - Monitor ukuran DB vs kuota 500 MB + rincian per tabel
--      - Catatan jadwal backup terakhir (app_maintenance, 1 baris)
--      - Tutup Buku / Arsip aman (ringkas mutasi lama ke stok_awal
--        supaya saldo_akhir 100% tidak berubah, lalu hapus data lama)
--      - Restore Atomik dari snapshot JSON (aman saat pindah project
--        Supabase baru karena FK created_by otomatis divalidasi)
-- Jalankan di Supabase SQL Editor setelah 001-021.
-- ============================================================

-- 1. Tabel metadata perawatan (maksimal 1 baris, ~8 KB selamanya)
create table if not exists public.app_maintenance (
  id                        integer primary key default 1 check (id = 1),
  last_backup_at            timestamptz,
  last_backup_by            text,
  last_archive_at           timestamptz,
  last_archive_cutoff       date,
  last_archive_deleted_rows integer not null default 0,
  updated_at                timestamptz not null default now()
);

insert into public.app_maintenance (id)
values (1)
on conflict (id) do nothing;

alter table public.app_maintenance enable row level security;

drop policy if exists "app_maintenance_select_auth" on public.app_maintenance;
drop policy if exists "app_maintenance_update_admin" on public.app_maintenance;

create policy "app_maintenance_select_auth" on public.app_maintenance
  for select to authenticated using (true);

create policy "app_maintenance_update_admin" on public.app_maintenance
  for update to authenticated
  using (public.get_my_role() = 'admin')
  with check (public.get_my_role() = 'admin');

grant select, update on public.app_maintenance to authenticated;

-- 2. RPC: Cek kesehatan & kapasitas database (vs batas 500 MB Free Tier)
create or replace function public.get_database_health()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_db_bytes       bigint;
  v_limit_bytes    bigint := 524288000; -- 500 MB (500 * 1024 * 1024)
  v_usage_pct      numeric(6,2);
  v_status         text;
  v_tables         jsonb;
  v_oldest_trx     date;
  v_newest_trx     date;
  v_trx_90d        bigint;
  v_trx_180d       bigint;
  v_trx_365d       bigint;
  v_total_rows     bigint;
  v_maint          public.app_maintenance%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Harus login terlebih dahulu';
  end if;

  v_db_bytes := pg_database_size(current_database());
  v_usage_pct := round((v_db_bytes::numeric / v_limit_bytes::numeric) * 100, 2);

  if v_usage_pct >= 80 then
    v_status := 'CRITICAL';
  elsif v_usage_pct >= 60 then
    v_status := 'WARNING';
  else
    v_status := 'SAFE';
  end if;

  select
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'table_name', t.table_name,
          'row_count', t.row_count,
          'total_bytes', t.total_bytes,
          'dead_tuples', t.dead_tuples
        )
        order by t.total_bytes desc
      ),
      '[]'::jsonb
    ),
    coalesce(sum(t.row_count), 0)
  into v_tables, v_total_rows
  from (
    select
      c.relname as table_name,
      coalesce(s.n_live_tup, 0)::bigint as row_count,
      pg_total_relation_size(c.oid)::bigint as total_bytes,
      coalesce(s.n_dead_tup, 0)::bigint as dead_tuples
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    left join pg_stat_user_tables s on s.relid = c.oid
    where n.nspname = 'public'
      and c.relkind = 'r'
  ) t;

  select
    min(tgl_transaksi),
    max(tgl_transaksi),
    count(*) filter (where tgl_transaksi < current_date - 90),
    count(*) filter (where tgl_transaksi < current_date - 180),
    count(*) filter (where tgl_transaksi < current_date - 365)
  into v_oldest_trx, v_newest_trx, v_trx_90d, v_trx_180d, v_trx_365d
  from public.transaksi;

  select * into v_maint from public.app_maintenance where id = 1;

  return jsonb_build_object(
    'db_bytes', v_db_bytes,
    'limit_bytes', v_limit_bytes,
    'usage_percent', v_usage_pct,
    'status', v_status,
    'total_rows', v_total_rows,
    'tables', v_tables,
    'oldest_trx_date', v_oldest_trx,
    'newest_trx_date', v_newest_trx,
    'trx_older_90d', coalesce(v_trx_90d, 0),
    'trx_older_180d', coalesce(v_trx_180d, 0),
    'trx_older_365d', coalesce(v_trx_365d, 0),
    'last_backup_at', v_maint.last_backup_at,
    'last_backup_by', v_maint.last_backup_by,
    'last_archive_at', v_maint.last_archive_at,
    'last_archive_cutoff', v_maint.last_archive_cutoff,
    'last_archive_deleted_rows', coalesce(v_maint.last_archive_deleted_rows, 0),
    'checked_at', now()
  );
end;
$$;

revoke all on function public.get_database_health() from public, anon;
grant execute on function public.get_database_health() to authenticated;

-- 3. RPC: Catat waktu backup terakhir (khusus Admin)
create or replace function public.record_backup_event()
returns timestamptz
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_name text;
  v_now  timestamptz := now();
begin
  if auth.uid() is null then
    raise exception 'Harus login terlebih dahulu';
  end if;
  if public.get_my_role() <> 'admin' then
    raise exception 'Hanya Admin yang diizinkan mencatat backup';
  end if;

  select full_name into v_name from public.profiles where id = auth.uid();

  insert into public.app_maintenance (id, last_backup_at, last_backup_by, updated_at)
  values (1, v_now, coalesce(v_name, 'Admin'), v_now)
  on conflict (id) do update
  set
    last_backup_at = excluded.last_backup_at,
    last_backup_by = excluded.last_backup_by,
    updated_at = excluded.updated_at;

  return v_now;
end;
$$;

revoke all on function public.record_backup_event() from public, anon;
grant execute on function public.record_backup_event() to authenticated;

-- 4. RPC: Simulasi Tutup Buku (Dry-Run sebelum hapus data lama)
create or replace function public.preview_tutup_buku(
  p_cutoff_date     date,
  p_include_belanja boolean default true
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_trx_count        bigint := 0;
  v_trx_detail_count bigint := 0;
  v_penj_count       bigint := 0;
  v_penj_detail_cnt  bigint := 0;
  v_belanja_count    bigint := 0;
  v_affected_bahan   bigint := 0;
  v_negative_items   jsonb := '[]'::jsonb;
begin
  if auth.uid() is null then
    raise exception 'Harus login terlebih dahulu';
  end if;
  if public.get_my_role() <> 'admin' then
    raise exception 'Hanya Admin yang diizinkan menjalankan simulasi tutup buku';
  end if;
  if p_cutoff_date is null then
    raise exception 'Tanggal batas tutup buku wajib diisi';
  end if;

  select count(*) into v_trx_count
  from public.transaksi
  where tgl_transaksi <= p_cutoff_date;

  select count(*) into v_trx_detail_count
  from public.transaksi_detail td
  join public.transaksi t on t.id = td.transaksi_id
  where t.tgl_transaksi <= p_cutoff_date;

  select count(*) into v_penj_count
  from public.penjualan p
  where p.tgl_penjualan <= p_cutoff_date
     or p.transaksi_id in (select id from public.transaksi where tgl_transaksi <= p_cutoff_date);

  select count(*) into v_penj_detail_cnt
  from public.penjualan_detail pd
  where pd.penjualan_id in (
    select p.id from public.penjualan p
    where p.tgl_penjualan <= p_cutoff_date
       or p.transaksi_id in (select id from public.transaksi where tgl_transaksi <= p_cutoff_date)
  );

  if p_include_belanja and to_regclass('public.belanja_harian') is not null then
    execute 'select count(*) from public.belanja_harian where tgl_belanja <= $1'
      into v_belanja_count
      using p_cutoff_date;
  end if;

  with net_mutasi as (
    select
      td.bahan_baku_id,
      coalesce(sum(case when t.jenis = 'IN' then td.qty else -td.qty end), 0) as delta
    from public.transaksi_detail td
    join public.transaksi t on t.id = td.transaksi_id and t.is_posted = true
    where t.tgl_transaksi <= p_cutoff_date
    group by td.bahan_baku_id
  )
  select
    count(*),
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', b.id,
          'nama', b.nama,
          'satuan', b.satuan,
          'stok_awal_lama', b.stok_awal,
          'delta_arsip', nm.delta,
          'stok_awal_baru', b.stok_awal + nm.delta
        )
        order by b.nama
      ) filter (where (b.stok_awal + nm.delta) < 0),
      '[]'::jsonb
    )
  into v_affected_bahan, v_negative_items
  from net_mutasi nm
  join public.bahan_baku b on b.id = nm.bahan_baku_id;

  return jsonb_build_object(
    'cutoff_date', p_cutoff_date,
    'transaksi_count', v_trx_count,
    'transaksi_detail_count', v_trx_detail_count,
    'penjualan_count', v_penj_count,
    'penjualan_detail_count', v_penj_detail_cnt,
    'belanja_harian_count', v_belanja_count,
    'total_rows_to_delete', v_trx_count + v_trx_detail_count + v_penj_count + v_penj_detail_cnt + v_belanja_count,
    'affected_bahan_count', v_affected_bahan,
    'negative_stock_items', v_negative_items,
    'can_execute', (p_cutoff_date <= current_date - 7)
                   and (v_trx_count + v_penj_count + v_belanja_count > 0)
                   and (jsonb_array_length(v_negative_items) = 0)
  );
end;
$$;

revoke all on function public.preview_tutup_buku(date, boolean) from public, anon;
grant execute on function public.preview_tutup_buku(date, boolean) to authenticated;

-- 5. RPC ATOMIK: Eksekusi Tutup Buku & Bersihkan Data Lama
--    100% menjaga saldo_akhir bahan_baku tetap identik dengan melipat
--    net mutasi (<= p_cutoff_date) ke dalam bahan_baku.stok_awal sebelum hapus.
create or replace function public.eksekusi_tutup_buku(
  p_cutoff_date     date,
  p_include_belanja boolean default true
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_bad_nama         text;
  v_bad_val          numeric;
  v_trx_deleted      bigint := 0;
  v_trx_det_deleted  bigint := 0;
  v_penj_deleted     bigint := 0;
  v_penj_det_deleted bigint := 0;
  v_belanja_deleted  bigint := 0;
  v_bahan_updated    bigint := 0;
  v_total_deleted    bigint := 0;
begin
  if auth.uid() is null then
    raise exception 'Harus login terlebih dahulu';
  end if;
  if public.get_my_role() <> 'admin' then
    raise exception 'Hanya Admin yang diizinkan menjalankan tutup buku';
  end if;
  if p_cutoff_date is null then
    raise exception 'Tanggal batas tutup buku wajib diisi';
  end if;
  if p_cutoff_date > current_date - 7 then
    raise exception 'Demi keamanan, tanggal tutup buku minimal harus 7 hari sebelum hari ini (%)', (current_date - 7);
  end if;

  -- Lock seluruh bahan_baku yang terdampak untuk mencegah race condition
  perform 1
  from public.bahan_baku
  where id in (
    select distinct td.bahan_baku_id
    from public.transaksi_detail td
    join public.transaksi t on t.id = td.transaksi_id
    where t.tgl_transaksi <= p_cutoff_date
  )
  order by id
  for update;

  -- Pastikan tidak ada bahan baku yang stok_awal barunya menjadi negatif
  with net_mutasi as (
    select
      td.bahan_baku_id,
      coalesce(sum(case when t.jenis = 'IN' then td.qty else -td.qty end), 0) as delta
    from public.transaksi_detail td
    join public.transaksi t on t.id = td.transaksi_id and t.is_posted = true
    where t.tgl_transaksi <= p_cutoff_date
    group by td.bahan_baku_id
  )
  select b.nama, (b.stok_awal + nm.delta)
  into v_bad_nama, v_bad_val
  from net_mutasi nm
  join public.bahan_baku b on b.id = nm.bahan_baku_id
  where (b.stok_awal + nm.delta) < 0
  limit 1;

  if v_bad_nama is not null then
    raise exception 'Tutup buku dibatalkan: stok hasil penggabungan untuk % menjadi negatif (%). Periksa riwayat transaksi sebelum tanggal batas.', v_bad_nama, v_bad_val;
  end if;

  -- Hitung detail sebelum cascade delete untuk laporan akurat
  select count(*) into v_trx_det_deleted
  from public.transaksi_detail td
  join public.transaksi t on t.id = td.transaksi_id
  where t.tgl_transaksi <= p_cutoff_date;

  select count(*) into v_penj_det_deleted
  from public.penjualan_detail pd
  where pd.penjualan_id in (
    select p.id from public.penjualan p
    where p.tgl_penjualan <= p_cutoff_date
       or p.transaksi_id in (select id from public.transaksi where tgl_transaksi <= p_cutoff_date)
  );

  -- 1) Lipat net mutasi transaksi posted (<= p_cutoff_date) ke bahan_baku.stok_awal
  with net_mutasi as (
    select
      td.bahan_baku_id,
      coalesce(sum(case when t.jenis = 'IN' then td.qty else -td.qty end), 0) as delta
    from public.transaksi_detail td
    join public.transaksi t on t.id = td.transaksi_id and t.is_posted = true
    where t.tgl_transaksi <= p_cutoff_date
    group by td.bahan_baku_id
  )
  update public.bahan_baku b
  set
    stok_awal = round((b.stok_awal + nm.delta)::numeric, 3),
    updated_at = now()
  from net_mutasi nm
  where b.id = nm.bahan_baku_id
    and nm.delta <> 0;

  get diagnostics v_bahan_updated = row_count;

  -- 2) Hapus belanja_harian lama (jika dipilih dan tabel tersedia)
  if p_include_belanja and to_regclass('public.belanja_harian') is not null then
    execute 'delete from public.belanja_harian where tgl_belanja <= $1'
      using p_cutoff_date;
    get diagnostics v_belanja_deleted = row_count;
  end if;

  -- 3) Hapus penjualan lama (penjualan_detail ikut cascade)
  delete from public.penjualan p
  where p.tgl_penjualan <= p_cutoff_date
     or p.transaksi_id in (select id from public.transaksi where tgl_transaksi <= p_cutoff_date);
  get diagnostics v_penj_deleted = row_count;

  -- 4) Hapus transaksi lama (transaksi_detail ikut cascade)
  delete from public.transaksi
  where tgl_transaksi <= p_cutoff_date;
  get diagnostics v_trx_deleted = row_count;

  v_total_deleted := v_trx_deleted + v_trx_det_deleted + v_penj_deleted + v_penj_det_deleted + v_belanja_deleted;

  insert into public.app_maintenance (id, last_archive_at, last_archive_cutoff, last_archive_deleted_rows, updated_at)
  values (1, now(), p_cutoff_date, v_total_deleted::integer, now())
  on conflict (id) do update
  set
    last_archive_at = excluded.last_archive_at,
    last_archive_cutoff = excluded.last_archive_cutoff,
    last_archive_deleted_rows = excluded.last_archive_deleted_rows,
    updated_at = excluded.updated_at;

  return jsonb_build_object(
    'cutoff_date', p_cutoff_date,
    'bahan_updated', v_bahan_updated,
    'transaksi_deleted', v_trx_deleted,
    'transaksi_detail_deleted', v_trx_det_deleted,
    'penjualan_deleted', v_penj_deleted,
    'penjualan_detail_deleted', v_penj_det_deleted,
    'belanja_harian_deleted', v_belanja_deleted,
    'total_deleted', v_total_deleted
  );
end;
$$;

revoke all on function public.eksekusi_tutup_buku(date, boolean) from public, anon;
grant execute on function public.eksekusi_tutup_buku(date, boolean) to authenticated;

-- 6. RPC ATOMIK: Restore Snapshot JSON (Admin Only)
--    Mode 'merge'   : upsert aman berdasarkan ID tanpa menghapus data baru.
--    Mode 'replace' : kosongkan tabel operasional lalu pulihkan persis seperti snapshot.
--    Aman untuk migrasi ke project Supabase baru karena created_by otomatis dicek ke profiles.
create or replace function public.restore_database_snapshot(
  p_payload jsonb,
  p_mode    text default 'merge'
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tables          jsonb;
  v_has_belanja     boolean := (to_regclass('public.belanja_harian') is not null);
  v_has_is_utama    boolean := false;
  v_cnt_bahan       bigint := 0;
  v_cnt_menu        bigint := 0;
  v_cnt_recipe      bigint := 0;
  v_cnt_bom         bigint := 0;
  v_cnt_bomd        bigint := 0;
  v_cnt_trx         bigint := 0;
  v_cnt_penj        bigint := 0;
  v_cnt_trxd        bigint := 0;
  v_cnt_penjd       bigint := 0;
  v_cnt_belanja     bigint := 0;
begin
  if auth.uid() is null then
    raise exception 'Harus login terlebih dahulu';
  end if;
  if public.get_my_role() <> 'admin' then
    raise exception 'Hanya Admin yang diizinkan melakukan restore database';
  end if;
  if p_mode not in ('merge', 'replace') then
    raise exception 'Mode restore tidak valid: %. Gunakan merge atau replace.', p_mode;
  end if;
  if p_payload is null or jsonb_typeof(p_payload->'tables') <> 'object' then
    raise exception 'Format file backup tidak valid: objek tables tidak ditemukan';
  end if;

  v_tables := p_payload->'tables';

  select exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'bom_batch_detail'
      and column_name = 'is_utama'
  ) into v_has_is_utama;

  -- Jika mode replace, hapus dari tabel anak ke induk (reverse FK order)
  if p_mode = 'replace' then
    if v_has_belanja then
      execute 'delete from public.belanja_harian';
    end if;
    delete from public.penjualan_detail;
    delete from public.transaksi_detail;
    delete from public.penjualan;
    delete from public.transaksi;
    delete from public.bom_batch_detail;
    delete from public.bom_batch;
    delete from public.recipe;
    delete from public.menu;
    delete from public.bahan_baku;
  end if;

  -- 1. bahan_baku
  if jsonb_typeof(v_tables->'bahan_baku') = 'array' and jsonb_array_length(v_tables->'bahan_baku') > 0 then
    insert into public.bahan_baku (
      id, nama, satuan, stok_awal, minimum_stok, is_active, division, jenis, created_at, updated_at, created_by
    )
    select
      (e->>'id')::uuid,
      e->>'nama',
      coalesce(e->>'satuan', 'PCS'),
      coalesce((e->>'stok_awal')::numeric, 0),
      case when e->>'minimum_stok' is null or e->>'minimum_stok' = '' then null else (e->>'minimum_stok')::numeric end,
      coalesce((e->>'is_active')::boolean, true),
      coalesce(nullif(e->>'division', ''), 'bar'),
      coalesce(nullif(e->>'jenis', ''), 'BAHAN_BAKU'),
      coalesce((e->>'created_at')::timestamptz, now()),
      coalesce((e->>'updated_at')::timestamptz, now()),
      case when exists (select 1 from public.profiles p where p.id = nullif(e->>'created_by', '')::uuid)
           then nullif(e->>'created_by', '')::uuid else null end
    from jsonb_array_elements(v_tables->'bahan_baku') e
    on conflict (id) do update set
      nama         = excluded.nama,
      satuan       = excluded.satuan,
      stok_awal    = excluded.stok_awal,
      minimum_stok = excluded.minimum_stok,
      is_active    = excluded.is_active,
      division     = excluded.division,
      jenis        = excluded.jenis,
      updated_at   = excluded.updated_at;
    get diagnostics v_cnt_bahan = row_count;
  end if;

  -- 2. menu
  if jsonb_typeof(v_tables->'menu') = 'array' and jsonb_array_length(v_tables->'menu') > 0 then
    insert into public.menu (
      id, nama, kategori, is_active, division, created_at, updated_at, created_by
    )
    select
      (e->>'id')::uuid,
      e->>'nama',
      nullif(e->>'kategori', ''),
      coalesce((e->>'is_active')::boolean, true),
      coalesce(nullif(e->>'division', ''), 'bar'),
      coalesce((e->>'created_at')::timestamptz, now()),
      coalesce((e->>'updated_at')::timestamptz, now()),
      case when exists (select 1 from public.profiles p where p.id = nullif(e->>'created_by', '')::uuid)
           then nullif(e->>'created_by', '')::uuid else null end
    from jsonb_array_elements(v_tables->'menu') e
    on conflict (id) do update set
      nama       = excluded.nama,
      kategori   = excluded.kategori,
      is_active  = excluded.is_active,
      division   = excluded.division,
      updated_at = excluded.updated_at;
    get diagnostics v_cnt_menu = row_count;
  end if;

  -- 3. recipe
  if jsonb_typeof(v_tables->'recipe') = 'array' and jsonb_array_length(v_tables->'recipe') > 0 then
    insert into public.recipe (
      id, menu_id, bahan_baku_id, qty, created_at, updated_at, created_by
    )
    select
      (e->>'id')::uuid,
      (e->>'menu_id')::uuid,
      (e->>'bahan_baku_id')::uuid,
      (e->>'qty')::numeric,
      coalesce((e->>'created_at')::timestamptz, now()),
      coalesce((e->>'updated_at')::timestamptz, now()),
      case when exists (select 1 from public.profiles p where p.id = nullif(e->>'created_by', '')::uuid)
           then nullif(e->>'created_by', '')::uuid else null end
    from jsonb_array_elements(v_tables->'recipe') e
    on conflict (id) do update set
      menu_id       = excluded.menu_id,
      bahan_baku_id = excluded.bahan_baku_id,
      qty           = excluded.qty,
      updated_at    = excluded.updated_at;
    get diagnostics v_cnt_recipe = row_count;
  end if;

  -- 4. bom_batch
  if jsonb_typeof(v_tables->'bom_batch') = 'array' and jsonb_array_length(v_tables->'bom_batch') > 0 then
    insert into public.bom_batch (
      id, bahan_hasil_id, qty_hasil, satuan_hasil, catatan, created_at
    )
    select
      (e->>'id')::uuid,
      (e->>'bahan_hasil_id')::uuid,
      case when e->>'qty_hasil' is null or e->>'qty_hasil' = '' then null else (e->>'qty_hasil')::numeric end,
      coalesce(nullif(e->>'satuan_hasil', ''), 'GR'),
      e->>'catatan',
      coalesce((e->>'created_at')::timestamptz, now())
    from jsonb_array_elements(v_tables->'bom_batch') e
    on conflict (id) do update set
      bahan_hasil_id = excluded.bahan_hasil_id,
      qty_hasil      = excluded.qty_hasil,
      satuan_hasil   = excluded.satuan_hasil,
      catatan        = excluded.catatan;
    get diagnostics v_cnt_bom = row_count;
  end if;

  -- 5. bom_batch_detail
  if jsonb_typeof(v_tables->'bom_batch_detail') = 'array' and jsonb_array_length(v_tables->'bom_batch_detail') > 0 then
    if v_has_is_utama then
      insert into public.bom_batch_detail (
        id, batch_id, bahan_asal_id, qty_asal, satuan_asal, is_utama
      )
      select
        (e->>'id')::uuid,
        (e->>'batch_id')::uuid,
        (e->>'bahan_asal_id')::uuid,
        (e->>'qty_asal')::numeric,
        coalesce(nullif(e->>'satuan_asal', ''), 'GR'),
        coalesce((e->>'is_utama')::boolean, false)
      from jsonb_array_elements(v_tables->'bom_batch_detail') e
      on conflict (id) do update set
        batch_id      = excluded.batch_id,
        bahan_asal_id = excluded.bahan_asal_id,
        qty_asal      = excluded.qty_asal,
        satuan_asal   = excluded.satuan_asal,
        is_utama      = excluded.is_utama;
    else
      insert into public.bom_batch_detail (
        id, batch_id, bahan_asal_id, qty_asal, satuan_asal
      )
      select
        (e->>'id')::uuid,
        (e->>'batch_id')::uuid,
        (e->>'bahan_asal_id')::uuid,
        (e->>'qty_asal')::numeric,
        coalesce(nullif(e->>'satuan_asal', ''), 'GR')
      from jsonb_array_elements(v_tables->'bom_batch_detail') e
      on conflict (id) do update set
        batch_id      = excluded.batch_id,
        bahan_asal_id = excluded.bahan_asal_id,
        qty_asal      = excluded.qty_asal,
        satuan_asal   = excluded.satuan_asal;
    end if;
    get diagnostics v_cnt_bomd = row_count;
  end if;

  -- 6. transaksi (sebelum penjualan agar FK penjualan.transaksi_id terpenuhi)
  if jsonb_typeof(v_tables->'transaksi') = 'array' and jsonb_array_length(v_tables->'transaksi') > 0 then
    insert into public.transaksi (
      id, tgl_transaksi, jenis, sumber, alasan_out, catatan,
      is_posted, posted_at, pos_import_ref, penjualan_id, produksi_id,
      created_at, updated_at, created_by
    )
    select
      (e->>'id')::uuid,
      (e->>'tgl_transaksi')::date,
      (e->>'jenis')::transaction_type,
      (e->>'sumber')::transaction_source,
      case when nullif(e->>'alasan_out', '') is null then null else (e->>'alasan_out')::out_reason end,
      e->>'catatan',
      coalesce((e->>'is_posted')::boolean, true),
      (e->>'posted_at')::timestamptz,
      nullif(e->>'pos_import_ref', ''),
      nullif(e->>'penjualan_id', '')::uuid,
      nullif(e->>'produksi_id', '')::uuid,
      coalesce((e->>'created_at')::timestamptz, now()),
      coalesce((e->>'updated_at')::timestamptz, now()),
      case when exists (select 1 from public.profiles p where p.id = nullif(e->>'created_by', '')::uuid)
           then nullif(e->>'created_by', '')::uuid else null end
    from jsonb_array_elements(v_tables->'transaksi') e
    on conflict (id) do update set
      tgl_transaksi  = excluded.tgl_transaksi,
      jenis          = excluded.jenis,
      sumber         = excluded.sumber,
      alasan_out     = excluded.alasan_out,
      catatan        = excluded.catatan,
      is_posted      = excluded.is_posted,
      posted_at      = excluded.posted_at,
      pos_import_ref = excluded.pos_import_ref,
      penjualan_id   = excluded.penjualan_id,
      produksi_id    = excluded.produksi_id,
      updated_at     = excluded.updated_at;
    get diagnostics v_cnt_trx = row_count;
  end if;

  -- 7. penjualan
  if jsonb_typeof(v_tables->'penjualan') = 'array' and jsonb_array_length(v_tables->'penjualan') > 0 then
    insert into public.penjualan (
      id, tgl_penjualan, metode, pos_filename, catatan,
      is_posted, posted_at, transaksi_id, created_at, updated_at, created_by
    )
    select
      (e->>'id')::uuid,
      (e->>'tgl_penjualan')::date,
      e->>'metode',
      e->>'pos_filename',
      e->>'catatan',
      coalesce((e->>'is_posted')::boolean, true),
      (e->>'posted_at')::timestamptz,
      nullif(e->>'transaksi_id', '')::uuid,
      coalesce((e->>'created_at')::timestamptz, now()),
      coalesce((e->>'updated_at')::timestamptz, now()),
      case when exists (select 1 from public.profiles p where p.id = nullif(e->>'created_by', '')::uuid)
           then nullif(e->>'created_by', '')::uuid else null end
    from jsonb_array_elements(v_tables->'penjualan') e
    on conflict (id) do update set
      tgl_penjualan = excluded.tgl_penjualan,
      metode        = excluded.metode,
      pos_filename  = excluded.pos_filename,
      catatan       = excluded.catatan,
      is_posted     = excluded.is_posted,
      posted_at     = excluded.posted_at,
      transaksi_id  = excluded.transaksi_id,
      updated_at    = excluded.updated_at;
    get diagnostics v_cnt_penj = row_count;
  end if;

  -- 8. transaksi_detail
  if jsonb_typeof(v_tables->'transaksi_detail') = 'array' and jsonb_array_length(v_tables->'transaksi_detail') > 0 then
    insert into public.transaksi_detail (
      id, transaksi_id, bahan_baku_id, qty, saldo_sebelum, saldo_sesudah, created_at
    )
    select
      (e->>'id')::uuid,
      (e->>'transaksi_id')::uuid,
      (e->>'bahan_baku_id')::uuid,
      (e->>'qty')::numeric,
      coalesce((e->>'saldo_sebelum')::numeric, 0),
      coalesce((e->>'saldo_sesudah')::numeric, 0),
      coalesce((e->>'created_at')::timestamptz, now())
    from jsonb_array_elements(v_tables->'transaksi_detail') e
    on conflict (id) do update set
      transaksi_id  = excluded.transaksi_id,
      bahan_baku_id = excluded.bahan_baku_id,
      qty           = excluded.qty,
      saldo_sebelum = excluded.saldo_sebelum,
      saldo_sesudah = excluded.saldo_sesudah;
    get diagnostics v_cnt_trxd = row_count;
  end if;

  -- 9. penjualan_detail
  if jsonb_typeof(v_tables->'penjualan_detail') = 'array' and jsonb_array_length(v_tables->'penjualan_detail') > 0 then
    insert into public.penjualan_detail (
      id, penjualan_id, menu_id, qty_terjual, created_at
    )
    select
      (e->>'id')::uuid,
      (e->>'penjualan_id')::uuid,
      (e->>'menu_id')::uuid,
      (e->>'qty_terjual')::numeric,
      coalesce((e->>'created_at')::timestamptz, now())
    from jsonb_array_elements(v_tables->'penjualan_detail') e
    on conflict (id) do update set
      penjualan_id = excluded.penjualan_id,
      menu_id      = excluded.menu_id,
      qty_terjual  = excluded.qty_terjual;
    get diagnostics v_cnt_penjd = row_count;
  end if;

  -- 10. belanja_harian (jika tabel sudah ada)
  if v_has_belanja
     and jsonb_typeof(v_tables->'belanja_harian') = 'array'
     and jsonb_array_length(v_tables->'belanja_harian') > 0 then
    execute $sql$
      insert into public.belanja_harian (
        id, tgl_belanja, nama_barang, vendor, harga_satuan, po_to,
        qty_order, satuan_order, total_harga, status_bayar, tgl_payment,
        bahan_baku_id, qty_masuk_stok, satuan_stok, transaksi_id, catatan,
        created_by, created_at, updated_at
      )
      select
        (e->>'id')::uuid,
        (e->>'tgl_belanja')::date,
        e->>'nama_barang',
        e->>'vendor',
        coalesce((e->>'harga_satuan')::numeric, 0),
        coalesce(nullif(e->>'po_to', ''), 'BAR'),
        coalesce((e->>'qty_order')::numeric, 0),
        e->>'satuan_order',
        coalesce((e->>'total_harga')::numeric, 0),
        coalesce(nullif(e->>'status_bayar', ''), 'BELUM BAYAR'),
        nullif(e->>'tgl_payment', '')::date,
        nullif(e->>'bahan_baku_id', '')::uuid,
        case when e->>'qty_masuk_stok' is null or e->>'qty_masuk_stok' = '' then null else (e->>'qty_masuk_stok')::numeric end,
        e->>'satuan_stok',
        nullif(e->>'transaksi_id', '')::uuid,
        e->>'catatan',
        case when exists (select 1 from public.profiles p where p.id = nullif(e->>'created_by', '')::uuid)
             then nullif(e->>'created_by', '')::uuid else null end,
        coalesce((e->>'created_at')::timestamptz, now()),
        coalesce((e->>'updated_at')::timestamptz, now())
      from jsonb_array_elements($1) e
      on conflict (id) do update set
        tgl_belanja    = excluded.tgl_belanja,
        nama_barang    = excluded.nama_barang,
        vendor         = excluded.vendor,
        harga_satuan   = excluded.harga_satuan,
        po_to          = excluded.po_to,
        qty_order      = excluded.qty_order,
        satuan_order   = excluded.satuan_order,
        total_harga    = excluded.total_harga,
        status_bayar   = excluded.status_bayar,
        tgl_payment    = excluded.tgl_payment,
        bahan_baku_id  = excluded.bahan_baku_id,
        qty_masuk_stok = excluded.qty_masuk_stok,
        satuan_stok    = excluded.satuan_stok,
        transaksi_id   = excluded.transaksi_id,
        catatan        = excluded.catatan,
        updated_at     = excluded.updated_at
    $sql$
    using (v_tables->'belanja_harian');
    get diagnostics v_cnt_belanja = row_count;
  end if;

  return jsonb_build_object(
    'mode', p_mode,
    'restored', jsonb_build_object(
      'bahan_baku', v_cnt_bahan,
      'menu', v_cnt_menu,
      'recipe', v_cnt_recipe,
      'bom_batch', v_cnt_bom,
      'bom_batch_detail', v_cnt_bomd,
      'transaksi', v_cnt_trx,
      'penjualan', v_cnt_penj,
      'transaksi_detail', v_cnt_trxd,
      'penjualan_detail', v_cnt_penjd,
      'belanja_harian', v_cnt_belanja
    )
  );
end;
$$;

revoke all on function public.restore_database_snapshot(jsonb, text) from public, anon;
grant execute on function public.restore_database_snapshot(jsonb, text) to authenticated;

notify pgrst, 'reload schema';
