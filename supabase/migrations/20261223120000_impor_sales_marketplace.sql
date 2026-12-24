-- Floral.id · Impor data sales marketplace (Shopee + TikTok Shop) ke portal
--
-- File ini BELUM dijalankan di Supabase produksi. Jalankan hanya setelah
-- disetujui, sebaiknya dulu di branch/proyek uji.
--
-- Isi:
--   1. tabel sales_order_line, sales_order_header, sales_settlement, sales_import_log
--   2. fungsi boleh_impor_sales(): siapa yang boleh membaca & mengimpor
--   3. RPC impor_sales_batch(): upsert per kunci; sel kosong (null) tidak
--      menimpa nilai lama; impor ulang file yang sama = 0 perubahan
--   4. RPC catat_impor_sales(): log per file
--   5. view v_sales_harian untuk ringkasan di halaman unggah
--
-- Asumsi yang perlu dicek sebelum dijalankan:
--   * tabel public.profiles punya kolom id (= auth.users.id), role, moduls
--   * akun admin sales punya 'sales' di moduls, atau role 'owner'
--   * PENTING: pengguna TIDAK bisa mengubah role/moduls di baris profiles-nya
--     sendiri (policy update profiles). Kalau bisa, siapa pun yang login
--     (termasuk lewat Google) bisa memberi dirinya akses ke data sales.
--     Query cek baca-saja ada di sales-impor/README.md.
--
-- Data pribadi pembeli (nama, telepon, alamat lengkap) sengaja tidak disimpan.

begin;

create table if not exists public.sales_order_line (
  key text primary key,
  platform text,
  no_pesanan text,
  tanggal_order timestamp,
  waktu_bayar timestamp,
  tanggal_kirim timestamp,
  tanggal_selesai timestamp,
  status text,
  status_asli text,
  alasan_batal text,
  no_resi text,
  opsi_pengiriman text,
  kurir text,
  produk text,
  sku_induk text,
  sku text,
  sku_id text,
  varian text,
  qty numeric(16,2),
  qty_retur numeric(16,2),
  harga_awal numeric(16,2),
  harga_satuan numeric(16,2),
  subtotal_awal numeric(16,2),
  diskon_penjual numeric(16,2),
  diskon_platform numeric(16,2),
  subtotal numeric(16,2),
  metode_bayar text,
  kota text,
  provinsi text,
  sumber_file text,
  pertama_masuk timestamptz not null default now(),
  terakhir_update timestamptz not null default now(),
  diimpor_oleh uuid default auth.uid(),
  diubah_oleh uuid
);
comment on table public.sales_order_line is '1 baris = 1 SKU dalam 1 pesanan (export pesanan Shopee/TikTok).';

create table if not exists public.sales_order_header (
  key text primary key,
  platform text,
  no_pesanan text,
  tanggal_order timestamp,
  waktu_bayar timestamp,
  tanggal_selesai timestamp,
  status text,
  metode_bayar text,
  jumlah_baris_sku integer,
  total_qty numeric(16,2),
  total_subtotal_sku numeric(16,2),
  ongkir_dibayar_pembeli numeric(16,2),
  voucher_penjual numeric(16,2),
  voucher_platform numeric(16,2),
  total_pembayaran numeric(16,2),
  refund numeric(16,2),
  sumber_file text,
  pertama_masuk timestamptz not null default now(),
  terakhir_update timestamptz not null default now(),
  diimpor_oleh uuid default auth.uid(),
  diubah_oleh uuid
);
comment on table public.sales_order_header is '1 baris = 1 pesanan. Nilai order-level (ongkir, voucher, total bayar, refund) disimpan sekali, tidak dijumlah dari baris SKU.';

create table if not exists public.sales_settlement (
  key text primary key,
  platform text,
  id_pesanan text,
  jenis text,
  tanggal_order timestamp,
  tanggal_cair timestamp,
  pendapatan_kotor numeric(16,2),
  total_biaya numeric(16,2),
  jumlah_cair numeric(16,2),
  sumber_file text,
  pertama_masuk timestamptz not null default now(),
  terakhir_update timestamptz not null default now(),
  diimpor_oleh uuid default auth.uid(),
  diubah_oleh uuid
);
comment on table public.sales_settlement is 'Dana cair per pesanan dari Laporan Penghasilan Shopee dan settlement TikTok.';

create index if not exists sales_order_line_pesanan_idx on public.sales_order_line (platform, no_pesanan);
create index if not exists sales_order_line_tgl_idx on public.sales_order_line (tanggal_order);
create index if not exists sales_order_header_tgl_idx on public.sales_order_header (tanggal_order);
create index if not exists sales_settlement_pesanan_idx on public.sales_settlement (platform, id_pesanan);
create index if not exists sales_settlement_cair_idx on public.sales_settlement (tanggal_cair);

create table if not exists public.sales_import_log (
  id bigserial primary key,
  waktu timestamptz not null default now(),
  oleh uuid default auth.uid(),
  nama_file text,
  jenis_file text,
  baris_terbaca integer,
  ringkasan jsonb
);
comment on table public.sales_import_log is 'Riwayat unggah file export marketplace dari portal.';

-- Siapa yang boleh: owner, atau akun yang modul sales-nya dibuka.
-- to_jsonb() supaya jalan baik kalau moduls berupa text[] maupun jsonb.
create or replace function public.boleh_impor_sales()
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and (p.role = 'owner' or coalesce(to_jsonb(p.moduls), '[]'::jsonb) ? 'sales')
  );
$$;

alter table public.sales_order_line enable row level security;
drop policy if exists sales_order_line_baca on public.sales_order_line;
create policy sales_order_line_baca on public.sales_order_line for select to authenticated using (public.boleh_impor_sales());
alter table public.sales_order_header enable row level security;
drop policy if exists sales_order_header_baca on public.sales_order_header;
create policy sales_order_header_baca on public.sales_order_header for select to authenticated using (public.boleh_impor_sales());
alter table public.sales_settlement enable row level security;
drop policy if exists sales_settlement_baca on public.sales_settlement;
create policy sales_settlement_baca on public.sales_settlement for select to authenticated using (public.boleh_impor_sales());
alter table public.sales_import_log enable row level security;
drop policy if exists sales_import_log_baca on public.sales_import_log;
create policy sales_import_log_baca on public.sales_import_log for select to authenticated using (public.boleh_impor_sales());
-- Tidak ada policy insert/update/delete: penulisan hanya lewat RPC di bawah.
revoke all on public.sales_order_line, public.sales_order_header, public.sales_settlement, public.sales_import_log from public, anon, authenticated;
revoke all on sequence public.sales_import_log_id_seq from public, anon, authenticated;
grant select on public.sales_order_line, public.sales_order_header, public.sales_settlement, public.sales_import_log to authenticated;

create or replace function public.impor_sales_batch(p_tabel text, p_baris jsonb, p_file text)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  n_total integer := coalesce(jsonb_array_length(p_baris), 0);
  n_baru integer := 0;
  n_ubah integer := 0;
  n_salah integer := 0;
begin
  if auth.uid() is null or not public.boleh_impor_sales() then
    raise exception 'Akun ini tidak punya akses impor sales';
  end if;
  if n_total = 0 then
    return jsonb_build_object('baru', 0, 'diperbarui', 0, 'tetap', 0);
  end if;
  if n_total > 2000 then
    raise exception 'Maksimal 2000 baris per panggilan';
  end if;
  if p_file is null or length(p_file) > 300 then
    raise exception 'Nama file kosong atau terlalu panjang';
  end if;

  if p_tabel = 'sales_order_line' then
    -- tolak seluruh batch kalau ada baris yang kunci/platform-nya tidak cocok
    select count(*) into n_salah from jsonb_populate_recordset(null::public.sales_order_line, p_baris) x
      where x.key is null or x.platform is null or x.platform not in ('shopee', 'tiktok') or x.no_pesanan is null or left(x.key, length(x.platform || '|' || x.no_pesanan || '|')) <> x.platform || '|' || x.no_pesanan || '|';
    if n_salah > 0 then
      raise exception 'Ada % baris dengan kunci atau platform tidak valid', n_salah;
    end if;
    with masuk as (
      insert into public.sales_order_line as t (key, platform, no_pesanan, tanggal_order, waktu_bayar, tanggal_kirim, tanggal_selesai, status, status_asli, alasan_batal, no_resi, opsi_pengiriman, kurir, produk, sku_induk, sku, sku_id, varian, qty, qty_retur, harga_awal, harga_satuan, subtotal_awal, diskon_penjual, diskon_platform, subtotal, metode_bayar, kota, provinsi, sumber_file)
      select x.key, x.platform, x.no_pesanan, x.tanggal_order, x.waktu_bayar, x.tanggal_kirim, x.tanggal_selesai, x.status, x.status_asli, x.alasan_batal, x.no_resi, x.opsi_pengiriman, x.kurir, x.produk, x.sku_induk, x.sku, x.sku_id, x.varian, x.qty, x.qty_retur, x.harga_awal, x.harga_satuan, x.subtotal_awal, x.diskon_penjual, x.diskon_platform, x.subtotal, x.metode_bayar, x.kota, x.provinsi, p_file
      from jsonb_populate_recordset(null::public.sales_order_line, p_baris) x
      where x.key is not null
      on conflict (key) do update set
        platform = coalesce(excluded.platform, t.platform),
        no_pesanan = coalesce(excluded.no_pesanan, t.no_pesanan),
        tanggal_order = coalesce(excluded.tanggal_order, t.tanggal_order),
        waktu_bayar = coalesce(excluded.waktu_bayar, t.waktu_bayar),
        tanggal_kirim = coalesce(excluded.tanggal_kirim, t.tanggal_kirim),
        tanggal_selesai = coalesce(excluded.tanggal_selesai, t.tanggal_selesai),
        status = coalesce(excluded.status, t.status),
        status_asli = coalesce(excluded.status_asli, t.status_asli),
        alasan_batal = coalesce(excluded.alasan_batal, t.alasan_batal),
        no_resi = coalesce(excluded.no_resi, t.no_resi),
        opsi_pengiriman = coalesce(excluded.opsi_pengiriman, t.opsi_pengiriman),
        kurir = coalesce(excluded.kurir, t.kurir),
        produk = coalesce(excluded.produk, t.produk),
        sku_induk = coalesce(excluded.sku_induk, t.sku_induk),
        sku = coalesce(excluded.sku, t.sku),
        sku_id = coalesce(excluded.sku_id, t.sku_id),
        varian = coalesce(excluded.varian, t.varian),
        qty = coalesce(excluded.qty, t.qty),
        qty_retur = coalesce(excluded.qty_retur, t.qty_retur),
        harga_awal = coalesce(excluded.harga_awal, t.harga_awal),
        harga_satuan = coalesce(excluded.harga_satuan, t.harga_satuan),
        subtotal_awal = coalesce(excluded.subtotal_awal, t.subtotal_awal),
        diskon_penjual = coalesce(excluded.diskon_penjual, t.diskon_penjual),
        diskon_platform = coalesce(excluded.diskon_platform, t.diskon_platform),
        subtotal = coalesce(excluded.subtotal, t.subtotal),
        metode_bayar = coalesce(excluded.metode_bayar, t.metode_bayar),
        kota = coalesce(excluded.kota, t.kota),
        provinsi = coalesce(excluded.provinsi, t.provinsi),
        sumber_file = excluded.sumber_file,
        terakhir_update = now(),
        diubah_oleh = auth.uid()
      where (t.platform, t.no_pesanan, t.tanggal_order, t.waktu_bayar, t.tanggal_kirim, t.tanggal_selesai, t.status, t.status_asli, t.alasan_batal, t.no_resi, t.opsi_pengiriman, t.kurir, t.produk, t.sku_induk, t.sku, t.sku_id, t.varian, t.qty, t.qty_retur, t.harga_awal, t.harga_satuan, t.subtotal_awal, t.diskon_penjual, t.diskon_platform, t.subtotal, t.metode_bayar, t.kota, t.provinsi)
        is distinct from (coalesce(excluded.platform, t.platform), coalesce(excluded.no_pesanan, t.no_pesanan), coalesce(excluded.tanggal_order, t.tanggal_order), coalesce(excluded.waktu_bayar, t.waktu_bayar), coalesce(excluded.tanggal_kirim, t.tanggal_kirim), coalesce(excluded.tanggal_selesai, t.tanggal_selesai), coalesce(excluded.status, t.status), coalesce(excluded.status_asli, t.status_asli), coalesce(excluded.alasan_batal, t.alasan_batal), coalesce(excluded.no_resi, t.no_resi), coalesce(excluded.opsi_pengiriman, t.opsi_pengiriman), coalesce(excluded.kurir, t.kurir), coalesce(excluded.produk, t.produk), coalesce(excluded.sku_induk, t.sku_induk), coalesce(excluded.sku, t.sku), coalesce(excluded.sku_id, t.sku_id), coalesce(excluded.varian, t.varian), coalesce(excluded.qty, t.qty), coalesce(excluded.qty_retur, t.qty_retur), coalesce(excluded.harga_awal, t.harga_awal), coalesce(excluded.harga_satuan, t.harga_satuan), coalesce(excluded.subtotal_awal, t.subtotal_awal), coalesce(excluded.diskon_penjual, t.diskon_penjual), coalesce(excluded.diskon_platform, t.diskon_platform), coalesce(excluded.subtotal, t.subtotal), coalesce(excluded.metode_bayar, t.metode_bayar), coalesce(excluded.kota, t.kota), coalesce(excluded.provinsi, t.provinsi))
      returning (xmax = 0) as baru
    )
    select count(*) filter (where baru), count(*) filter (where not baru) into n_baru, n_ubah from masuk;
  elsif p_tabel = 'sales_order_header' then
    -- tolak seluruh batch kalau ada baris yang kunci/platform-nya tidak cocok
    select count(*) into n_salah from jsonb_populate_recordset(null::public.sales_order_header, p_baris) x
      where x.key is null or x.platform is null or x.platform not in ('shopee', 'tiktok') or x.no_pesanan is null or x.key <> x.platform || '|' || x.no_pesanan;
    if n_salah > 0 then
      raise exception 'Ada % baris dengan kunci atau platform tidak valid', n_salah;
    end if;
    with masuk as (
      insert into public.sales_order_header as t (key, platform, no_pesanan, tanggal_order, waktu_bayar, tanggal_selesai, status, metode_bayar, jumlah_baris_sku, total_qty, total_subtotal_sku, ongkir_dibayar_pembeli, voucher_penjual, voucher_platform, total_pembayaran, refund, sumber_file)
      select x.key, x.platform, x.no_pesanan, x.tanggal_order, x.waktu_bayar, x.tanggal_selesai, x.status, x.metode_bayar, x.jumlah_baris_sku, x.total_qty, x.total_subtotal_sku, x.ongkir_dibayar_pembeli, x.voucher_penjual, x.voucher_platform, x.total_pembayaran, x.refund, p_file
      from jsonb_populate_recordset(null::public.sales_order_header, p_baris) x
      where x.key is not null
      on conflict (key) do update set
        platform = coalesce(excluded.platform, t.platform),
        no_pesanan = coalesce(excluded.no_pesanan, t.no_pesanan),
        tanggal_order = coalesce(excluded.tanggal_order, t.tanggal_order),
        waktu_bayar = coalesce(excluded.waktu_bayar, t.waktu_bayar),
        tanggal_selesai = coalesce(excluded.tanggal_selesai, t.tanggal_selesai),
        status = coalesce(excluded.status, t.status),
        metode_bayar = coalesce(excluded.metode_bayar, t.metode_bayar),
        jumlah_baris_sku = coalesce(excluded.jumlah_baris_sku, t.jumlah_baris_sku),
        total_qty = coalesce(excluded.total_qty, t.total_qty),
        total_subtotal_sku = coalesce(excluded.total_subtotal_sku, t.total_subtotal_sku),
        ongkir_dibayar_pembeli = coalesce(excluded.ongkir_dibayar_pembeli, t.ongkir_dibayar_pembeli),
        voucher_penjual = coalesce(excluded.voucher_penjual, t.voucher_penjual),
        voucher_platform = coalesce(excluded.voucher_platform, t.voucher_platform),
        total_pembayaran = coalesce(excluded.total_pembayaran, t.total_pembayaran),
        refund = coalesce(excluded.refund, t.refund),
        sumber_file = excluded.sumber_file,
        terakhir_update = now(),
        diubah_oleh = auth.uid()
      where (t.platform, t.no_pesanan, t.tanggal_order, t.waktu_bayar, t.tanggal_selesai, t.status, t.metode_bayar, t.jumlah_baris_sku, t.total_qty, t.total_subtotal_sku, t.ongkir_dibayar_pembeli, t.voucher_penjual, t.voucher_platform, t.total_pembayaran, t.refund)
        is distinct from (coalesce(excluded.platform, t.platform), coalesce(excluded.no_pesanan, t.no_pesanan), coalesce(excluded.tanggal_order, t.tanggal_order), coalesce(excluded.waktu_bayar, t.waktu_bayar), coalesce(excluded.tanggal_selesai, t.tanggal_selesai), coalesce(excluded.status, t.status), coalesce(excluded.metode_bayar, t.metode_bayar), coalesce(excluded.jumlah_baris_sku, t.jumlah_baris_sku), coalesce(excluded.total_qty, t.total_qty), coalesce(excluded.total_subtotal_sku, t.total_subtotal_sku), coalesce(excluded.ongkir_dibayar_pembeli, t.ongkir_dibayar_pembeli), coalesce(excluded.voucher_penjual, t.voucher_penjual), coalesce(excluded.voucher_platform, t.voucher_platform), coalesce(excluded.total_pembayaran, t.total_pembayaran), coalesce(excluded.refund, t.refund))
      returning (xmax = 0) as baru
    )
    select count(*) filter (where baru), count(*) filter (where not baru) into n_baru, n_ubah from masuk;
  elsif p_tabel = 'sales_settlement' then
    -- tolak seluruh batch kalau ada baris yang kunci/platform-nya tidak cocok
    select count(*) into n_salah from jsonb_populate_recordset(null::public.sales_settlement, p_baris) x
      where x.key is null or x.platform is null or x.platform not in ('shopee', 'tiktok') or x.id_pesanan is null or left(x.key, length(x.platform || '|' || x.id_pesanan || '|')) <> x.platform || '|' || x.id_pesanan || '|';
    if n_salah > 0 then
      raise exception 'Ada % baris dengan kunci atau platform tidak valid', n_salah;
    end if;
    with masuk as (
      insert into public.sales_settlement as t (key, platform, id_pesanan, jenis, tanggal_order, tanggal_cair, pendapatan_kotor, total_biaya, jumlah_cair, sumber_file)
      select x.key, x.platform, x.id_pesanan, x.jenis, x.tanggal_order, x.tanggal_cair, x.pendapatan_kotor, x.total_biaya, x.jumlah_cair, p_file
      from jsonb_populate_recordset(null::public.sales_settlement, p_baris) x
      where x.key is not null
      on conflict (key) do update set
        platform = coalesce(excluded.platform, t.platform),
        id_pesanan = coalesce(excluded.id_pesanan, t.id_pesanan),
        jenis = coalesce(excluded.jenis, t.jenis),
        tanggal_order = coalesce(excluded.tanggal_order, t.tanggal_order),
        tanggal_cair = coalesce(excluded.tanggal_cair, t.tanggal_cair),
        pendapatan_kotor = coalesce(excluded.pendapatan_kotor, t.pendapatan_kotor),
        total_biaya = coalesce(excluded.total_biaya, t.total_biaya),
        jumlah_cair = coalesce(excluded.jumlah_cair, t.jumlah_cair),
        sumber_file = excluded.sumber_file,
        terakhir_update = now(),
        diubah_oleh = auth.uid()
      where (t.platform, t.id_pesanan, t.jenis, t.tanggal_order, t.tanggal_cair, t.pendapatan_kotor, t.total_biaya, t.jumlah_cair)
        is distinct from (coalesce(excluded.platform, t.platform), coalesce(excluded.id_pesanan, t.id_pesanan), coalesce(excluded.jenis, t.jenis), coalesce(excluded.tanggal_order, t.tanggal_order), coalesce(excluded.tanggal_cair, t.tanggal_cair), coalesce(excluded.pendapatan_kotor, t.pendapatan_kotor), coalesce(excluded.total_biaya, t.total_biaya), coalesce(excluded.jumlah_cair, t.jumlah_cair))
      returning (xmax = 0) as baru
    )
    select count(*) filter (where baru), count(*) filter (where not baru) into n_baru, n_ubah from masuk;
  else
    raise exception 'Tabel tidak dikenal: %', p_tabel;
  end if;
  return jsonb_build_object('baru', n_baru, 'diperbarui', n_ubah, 'tetap', n_total - n_baru - n_ubah);
end;
$$;

create or replace function public.catat_impor_sales(p_file text, p_jenis text, p_baris integer, p_ringkasan jsonb)
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or not public.boleh_impor_sales() then
    raise exception 'Akun ini tidak punya akses impor sales';
  end if;
  if p_jenis not in ('SHOPEE_ORDER', 'TIKTOK_ORDER', 'SHOPEE_INCOME', 'TIKTOK_SETTLEMENT') then
    raise exception 'Jenis file tidak dikenal: %', p_jenis;
  end if;
  if p_baris is null or p_baris < 0 or length(coalesce(p_ringkasan, '{}'::jsonb)::text) > 4000 then
    raise exception 'Ringkasan unggah tidak valid';
  end if;
  insert into public.sales_import_log (nama_file, jenis_file, baris_terbaca, ringkasan)
  values (left(p_file, 300), p_jenis, p_baris, p_ringkasan);
end;
$$;

revoke all on function public.boleh_impor_sales() from public, anon;
revoke all on function public.impor_sales_batch(text, jsonb, text) from public, anon;
revoke all on function public.catat_impor_sales(text, text, integer, jsonb) from public, anon;
grant execute on function public.boleh_impor_sales() to authenticated;
grant execute on function public.impor_sales_batch(text, jsonb, text) to authenticated;
grant execute on function public.catat_impor_sales(text, text, integer, jsonb) to authenticated;

-- Ringkasan harian per marketplace (dari tabel pesanan, bukan baris SKU,
-- supaya ongkir/voucher tidak terhitung ganda).
create or replace view public.v_sales_harian
with (security_invoker = true) as
select
  (h.tanggal_order)::date as tanggal,
  h.platform,
  count(*) as pesanan,
  count(*) filter (where h.status = 'batal') as batal,
  count(*) filter (where h.status = 'retur') as retur,
  sum(h.total_qty) filter (where h.status not in ('batal', 'belum_bayar')) as qty,
  sum(h.total_subtotal_sku) filter (where h.status not in ('batal', 'belum_bayar')) as nilai_produk,
  sum(h.total_pembayaran) filter (where h.status not in ('batal', 'belum_bayar')) as total_bayar_pembeli
from public.sales_order_header h
where h.tanggal_order is not null
group by 1, 2;

grant select on public.v_sales_harian to authenticated;

commit;
