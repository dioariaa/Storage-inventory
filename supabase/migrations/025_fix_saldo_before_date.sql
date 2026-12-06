-- ============================================================
-- 025: FIX BUG LEFT JOIN PADA get_saldo_bahan_before_date
--      Ditemukan saat live Kitchen E2E test:
--      Sebelumnya LEFT JOIN ke transaksi dengan syarat t.tgl_transaksi < p_date
--      menyebabkan transaksi pada/setelah p_date menghasilkan t.jenis = NULL,
--      sehingga masuk ke cabang ELSE (-td.qty) dan membuat saldo_sebelum minus.
--      Perbaikan: INNER JOIN transaksi_detail <-> transaksi dalam subquery
--      yang terfilter ketat t.is_posted = true AND t.tgl_transaksi < p_date.
-- ============================================================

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

notify pgrst, 'reload schema';
