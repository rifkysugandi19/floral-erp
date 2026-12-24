-- Floral.id · Dashboard sales membaca data hasil halaman Unggah Marketplace
--
-- File ini BELUM dijalankan di Supabase produksi. Jalankan hanya setelah
-- Rifky setuju. Cukup file ini saja: isinya sudah memuat perapian hak view
-- dari 20261224090000 (yang belum pernah dijalankan), jadi file itu tidak
-- perlu di-Run terpisah. Menjalankan keduanya pun aman.
--
-- Isi:
--   1. Perapian hak v_sales_harian (sama dengan 20261224090000):
--      hanya authenticated yang boleh SELECT.
--   2. Fungsi baca-saja sales_dashboard(p_dari, p_produk_dari) yang
--      merangkum sales_order_header + sales_order_line jadi satu jsonb kecil
--      untuk dashboard (harian per status, produk, SKU, antrian kirim, retur,
--      cakupan unggahan). Dashboard tidak perlu menarik puluhan ribu baris.
--
-- Fungsi ini security invoker: RLS tabel sales tetap berlaku, jadi orang
-- yang tidak lolos boleh_impor_sales() hanya mendapat daftar kosong.
-- Tidak membuat tabel, tidak mengubah data. Aman dijalankan ulang.

begin;

-- 1. perapian hak view (dari 20261224090000)
revoke all on public.v_sales_harian from public, anon, authenticated;
grant select on public.v_sales_harian to authenticated;

-- 2. rangkuman untuk dashboard
create or replace function public.sales_dashboard(p_dari date, p_produk_dari date default null)
returns jsonb
language sql stable security invoker
set search_path = public, pg_temp
as $$
with
h as (
  select * from public.sales_order_header
  where tanggal_order >= p_dari
),
-- baris SKU dari pesanan yang sah (bukan batal / belum bayar)
l as (
  select * from public.sales_order_line
  where tanggal_order >= p_dari
    and coalesce(status, '') not in ('batal', 'belum_bayar')
),
lp as (
  select * from l where tanggal_order >= coalesce(p_produk_dari, p_dari)
),
-- antrian kirim saat ini (semua tanggal) dan retur/refund sejak p_dari
a as (
  select * from public.sales_order_header
  where status = 'perlu_dikirim'
  order by tanggal_order
  limit 15000
),
r as (
  select * from h
  where status = 'retur' or (coalesce(refund, 0) > 0 and coalesce(status, '') <> 'batal')
  order by tanggal_order desc
  limit 12000
),
perlu as (
  select platform, no_pesanan from a
  union
  select platform, no_pesanan from r
),
-- ringkasan per pesanan dari baris SKU: resi, kurir, rincian barang
per_pesanan as (
  select x.platform, x.no_pesanan,
         max(nullif(x.no_resi, '')) as no_resi,
         max(coalesce(nullif(x.kurir, ''), nullif(x.opsi_pengiriman, ''))) as kurir,
         max(nullif(x.alasan_batal, '')) as alasan,
         max(nullif(x.status_asli, '')) as status_asli,
         count(*) as baris,
         sum(coalesce(x.qty, 0)) as qty,
         sum(coalesce(x.subtotal, 0)) as nilai,
         array_to_string((array_agg(coalesce(x.produk, '(kosong)') || ' ×' || coalesce(x.qty, 0)::bigint
                                    || ' @' || round(coalesce(x.harga_satuan, 0))::bigint
                                    order by x.produk))[1:12], ' | ') as rincian
  from public.sales_order_line x
  join perlu k on k.platform = x.platform and k.no_pesanan = x.no_pesanan
  group by x.platform, x.no_pesanan
)
select jsonb_build_object(
  'dibuat', to_char(now() at time zone 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI'),
  'dari', p_dari,
  'produk_dari', coalesce(p_produk_dari, p_dari),

  -- [tanggal, platform, status, pesanan, baris, qty, nilai, pesanan_refund, nilai_refund]
  'harian', (select coalesce(jsonb_agg(jsonb_build_array(t, platform, st, n, b, q, v, nr, vr) order by t, platform, st), '[]'::jsonb)
    from (select (tanggal_order)::date as t, platform, coalesce(status, 'lainnya') as st,
                 count(*) as n, sum(coalesce(jumlah_baris_sku, 0)) as b, sum(coalesce(total_qty, 0)) as q,
                 sum(coalesce(total_subtotal_sku, 0)) as v,
                 count(*) filter (where coalesce(refund, 0) > 0) as nr, sum(coalesce(refund, 0)) as vr
          from h group by 1, 2, 3) z),

  -- [bulan, platform, produk, qty, nilai]  (untuk kategori & musim produk)
  'produk_bulan', (select coalesce(jsonb_agg(jsonb_build_array(bl, platform, pr, q, v)), '[]'::jsonb)
    from (select to_char(tanggal_order, 'YYYY-MM') as bl, platform, coalesce(nullif(produk, ''), '(kosong)') as pr,
                 sum(coalesce(qty, 0)) as q, sum(coalesce(subtotal, 0)) as v
          from l group by 1, 2, 3) z),

  -- [platform, produk, baris, qty, nilai, qty_retur, nilai_retur]
  'produk', (select coalesce(jsonb_agg(jsonb_build_array(platform, pr, b, q, v, qr, vr)), '[]'::jsonb)
    from (select platform, coalesce(nullif(produk, ''), '(kosong)') as pr, count(*) as b,
                 sum(coalesce(qty, 0)) as q, sum(coalesce(subtotal, 0)) as v,
                 sum(case when status = 'retur' then coalesce(qty, 0) else coalesce(qty_retur, 0) end) as qr,
                 sum(case when status = 'retur' then coalesce(subtotal, 0) else 0 end) as vr
          from lp group by 1, 2) z),

  -- [platform, sku, qty, nilai]
  'sku', (select coalesce(jsonb_agg(jsonb_build_array(platform, sk, q, v)), '[]'::jsonb)
    from (select platform, coalesce(nullif(sku, ''), '(SKU kosong)') as sk,
                 sum(coalesce(qty, 0)) as q, sum(coalesce(subtotal, 0)) as v
          from lp group by 1, 2) z),

  -- antrian kirim saat ini: [platform, no, tgl_order, waktu_bayar, resi, kurir, baris, qty, nilai, rincian, status_terakhir_diperbarui]
  'antrian', (select coalesce(jsonb_agg(jsonb_build_array(a.platform, a.no_pesanan, (a.tanggal_order)::date,
                 to_char(a.waktu_bayar, 'YYYY-MM-DD HH24:MI'), p.no_resi, p.kurir, p.baris, p.qty, p.nilai, p.rincian,
                 to_char(a.terakhir_update at time zone 'Asia/Jakarta', 'YYYY-MM-DD'))
                 order by a.tanggal_order), '[]'::jsonb)
    from a
    left join per_pesanan p on p.platform = a.platform and p.no_pesanan = a.no_pesanan),

  -- retur & refund: [platform, no, tgl_order, resi, jenis, alasan, kurir, baris, qty, nilai, rincian]
  'retur', (select coalesce(jsonb_agg(jsonb_build_array(r.platform, r.no_pesanan, (r.tanggal_order)::date, p.no_resi,
                 case when r.status = 'retur' then 'retur' else 'refund' end,
                 coalesce(p.alasan, p.status_asli), p.kurir, p.baris, p.qty, p.nilai, p.rincian)
                 order by r.tanggal_order desc), '[]'::jsonb)
    from r
    left join per_pesanan p on p.platform = r.platform and p.no_pesanan = r.no_pesanan),

  -- cakupan data per platform: [platform, pesanan, tgl_pertama, tgl_terakhir, unggah_terakhir]
  'cakupan', (select coalesce(jsonb_agg(jsonb_build_array(platform, n, t0, t1, u)), '[]'::jsonb)
    from (select platform, count(*) as n, min(tanggal_order)::date as t0, max(tanggal_order)::date as t1,
                 to_char(max(terakhir_update) at time zone 'Asia/Jakarta', 'YYYY-MM-DD HH24:MI') as u
          from public.sales_order_header group by 1) z)
);
$$;

revoke all on function public.sales_dashboard(date, date) from public, anon;
grant execute on function public.sales_dashboard(date, date) to authenticated;

commit;
