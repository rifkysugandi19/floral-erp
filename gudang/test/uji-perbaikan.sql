-- Uji migration 20261226120000 (data palsu). Lihat gudang/README.md.
\set ON_ERROR_STOP 1
create function pg_temp.harus(ok boolean, pesan text) returns void language plpgsql as
  $$ begin if ok is not true then raise exception 'GAGAL: %', pesan; end if; raise notice 'OK    %', pesan; end $$;
create function pg_temp.brs(kunci text, sku text, produk text, varian text, status text, waktu text, qty int default 1) returns jsonb language sql as
  $$ select jsonb_build_object('key', 'shopee|U1|'||kunci, 'platform', 'shopee', 'no_pesanan', 'U1', 'sku', sku, 'produk', produk,
       'varian', varian, 'status', status, 'status_asli', status, 'qty', qty, 'waktu_data', waktu) $$;
create function pg_temp.simpan(variadic b jsonb[]) returns jsonb language sql as
  $$ select impor_sales_batch('sales_order_line', to_jsonb(b), 'uji.xlsx') $$;
begin;
set local role authenticated;
set local uji.uid = '00000000-0000-0000-0000-000000000003';
do $$ begin perform impor_sales_batch('sales_order_line', '[]', 'f'); raise exception 'GAGAL'; exception when others then
  if sqlerrm !~ 'tidak punya akses' then raise; end if; raise notice 'OK    staf lain ditolak'; end $$;
do $$ begin perform impor_resi_batch_dasar('[]', 'f'); raise exception 'GAGAL'; exception when insufficient_privilege then
  raise notice 'OK    fungsi dasar tidak bisa dipanggil langsung'; end $$;
set local uji.uid = '00000000-0000-0000-0000-000000000001';

-- SKU kosong lalu diisi; listing berganti nama; dua varian di pesanan yang sama
select pg_temp.simpan(pg_temp.brs('Baju A|Merah|1', null, 'Baju A', 'Merah', 'perlu_dikirim', '2026-12-10T01:00Z'),
                      pg_temp.brs('Baju A|Biru|1', null, 'Baju A', 'Biru', 'perlu_dikirim', '2026-12-10T01:00Z', 2));
select pg_temp.simpan(pg_temp.brs('A-MRH|Merah|1', 'A-MRH', 'Baju A', 'Merah', 'dikirim', '2026-12-11T01:00Z'),
                      pg_temp.brs('A-BRU|Biru|1', 'A-BRU', 'Baju A PROMO', 'Biru', 'dikirim', '2026-12-11T01:00Z', 2));
select pg_temp.harus((select count(*) = 2 and sum(qty) = 3 and bool_and(status = 'dikirim')
  and string_agg(sku, ',' order by sku) = 'A-BRU,A-MRH' from sales_order_line where no_pesanan = 'U1'), 'SKU atau nama berubah tidak menggandakan baris');
select pg_temp.harus((select count(*) = 2 and count(*) filter (where pg_temp.simpan(pg_temp.brs('A-MRH|Merah|1', 'A-MRH', 'Baju A', 'Merah', 'dikirim', '2026-12-11T01:00Z'),
  pg_temp.brs('A-BRU|Biru|1', 'A-BRU', 'Baju A PROMO', 'Biru', 'dikirim', '2026-12-11T01:00Z', 2))->>'tetap' = '2') = 2 from sales_order_line where no_pesanan = 'U1'), 'file yang sama lagi: tidak ada perubahan');
-- barang yang memang baru tetap masuk sebagai baris baru
select pg_temp.simpan(pg_temp.brs('A-MRH|Merah|1', 'A-MRH', 'Baju A', 'Merah', 'dikirim', '2026-12-11T01:00Z'),
  pg_temp.brs('A-BRU|Biru|1', 'A-BRU', 'Baju A PROMO', 'Biru', 'dikirim', '2026-12-11T01:00Z', 2),
  pg_temp.brs('B-HTM|Hitam|1', 'B-HTM', 'Baju B', 'Hitam', 'dikirim', '2026-12-11T01:00Z'));
select pg_temp.harus((select count(*) = 3 from sales_order_line where no_pesanan = 'U1'), 'barang lain di pesanan yang sama tidak ikut dipasangkan');

-- file lama sesudah file baru
select pg_temp.harus((pg_temp.simpan(pg_temp.brs('B-HTM|Hitam|1', 'B-HTM', 'Baju B', 'Hitam', 'perlu_dikirim', '2026-12-20T01:00Z'))->>'dilewati') = '1', 'status mundur dilaporkan dilewati');
select pg_temp.harus((select status = 'dikirim' from sales_order_line where sku = 'B-HTM'), 'status mundur tidak menimpa, walau file terlihat lebih baru');
select pg_temp.simpan(pg_temp.brs('B-HTM|Hitam|1', 'B-HTM', 'Baju B', 'Hitam', 'batal', '2026-12-21T01:00Z'));
select pg_temp.simpan(pg_temp.brs('B-HTM|Hitam|1', 'B-HTM', 'Baju B', 'Hitam', 'selesai', '2026-12-15T01:00Z') || '{"kota":"Bandung"}');
select pg_temp.harus((select status = 'batal' and kota = 'Bandung' from sales_order_line where sku = 'B-HTM'), 'file lebih lama tidak membatalkan status batal, tapi mengisi kolom kosong');
select pg_temp.simpan(pg_temp.brs('B-HTM|Hitam|1', 'B-HTM', 'Baju B', 'Hitam', 'dikirim', '2026-12-22T01:00Z'));
select pg_temp.harus((select status = 'dikirim' from sales_order_line where sku = 'B-HTM'), 'file lebih baru boleh mengubah batal (pembatalan ditolak)');
select pg_temp.simpan(pg_temp.brs('B-HTM|Hitam|1', 'B-HTM', 'Baju B', 'Hitam', 'selesai', null));
select pg_temp.harus((select status = 'selesai' from sales_order_line where sku = 'B-HTM'), 'web lama tanpa waktu file tetap bisa menyimpan');
select pg_temp.harus((select waktu_data = '2026-12-22T01:00Z' from sales_order_line where sku = 'B-HTM'), 'tanpa waktu file, catatan waktu tidak ikut maju');
select impor_sales_batch('sales_order_header', '[{"key":"shopee|U1","platform":"shopee","no_pesanan":"U1","status":"selesai","total_qty":4}]', 'f');
select impor_sales_batch('sales_order_header', '[{"key":"shopee|U1","platform":"shopee","no_pesanan":"U1","status":"dikirim","total_qty":9}]', 'f');
select pg_temp.harus((select status = 'selesai' and total_qty = 4 from sales_order_header where no_pesanan = 'U1'), 'pesanan (header) juga tidak mundur');
select impor_sales_batch('sales_settlement', '[{"key":"shopee|U1|Order|x","platform":"shopee","id_pesanan":"U1","jumlah_cair":100,"waktu_data":"2026-12-10T00:00Z"}]', 'f');
select impor_sales_batch('sales_settlement', '[{"key":"shopee|U1|Order|x","platform":"shopee","id_pesanan":"U1","jumlah_cair":50,"waktu_data":"2026-12-09T00:00Z"}]', 'f');
select pg_temp.harus((select jumlah_cair = 100 from sales_settlement where id_pesanan = 'U1'), 'dana cair tidak ditimpa file lama');

-- resi
select impor_resi_batch('[{"platform":"shopee","no_resi":"up-1","status_zavascan":"Dikirim","waktu_scan":"2026-12-05 08:00","waktu_kirim":"2026-12-06 08:00","waktu_data":"2026-12-07T00:00Z","items":[{"sku":"S1","jumlah":2}]}]', 'baru');
select impor_resi_batch('[{"platform":"shopee","no_resi":"UP-1","status_zavascan":"Scan","waktu_scan":"2026-12-05 08:00","waktu_data":"2026-12-08T00:00Z","items":[{"sku":"S0","jumlah":9}]}]', 'lama');
select pg_temp.harus((select status_zavascan = 'Dikirim' and status_gudang = 'dikirim' from resi where no_resi = 'UP-1')
  and (select count(*) = 1 and sum(jumlah) = 2 from resi_item where no_resi = 'UP-1'), 'resi dari file lama tidak menimpa status dan isi');
select impor_resi_batch('[{"platform":"shopee","no_resi":"UP-1","status_zavascan":"Selesai","waktu_scan":"2026-12-05 08:00","waktu_kirim":"2026-12-06 08:00","waktu_selesai":"2026-12-09 08:00","items":[{"sku":"S1","jumlah":3}]}]', 'baru');
select pg_temp.harus((select status_zavascan = 'Selesai' from resi where no_resi = 'UP-1') and (select sum(jumlah) = 3 from resi_item where no_resi = 'UP-1'), 'resi yang maju tetap diperbarui');

select pg_temp.harus((select count(*) = 3 from v_data_masuk), 'v_data_masuk berisi tiga sumber');
rollback;
