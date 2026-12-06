-- ============================================================
-- 024: QA SECURITY HARDENING, IMMUTABLE AUDIT TRAIL & ATOMIC RPC FIXES
--      Menangani temuan Phase 4-8 & Validasi Phase 9 (VAL-01 s.d. VAL-05):
--      1. Tabel audit_logs immutable (revoke default privileges + anti-update/delete trigger)
--      2. Audit trail lengkap: stok_awal, tutup_buku, restore, hapus_transaksi,
--         belanja_harian, bom_batch, recipe, menu, & perubahan profiles.role
--      3. RPC atomik catat_belanja_dan_stok dengan rekonsiliasi ketat p_belanja_rows
--      4. RPC atomik simpan_bom_batch, simpan_recipe_menu, buat_menu_dengan_resep (validasi qty > 0)
--      5. Perketat catat_masak (jsonb_typeof + larang allow_negative bahan utama/produksi)
--      6. Perketat RLS belanja_harian (tutup direct INSERT/UPDATE non-admin) + RPC status bayar WIB
--      7. Perketat get_database_health() hanya Admin
--      8. RPC get_saldo_bahan_before_date(date) untuk optimasi query Rekap & Variance (TC-RPT-02)
--      9. Tutup direct INSERT pada tabel ledger transaksi & penjualan (harus via RPC)
-- ============================================================

-- 1. Tabel Audit Trail (immutable / append-only)
create table if not exists public.audit_logs (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid,
  action      text not null,
  table_name  text not null,
  record_id   text,
  before_data jsonb,
  after_data  jsonb,
  source      text,
  created_at  timestamptz not null default now()
);

-- Pastikan tidak ada FK on delete set null yang dapat memicu mutasi audit_logs jika user dihapus
alter table public.audit_logs drop constraint if exists audit_logs_user_id_fkey;

create index if not exists idx_audit_logs_created_at on public.audit_logs (created_at desc);
create index if not exists idx_audit_logs_table_record on public.audit_logs (table_name, record_id);

alter table public.audit_logs enable row level security;

drop policy if exists "audit_logs_select_admin" on public.audit_logs;
create policy "audit_logs_select_admin" on public.audit_logs
  for select to authenticated
  using (public.get_my_role() = 'admin');

-- VAL-01: Cabut seluruh hak default (dari migrasi 004) termasuk INSERT/UPDATE/DELETE dari authenticated & anon
revoke all on public.audit_logs from public, anon, authenticated;
grant select on public.audit_logs to authenticated;

-- Trigger anti-mutasi agar audit_logs benar-benar immutable di level database
create or replace function public.trg_prevent_audit_log_mutation()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  raise exception 'audit_logs bersifat immutable dan tidak boleh diubah atau dihapus';
end;
$$;

revoke all on function public.trg_prevent_audit_log_mutation() from public, anon;

drop trigger if exists trg_audit_logs_immutable on public.audit_logs;
create trigger trg_audit_logs_immutable
  before update or delete on public.audit_logs
  for each row execute function public.trg_prevent_audit_log_mutation();

-- 2. Trigger Audit Trail untuk Perubahan Penting (VAL-02)

-- 2a. Trigger perubahan stok_awal pada bahan_baku
create or replace function public.trg_audit_bahan_stok_awal()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_src text;
begin
  if old.stok_awal is distinct from new.stok_awal then
    v_src := coalesce(nullif(current_setting('app.audit_source', true), ''), 'BAHAN_BAKU_UPDATE');
    insert into public.audit_logs (user_id, action, table_name, record_id, before_data, after_data, source)
    values (
      auth.uid(),
      'UPDATE_STOK_AWAL',
      'bahan_baku',
      new.id::text,
      jsonb_build_object('nama', old.nama, 'stok_awal', old.stok_awal),
      jsonb_build_object('nama', new.nama, 'stok_awal', new.stok_awal),
      v_src
    );
  end if;
  return new;
end;
$$;

revoke all on function public.trg_audit_bahan_stok_awal() from public, anon;

drop trigger if exists trg_bahan_baku_audit_stok_awal on public.bahan_baku;
create trigger trg_bahan_baku_audit_stok_awal
  after update on public.bahan_baku
  for each row execute function public.trg_audit_bahan_stok_awal();

-- 2b. Trigger perubahan role pada profiles
create or replace function public.trg_audit_profile_role()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if old.role is distinct from new.role then
    insert into public.audit_logs (user_id, action, table_name, record_id, before_data, after_data, source)
    values (
      auth.uid(),
      'UPDATE_USER_ROLE',
      'profiles',
      new.id::text,
      jsonb_build_object('full_name', old.full_name, 'role', old.role),
      jsonb_build_object('full_name', new.full_name, 'role', new.role),
      'PROFILES_UPDATE'
    );
  end if;
  return new;
end;
$$;

revoke all on function public.trg_audit_profile_role() from public, anon;

drop trigger if exists trg_profiles_audit_role on public.profiles;
create trigger trg_profiles_audit_role
  after update on public.profiles
  for each row execute function public.trg_audit_profile_role();

-- 2c. Trigger UPDATE & DELETE pada belanja_harian
create or replace function public.trg_audit_belanja_harian()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_src text;
begin
  v_src := coalesce(nullif(current_setting('app.audit_source', true), ''), 'BELANJA_HARIAN_DML');
  if v_src in ('EKSEKUSI_TUTUP_BUKU', 'RESTORE_SNAPSHOT_RPC') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'UPDATE' then
    insert into public.audit_logs (user_id, action, table_name, record_id, before_data, after_data, source)
    values (
      auth.uid(),
      'UPDATE_BELANJA',
      'belanja_harian',
      new.id::text,
      to_jsonb(old),
      to_jsonb(new),
      v_src
    );
    return new;
  elsif tg_op = 'DELETE' then
    insert into public.audit_logs (user_id, action, table_name, record_id, before_data, source)
    values (
      auth.uid(),
      'DELETE_BELANJA',
      'belanja_harian',
      old.id::text,
      to_jsonb(old),
      v_src
    );
    return old;
  end if;
  return null;
end;
$$;

revoke all on function public.trg_audit_belanja_harian() from public, anon;

drop trigger if exists trg_belanja_harian_audit on public.belanja_harian;
create trigger trg_belanja_harian_audit
  after update or delete on public.belanja_harian
  for each row execute function public.trg_audit_belanja_harian();

-- 2d. Trigger UPDATE & DELETE pada menu & bom_batch
create or replace function public.trg_audit_master_changes()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_src text;
begin
  v_src := coalesce(nullif(current_setting('app.audit_source', true), ''), upper(tg_table_name) || '_' || tg_op);
  if v_src in ('EKSEKUSI_TUTUP_BUKU', 'RESTORE_SNAPSHOT_RPC') then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'UPDATE' then
    insert into public.audit_logs (user_id, action, table_name, record_id, before_data, after_data, source)
    values (auth.uid(), 'UPDATE_' || upper(tg_table_name), tg_table_name, new.id::text, to_jsonb(old), to_jsonb(new), v_src);
    return new;
  elsif tg_op = 'DELETE' then
    insert into public.audit_logs (user_id, action, table_name, record_id, before_data, source)
    values (auth.uid(), 'DELETE_' || upper(tg_table_name), tg_table_name, old.id::text, to_jsonb(old), v_src);
    return old;
  end if;
  return null;
end;
$$;

revoke all on function public.trg_audit_master_changes() from public, anon;

drop trigger if exists trg_menu_audit on public.menu;
create trigger trg_menu_audit
  after update or delete on public.menu
  for each row execute function public.trg_audit_master_changes();

drop trigger if exists trg_bom_batch_audit on public.bom_batch;
create trigger trg_bom_batch_audit
  after delete on public.bom_batch
  for each row execute function public.trg_audit_master_changes();

-- 3. Upgrade hapus_transaksi agar mencatat audit_logs sebelum menghapus
create or replace function public.hapus_transaksi(p_transaksi_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_trx     public.transaksi%rowtype;
  v_details jsonb;
begin
  if auth.uid() is null then
    raise exception 'Harus login terlebih dahulu';
  end if;
  if public.get_my_role() <> 'admin' then
    raise exception 'Hanya Admin yang diizinkan menghapus transaksi';
  end if;

  select * into v_trx from public.transaksi where id = p_transaksi_id;
  if not found then
    raise exception 'Transaksi tidak ditemukan';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'bahan_baku_id', td.bahan_baku_id,
    'qty', td.qty,
    'saldo_sebelum', td.saldo_sebelum,
    'saldo_sesudah', td.saldo_sesudah
  )), '[]'::jsonb)
  into v_details
  from public.transaksi_detail td
  where td.transaksi_id = p_transaksi_id
     or (v_trx.produksi_id is not null and td.transaksi_id in (
       select t.id from public.transaksi t where t.produksi_id = v_trx.produksi_id
     ));

  insert into public.audit_logs (user_id, action, table_name, record_id, before_data, source)
  values (
    auth.uid(),
    'DELETE_TRANSAKSI',
    'transaksi',
    p_transaksi_id::text,
    jsonb_build_object('transaksi', to_jsonb(v_trx), 'details', v_details),
    'HAPUS_TRANSAKSI_RPC'
  );

  if v_trx.penjualan_id is not null then
    delete from public.penjualan where id = v_trx.penjualan_id;
  end if;
  delete from public.penjualan where transaksi_id = p_transaksi_id;

  if v_trx.produksi_id is not null then
    delete from public.transaksi where produksi_id = v_trx.produksi_id;
  else
    delete from public.transaksi where id = p_transaksi_id;
  end if;
end;
$$;

revoke all on function public.hapus_transaksi(uuid) from public, anon;
grant execute on function public.hapus_transaksi(uuid) to authenticated;

-- 4. Upgrade eksekusi_tutup_buku & restore_database_snapshot (022) untuk mencatat audit_logs (VAL-02)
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
  v_result           jsonb;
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
  if p_cutoff_date > (now() at time zone 'Asia/Jakarta')::date - 7 then
    raise exception 'Demi keamanan, tanggal tutup buku minimal harus 7 hari sebelum hari ini (%)', ((now() at time zone 'Asia/Jakarta')::date - 7);
  end if;

  perform set_config('app.audit_source', 'EKSEKUSI_TUTUP_BUKU', true);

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

  if p_include_belanja and to_regclass('public.belanja_harian') is not null then
    execute 'delete from public.belanja_harian where tgl_belanja <= $1'
      using p_cutoff_date;
    get diagnostics v_belanja_deleted = row_count;
  end if;

  delete from public.penjualan p
  where p.tgl_penjualan <= p_cutoff_date
     or p.transaksi_id in (select id from public.transaksi where tgl_transaksi <= p_cutoff_date);
  get diagnostics v_penj_deleted = row_count;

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

  v_result := jsonb_build_object(
    'cutoff_date', p_cutoff_date,
    'bahan_updated', v_bahan_updated,
    'transaksi_deleted', v_trx_deleted,
    'transaksi_detail_deleted', v_trx_det_deleted,
    'penjualan_deleted', v_penj_deleted,
    'penjualan_detail_deleted', v_penj_det_deleted,
    'belanja_harian_deleted', v_belanja_deleted,
    'total_deleted', v_total_deleted
  );

  insert into public.audit_logs (user_id, action, table_name, record_id, after_data, source)
  values (
    auth.uid(),
    'EKSEKUSI_TUTUP_BUKU',
    'app_maintenance',
    p_cutoff_date::text,
    v_result,
    'EKSEKUSI_TUTUP_BUKU_RPC'
  );

  return v_result;
end;
$$;

revoke all on function public.eksekusi_tutup_buku(date, boolean) from public, anon;
grant execute on function public.eksekusi_tutup_buku(date, boolean) to authenticated;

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
  v_result          jsonb;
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

  perform set_config('app.audit_source', 'RESTORE_SNAPSHOT_RPC', true);

  v_tables := p_payload->'tables';

  select exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'bom_batch_detail'
      and column_name = 'is_utama'
  ) into v_has_is_utama;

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

  v_result := jsonb_build_object(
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

  insert into public.audit_logs (user_id, action, table_name, record_id, after_data, source)
  values (auth.uid(), 'RESTORE_DATABASE', 'database', p_mode, v_result, 'RESTORE_SNAPSHOT_RPC');

  return v_result;
end;
$$;

revoke all on function public.restore_database_snapshot(jsonb, text) from public, anon;
grant execute on function public.restore_database_snapshot(jsonb, text) to authenticated;

-- 5. Perketat catat_masak: validasi jsonb_typeof & larang allow_negative untuk BAHAN_PRODUKSI / is_utama
create or replace function public.catat_masak(
  p_tanggal    date,
  p_bahan_in   jsonb,
  p_bahan_out  jsonb,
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
  v_jenis   text;
  v_is_ut   boolean;
  v_uid     uuid := auth.uid();
  r         record;
begin
  if v_uid is null then
    raise exception 'Harus login terlebih dahulu';
  end if;
  if p_bahan_in is null or jsonb_typeof(p_bahan_in) <> 'array' or jsonb_array_length(p_bahan_in) = 0 then
    raise exception 'Minimal satu bahan terpakai';
  end if;
  if p_bahan_out is null or jsonb_typeof(p_bahan_out) <> 'array' or jsonb_array_length(p_bahan_out) = 0 then
    raise exception 'Minimal satu hasil masak';
  end if;

  perform 1
  from public.bahan_baku
  where id in (
    select (e->>'id')::uuid from jsonb_array_elements(p_bahan_in) e
    union
    select (e->>'id')::uuid from jsonb_array_elements(p_bahan_out) e
  )
  order by id
  for update;

  for r in
    select
      (e->>'id')::uuid as id,
      sum((e->>'qty')::numeric) as qty,
      bool_and(coalesce((e->>'allow_negative')::boolean, false)) as allow_neg
    from jsonb_array_elements(p_bahan_in) e
    group by (e->>'id')::uuid
  loop
    if r.id is null then
      raise exception 'ID bahan terpakai tidak valid';
    end if;
    if r.qty is null or r.qty <= 0 then
      raise exception 'Qty bahan terpakai harus lebih dari 0';
    end if;
    select nama, jenis into v_nama, v_jenis from public.bahan_baku where id = r.id;
    if v_nama is null then
      raise exception 'Bahan terpakai tidak ditemukan';
    end if;

    select exists (
      select 1 from public.bom_batch_detail d where d.bahan_asal_id = r.id and d.is_utama = true
    ) into v_is_ut;

    if not (r.allow_neg and v_jenis = 'BAHAN_BAKU' and not v_is_ut) then
      v_saldo := coalesce(public.get_saldo_bahan(r.id), 0);
      if v_saldo < r.qty then
        raise exception 'Stok % kurang: butuh %, tersedia %', v_nama, r.qty, v_saldo;
      end if;
    end if;
  end loop;

  for r in
    select (e->>'id')::uuid as id, sum((e->>'qty')::numeric) as qty
    from jsonb_array_elements(p_bahan_out) e
    group by (e->>'id')::uuid
  loop
    if r.id is null then
      raise exception 'ID hasil masak tidak valid';
    end if;
    if r.qty is null or r.qty <= 0 then
      raise exception 'Qty hasil harus lebih dari 0';
    end if;
    select nama into v_nama from public.bahan_baku
    where id = r.id and jenis = 'BAHAN_PRODUKSI';
    if v_nama is null then
      raise exception 'Hasil masak harus bertipe BAHAN_PRODUKSI (Porsian / Olahan)';
    end if;
  end loop;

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

-- 6. Perketat get_database_health hanya untuk Admin
create or replace function public.get_database_health()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_db_bytes       bigint;
  v_limit_bytes    bigint := 524288000;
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
  if public.get_my_role() <> 'admin' then
    raise exception 'Hanya Admin yang diizinkan melihat status kesehatan database';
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

-- 7. Perketat RLS belanja_harian (tutup direct INSERT & non-admin UPDATE) + RPC status bayar WIB (VAL-03, VAL-05)
drop policy if exists "belanja_insert_auth" on public.belanja_harian;
drop policy if exists "belanja_insert_via_rpc" on public.belanja_harian;
create policy "belanja_insert_via_rpc" on public.belanja_harian
  for insert to authenticated
  with check (false);

drop policy if exists "belanja_update_auth" on public.belanja_harian;
drop policy if exists "belanja_update_admin" on public.belanja_harian;
create policy "belanja_update_admin" on public.belanja_harian
  for update to authenticated
  using (public.get_my_role() = 'admin')
  with check (public.get_my_role() = 'admin');

create or replace function public.update_status_bayar_belanja(
  p_id          uuid,
  p_status      text,
  p_tgl_payment date default null
) returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_today_wib date := (now() at time zone 'Asia/Jakarta')::date;
begin
  if auth.uid() is null then
    raise exception 'Harus login terlebih dahulu';
  end if;
  if p_status not in ('BELUM BAYAR', 'TEMPO', 'OK') then
    raise exception 'Status pembayaran tidak valid: %', p_status;
  end if;

  perform set_config('app.audit_source', 'UPDATE_STATUS_BAYAR_RPC', true);

  update public.belanja_harian
  set
    status_bayar = p_status,
    tgl_payment  = case when p_status = 'OK' then coalesce(p_tgl_payment, v_today_wib) else null end,
    updated_at   = now()
  where id = p_id;

  if not found then
    raise exception 'Data belanja tidak ditemukan';
  end if;
end;
$$;

revoke all on function public.update_status_bayar_belanja(uuid, text, date) from public, anon;
grant execute on function public.update_status_bayar_belanja(uuid, text, date) to authenticated;

-- 8. RPC ATOMIK: Barang Masuk + Rekap Belanja Harian dengan Rekonsiliasi Server-Side (VAL-03)
create or replace function public.catat_belanja_dan_stok(
  p_tanggal      date,
  p_catatan      text default null,
  p_items_stok   jsonb default '[]'::jsonb,
  p_belanja_rows jsonb default '[]'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid      uuid := auth.uid();
  v_trx_id   uuid := null;
  v_saldo    numeric;
  v_cnt_bel  bigint := 0;
  v_has_inv  boolean := false;
  v_po_to    text;
  v_bahan_id uuid;
  v_qty_stok numeric;
  v_nama_db  text;
  r          record;
begin
  if v_uid is null then
    raise exception 'Harus login terlebih dahulu';
  end if;
  if p_tanggal is null then
    raise exception 'Tanggal belanja wajib diisi';
  end if;
  if p_belanja_rows is null or jsonb_typeof(p_belanja_rows) <> 'array' or jsonb_array_length(p_belanja_rows) = 0 then
    raise exception 'Minimal satu baris belanja harus diisi';
  end if;

  -- Validasi seluruh baris p_belanja_rows terlebih dahulu (sumber tunggal kebenaran untuk stok & belanja)
  for r in
    select value as e from jsonb_array_elements(p_belanja_rows)
  loop
    v_po_to := coalesce(nullif(trim(r.e->>'po_to'), ''), 'BAR');
    if v_po_to not in ('BAR', 'KITCHEN', 'STAFF_MEAL', 'OPERASIONAL') then
      raise exception 'Kategori PO TO tidak valid: %', v_po_to;
    end if;

    if v_po_to in ('BAR', 'KITCHEN') then
      v_has_inv := true;
      v_bahan_id := nullif(r.e->>'bahan_baku_id', '')::uuid;
      v_qty_stok := case
        when r.e->>'qty_masuk_stok' is null or r.e->>'qty_masuk_stok' = '' then null
        else (r.e->>'qty_masuk_stok')::numeric
      end;
      if v_bahan_id is null or v_qty_stok is null or v_qty_stok <= 0 then
        raise exception 'Baris % wajib memilih bahan baku aktif dan qty masuk stok > 0', v_po_to;
      end if;
      select nama into v_nama_db from public.bahan_baku where id = v_bahan_id and is_active = true;
      if v_nama_db is null then
        raise exception 'Bahan baku % tidak ditemukan atau nonaktif', v_bahan_id;
      end if;
    else
      if coalesce((r.e->>'qty_order')::numeric, 0) <= 0 then
        raise exception 'Qty order untuk % harus lebih dari 0', v_po_to;
      end if;
    end if;
  end loop;

  -- Jika ada baris BAR / KITCHEN, buat transaksi MANUAL_IN secara atomik dari baris belanja tersebut
  if v_has_inv then
    perform 1
    from public.bahan_baku
    where id in (
      select (e->>'bahan_baku_id')::uuid
      from jsonb_array_elements(p_belanja_rows) e
      where coalesce(nullif(trim(e->>'po_to'), ''), 'BAR') in ('BAR', 'KITCHEN')
    )
    order by id
    for update;

    insert into public.transaksi
      (tgl_transaksi, jenis, sumber, catatan, is_posted, posted_at, created_by)
    values
      (p_tanggal, 'IN', 'MANUAL_IN', p_catatan, true, now(), v_uid)
    returning id into v_trx_id;

    for r in
      select
        (e->>'bahan_baku_id')::uuid as id,
        sum((e->>'qty_masuk_stok')::numeric) as qty
      from jsonb_array_elements(p_belanja_rows) e
      where coalesce(nullif(trim(e->>'po_to'), ''), 'BAR') in ('BAR', 'KITCHEN')
      group by (e->>'bahan_baku_id')::uuid
    loop
      v_saldo := coalesce(public.get_saldo_bahan(r.id), 0);
      insert into public.transaksi_detail
        (transaksi_id, bahan_baku_id, qty, saldo_sebelum, saldo_sesudah)
      values
        (v_trx_id, r.id, r.qty, v_saldo, v_saldo + r.qty);
    end loop;
  end if;

  insert into public.belanja_harian (
    tgl_belanja, nama_barang, vendor, harga_satuan, po_to,
    qty_order, satuan_order, total_harga, status_bayar, tgl_payment,
    bahan_baku_id, qty_masuk_stok, satuan_stok, transaksi_id, catatan, created_by
  )
  select
    p_tanggal,
    coalesce(nullif(trim(e->>'nama_barang'), ''), '-'),
    nullif(trim(e->>'vendor'), ''),
    greatest(0, coalesce((e->>'harga_satuan')::numeric, 0)),
    coalesce(nullif(trim(e->>'po_to'), ''), 'BAR'),
    greatest(0, coalesce((e->>'qty_order')::numeric, 0)),
    nullif(trim(e->>'satuan_order'), ''),
    greatest(0, coalesce((e->>'total_harga')::numeric, 0)),
    case when (e->>'status_bayar') in ('BELUM BAYAR', 'TEMPO', 'OK') then e->>'status_bayar' else 'BELUM BAYAR' end,
    case when (e->>'status_bayar') = 'OK' then coalesce(nullif(e->>'tgl_payment', '')::date, p_tanggal) else null end,
    case when coalesce(nullif(trim(e->>'po_to'), ''), 'BAR') in ('BAR', 'KITCHEN')
         then nullif(e->>'bahan_baku_id', '')::uuid else null end,
    case when coalesce(nullif(trim(e->>'po_to'), ''), 'BAR') in ('BAR', 'KITCHEN')
         then (e->>'qty_masuk_stok')::numeric else null end,
    case when coalesce(nullif(trim(e->>'po_to'), ''), 'BAR') in ('BAR', 'KITCHEN')
         then nullif(e->>'satuan_stok', '') else null end,
    case when coalesce(nullif(trim(e->>'po_to'), ''), 'BAR') in ('BAR', 'KITCHEN')
         then v_trx_id else null end,
    nullif(e->>'catatan', ''),
    v_uid
  from jsonb_array_elements(p_belanja_rows) e;

  get diagnostics v_cnt_bel = row_count;

  return jsonb_build_object(
    'transaksi_id', v_trx_id,
    'inserted_belanja', v_cnt_bel
  );
end;
$$;

revoke all on function public.catat_belanja_dan_stok(date, text, jsonb, jsonb) from public, anon;
grant execute on function public.catat_belanja_dan_stok(date, text, jsonb, jsonb) to authenticated;

-- 9. RPC ATOMIK: Simpan BOM Batch (Admin Only + Validasi qty_asal > 0 + Audit Log, VAL-02 & VAL-04)
create or replace function public.simpan_bom_batch(
  p_batch_id       uuid default null,
  p_bahan_hasil_id uuid default null,
  p_qty_hasil      numeric default null,
  p_satuan_hasil   text default 'GR',
  p_catatan        text default null,
  p_details        jsonb default '[]'::jsonb
) returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_batch_id     uuid := p_batch_id;
  v_has_is_utama boolean;
  v_before       jsonb := null;
  v_seen_count   integer;
  r              record;
begin
  if auth.uid() is null then
    raise exception 'Harus login terlebih dahulu';
  end if;
  if public.get_my_role() <> 'admin' then
    raise exception 'Hanya Admin yang diizinkan mengubah BOM';
  end if;
  if p_qty_hasil is not null and p_qty_hasil <= 0 then
    raise exception 'Qty hasil BOM harus lebih dari 0';
  end if;
  if p_details is null or jsonb_typeof(p_details) <> 'array' or jsonb_array_length(p_details) = 0 then
    raise exception 'Minimal satu bahan asal harus diisi';
  end if;

  -- Validasi setiap baris bahan asal
  for r in
    select
      (e->>'bahan_asal_id')::uuid as asal_id,
      (e->>'qty_asal')::numeric as qty_asal
    from jsonb_array_elements(p_details) e
  loop
    if r.asal_id is null then
      raise exception 'ID bahan asal wajib diisi';
    end if;
    if r.qty_asal is null or r.qty_asal <= 0 then
      raise exception 'Qty bahan asal harus lebih dari 0';
    end if;
    if not exists (select 1 from public.bahan_baku where id = r.asal_id) then
      raise exception 'Bahan asal tidak ditemukan';
    end if;
  end loop;

  select count(distinct (e->>'bahan_asal_id')::uuid)
  into v_seen_count
  from jsonb_array_elements(p_details) e;
  if v_seen_count <> jsonb_array_length(p_details) then
    raise exception 'Bahan asal tidak boleh duplikat dalam satu BOM';
  end if;

  if v_batch_id is not null then
    select jsonb_build_object(
      'header', (select to_jsonb(bb) from public.bom_batch bb where bb.id = v_batch_id),
      'details', coalesce((select jsonb_agg(to_jsonb(d)) from public.bom_batch_detail d where d.batch_id = v_batch_id), '[]'::jsonb)
    ) into v_before;

    update public.bom_batch
    set
      bahan_hasil_id = coalesce(p_bahan_hasil_id, bahan_hasil_id),
      qty_hasil      = p_qty_hasil,
      satuan_hasil   = coalesce(nullif(p_satuan_hasil, ''), 'GR'),
      catatan        = p_catatan
    where id = v_batch_id;
    if not found then
      raise exception 'BOM batch tidak ditemukan';
    end if;
    delete from public.bom_batch_detail where batch_id = v_batch_id;
  else
    if p_bahan_hasil_id is null then
      raise exception 'Bahan hasil wajib diisi';
    end if;
    insert into public.bom_batch (bahan_hasil_id, qty_hasil, satuan_hasil, catatan)
    values (p_bahan_hasil_id, p_qty_hasil, coalesce(nullif(p_satuan_hasil, ''), 'GR'), p_catatan)
    returning id into v_batch_id;
  end if;

  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'bom_batch_detail' and column_name = 'is_utama'
  ) into v_has_is_utama;

  if v_has_is_utama then
    insert into public.bom_batch_detail (batch_id, bahan_asal_id, qty_asal, satuan_asal, is_utama)
    select
      v_batch_id,
      (e->>'bahan_asal_id')::uuid,
      (e->>'qty_asal')::numeric,
      coalesce(nullif(e->>'satuan_asal', ''), 'GR'),
      coalesce((e->>'is_utama')::boolean, false)
    from jsonb_array_elements(p_details) e;
  else
    insert into public.bom_batch_detail (batch_id, bahan_asal_id, qty_asal, satuan_asal)
    select
      v_batch_id,
      (e->>'bahan_asal_id')::uuid,
      (e->>'qty_asal')::numeric,
      coalesce(nullif(e->>'satuan_asal', ''), 'GR')
    from jsonb_array_elements(p_details) e;
  end if;

  insert into public.audit_logs (user_id, action, table_name, record_id, before_data, after_data, source)
  values (
    auth.uid(),
    case when v_before is null then 'CREATE_BOM_BATCH' else 'UPDATE_BOM_BATCH' end,
    'bom_batch',
    v_batch_id::text,
    v_before,
    jsonb_build_object('bahan_hasil_id', p_bahan_hasil_id, 'qty_hasil', p_qty_hasil, 'details', p_details),
    'SIMPAN_BOM_BATCH_RPC'
  );

  return v_batch_id;
end;
$$;

revoke all on function public.simpan_bom_batch(uuid, uuid, numeric, text, text, jsonb) from public, anon;
grant execute on function public.simpan_bom_batch(uuid, uuid, numeric, text, text, jsonb) to authenticated;

-- 10. RPC ATOMIK: Simpan Recipe Menu (Admin Only + Validasi + Audit Log)
create or replace function public.simpan_recipe_menu(
  p_menu_id uuid,
  p_items   jsonb
) returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid        uuid := auth.uid();
  v_before     jsonb;
  v_seen_count integer;
  r            record;
begin
  if v_uid is null then
    raise exception 'Harus login terlebih dahulu';
  end if;
  if public.get_my_role() <> 'admin' then
    raise exception 'Hanya Admin yang diizinkan mengubah resep';
  end if;
  if p_menu_id is null or not exists (select 1 from public.menu where id = p_menu_id) then
    raise exception 'Menu tidak valid';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Minimal satu bahan baku harus diisi';
  end if;

  for r in
    select (e->>'bahan_baku_id')::uuid as bid, (e->>'qty')::numeric as qty
    from jsonb_array_elements(p_items) e
  loop
    if r.bid is null or r.qty is null or r.qty <= 0 then
      raise exception 'Bahan baku dan qty (> 0) harus valid';
    end if;
    if not exists (select 1 from public.bahan_baku where id = r.bid) then
      raise exception 'Bahan baku tidak ditemukan';
    end if;
  end loop;

  select count(distinct (e->>'bahan_baku_id')::uuid) into v_seen_count from jsonb_array_elements(p_items) e;
  if v_seen_count <> jsonb_array_length(p_items) then
    raise exception 'Bahan baku tidak boleh duplikat dalam satu resep';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('bahan_baku_id', r2.bahan_baku_id, 'qty', r2.qty)), '[]'::jsonb)
  into v_before
  from public.recipe r2
  where r2.menu_id = p_menu_id;

  delete from public.recipe where menu_id = p_menu_id;

  insert into public.recipe (menu_id, bahan_baku_id, qty, created_by)
  select
    p_menu_id,
    (e->>'bahan_baku_id')::uuid,
    (e->>'qty')::numeric,
    v_uid
  from jsonb_array_elements(p_items) e;

  insert into public.audit_logs (user_id, action, table_name, record_id, before_data, after_data, source)
  values (v_uid, 'UPDATE_RECIPE_MENU', 'recipe', p_menu_id::text, v_before, p_items, 'SIMPAN_RECIPE_MENU_RPC');
end;
$$;

revoke all on function public.simpan_recipe_menu(uuid, jsonb) from public, anon;
grant execute on function public.simpan_recipe_menu(uuid, jsonb) to authenticated;

-- 11. RPC ATOMIK: Wizard Buat Menu + Bahan Baru + Resep (Admin Only + Validasi + Audit Log)
create or replace function public.buat_menu_dengan_resep(
  p_menu  jsonb,
  p_items jsonb
) returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid       uuid := auth.uid();
  v_menu_id   uuid;
  v_bahan_id  uuid;
  r           record;
begin
  if v_uid is null then
    raise exception 'Harus login terlebih dahulu';
  end if;
  if public.get_my_role() <> 'admin' then
    raise exception 'Hanya Admin yang diizinkan membuat menu & resep';
  end if;
  if p_menu is null or nullif(trim(p_menu->>'nama'), '') is null then
    raise exception 'Nama menu wajib diisi';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Minimal satu bahan baku harus diisi';
  end if;

  insert into public.menu (nama, kategori, harga, division, is_active, created_by)
  values (
    trim(p_menu->>'nama'),
    nullif(trim(p_menu->>'kategori'), ''),
    case when p_menu->>'harga' is null or p_menu->>'harga' = '' then null else (p_menu->>'harga')::numeric end,
    coalesce(nullif(p_menu->>'division', ''), 'bar'),
    true,
    v_uid
  )
  returning id into v_menu_id;

  for r in
    select * from jsonb_array_elements(p_items) e
  loop
    if (r.value->>'qty')::numeric is null or (r.value->>'qty')::numeric <= 0 then
      raise exception 'Takaran qty resep harus lebih dari 0';
    end if;

    if coalesce((r.value->>'is_new')::boolean, false) then
      if nullif(trim(r.value->>'new_nama'), '') is null or nullif(trim(r.value->>'new_satuan'), '') is null then
        raise exception 'Nama dan satuan bahan baru wajib diisi';
      end if;
      if coalesce((r.value->>'new_stok_awal')::numeric, 0) < 0 then
        raise exception 'Stok awal bahan baru tidak boleh negatif';
      end if;
      insert into public.bahan_baku (nama, satuan, stok_awal, minimum_stok, division, is_active, created_by)
      values (
        trim(r.value->>'new_nama'),
        trim(r.value->>'new_satuan'),
        coalesce((r.value->>'new_stok_awal')::numeric, 0),
        case when r.value->>'new_min_stok' is null or r.value->>'new_min_stok' = '' then null else (r.value->>'new_min_stok')::numeric end,
        coalesce(nullif(p_menu->>'division', ''), 'bar'),
        true,
        v_uid
      )
      returning id into v_bahan_id;
    else
      v_bahan_id := (r.value->>'bahan_baku_id')::uuid;
      if v_bahan_id is null then
        raise exception 'ID bahan baku wajib dipilih';
      end if;
    end if;

    insert into public.recipe (menu_id, bahan_baku_id, qty, created_by)
    values (v_menu_id, v_bahan_id, (r.value->>'qty')::numeric, v_uid);
  end loop;

  insert into public.audit_logs (user_id, action, table_name, record_id, after_data, source)
  values (
    v_uid,
    'CREATE_MENU_DENGAN_RESEP',
    'menu',
    v_menu_id::text,
    jsonb_build_object('menu', p_menu, 'items', p_items),
    'BUAT_MENU_RESEP_RPC'
  );

  return v_menu_id;
end;
$$;

revoke all on function public.buat_menu_dengan_resep(jsonb, jsonb) from public, anon;
grant execute on function public.buat_menu_dengan_resep(jsonb, jsonb) to authenticated;

-- 12. RPC READ-ONLY: Saldo Bahan Baku Sebelum Tanggal Tertentu (Optimasi TC-RPT-02)
create or replace function public.get_saldo_bahan_before_date(p_date date)
returns table (
  bahan_baku_id uuid,
  saldo_sebelum numeric
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Harus login terlebih dahulu';
  end if;
  if p_date is null then
    raise exception 'Tanggal batas wajib diisi';
  end if;

  return query
  select
    b.id as bahan_baku_id,
    b.stok_awal + coalesce(agg.delta, 0) as saldo_sebelum
  from public.bahan_baku b
  left join (
    select
      td.bahan_baku_id,
      sum(case when t.jenis = 'IN' then td.qty else -td.qty end) as delta
    from public.transaksi_detail td
    inner join public.transaksi t on t.id = td.transaksi_id
    where t.is_posted = true
      and t.tgl_transaksi < p_date
    group by td.bahan_baku_id
  ) agg on agg.bahan_baku_id = b.id
  where b.is_active = true;
end;
$$;

revoke all on function public.get_saldo_bahan_before_date(date) from public, anon;
grant execute on function public.get_saldo_bahan_before_date(date) to authenticated;

-- 13. Tutup celah direct INSERT pada ledger & penjualan (harus via RPC atomik)
drop policy if exists "transaksi_insert" on public.transaksi;
create policy "transaksi_insert" on public.transaksi
  for insert to authenticated with check (false);

drop policy if exists "transaksi_detail_insert" on public.transaksi_detail;
create policy "transaksi_detail_insert" on public.transaksi_detail
  for insert to authenticated with check (false);

drop policy if exists "penjualan_insert" on public.penjualan;
create policy "penjualan_insert" on public.penjualan
  for insert to authenticated with check (false);

drop policy if exists "penjualan_detail_insert" on public.penjualan_detail;
create policy "penjualan_detail_insert" on public.penjualan_detail
  for insert to authenticated with check (false);

notify pgrst, 'reload schema';
