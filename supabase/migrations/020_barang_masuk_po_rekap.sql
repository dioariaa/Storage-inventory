-- ============================================================
-- 020: TABEL BELANJA HARIAN / REKAP BARANG MASUK ALA EXCEL
--      Mendukung BAR & KITCHEN (masuk stok) + STAFF_MEAL & OPERASIONAL
--      (dicatat sebagai laporan belanja saja, tidak dihitung ke stok).
-- Jalankan di Supabase SQL Editor setelah 001-019.
-- ============================================================

create table if not exists public.belanja_harian (
  id              uuid primary key default uuid_generate_v4(),
  tgl_belanja     date not null,
  nama_barang     text not null,
  vendor          text,
  harga_satuan    numeric(14,2) not null default 0,
  po_to           text not null check (po_to in ('BAR', 'KITCHEN', 'STAFF_MEAL', 'OPERASIONAL')),
  qty_order       numeric(12,3) not null default 0,
  satuan_order    text,
  total_harga     numeric(14,2) not null default 0,
  status_bayar    text not null default 'BELUM BAYAR',
  tgl_payment     date,
  bahan_baku_id   uuid references public.bahan_baku(id) on delete set null,
  qty_masuk_stok  numeric(12,3),
  satuan_stok     text,
  transaksi_id    uuid references public.transaksi(id) on delete set null,
  catatan         text,
  created_by      uuid references public.profiles(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists idx_belanja_harian_tgl_poto
  on public.belanja_harian (tgl_belanja desc, po_to);

create index if not exists idx_belanja_harian_transaksi
  on public.belanja_harian (transaksi_id);

alter table public.belanja_harian enable row level security;

drop policy if exists "belanja_select_auth" on public.belanja_harian;
drop policy if exists "belanja_insert_auth" on public.belanja_harian;
drop policy if exists "belanja_update_auth" on public.belanja_harian;
drop policy if exists "belanja_delete_admin" on public.belanja_harian;

create policy "belanja_select_auth" on public.belanja_harian
  for select to authenticated using (true);

create policy "belanja_insert_auth" on public.belanja_harian
  for insert to authenticated with check (true);

create policy "belanja_update_auth" on public.belanja_harian
  for update to authenticated using (true) with check (true);

create policy "belanja_delete_admin" on public.belanja_harian
  for delete to authenticated using (public.get_my_role() = 'admin');

grant select, insert, update, delete on public.belanja_harian to authenticated;

notify pgrst, 'reload schema';
