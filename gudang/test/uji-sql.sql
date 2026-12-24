-- Uji perilaku RPC dan hak akses (data palsu). Lihat gudang/README.md.
\set ON_ERROR_STOP 1
create function pg_temp.harus(ok boolean, pesan text) returns void language plpgsql as
  $$ begin if ok is not true then raise exception 'GAGAL: %', pesan; end if; raise notice 'OK    %', pesan; end $$;
create function pg_temp.ditolak(q text, pola text, pesan text) returns void language plpgsql as
  $$ begin execute q; raise exception 'GAGAL (tidak ditolak): %', pesan;
  exception when others then if sqlerrm like 'GAGAL%' or sqlerrm !~ pola then raise exception 'GAGAL: % [%]', pesan, sqlerrm; end if; raise notice 'OK    %', pesan; end $$;
begin;
insert into sales_order_line (key, platform, no_pesanan, tanggal_order, status, no_resi, sku, produk, varian, qty) values
 ('1','tiktok','T1','2026-12-01','perlu_dikirim',null,'U-BLS','U','Black',1),
 ('2','tiktok','T2','2026-12-01','perlu_dikirim','uj-po','U-BLS','U','Black',2),
 ('3','tiktok','T3','2026-12-01','perlu_dikirim','UJ-LAIN','U-LAIN','U','X',1),
 ('4','tiktok','T4','2026-12-05','perlu_dikirim','UJ-1','U-LAIN','U','X',1);
set local role authenticated;

set local uji.uid = '00000000-0000-0000-0000-000000000003';
select pg_temp.ditolak($$select impor_resi_batch('[]','f')$$, 'tidak punya akses', 'staf lain tidak bisa unggah resi');
select pg_temp.ditolak($$select simpan_produk_batch('[]')$$, 'tidak punya akses', 'staf lain tidak bisa ubah kode produk');
set local uji.uid = '';
select pg_temp.ditolak($$select impor_resi_batch('[]','f')$$, 'tidak punya akses', 'tanpa login ditolak');

set local uji.uid = '00000000-0000-0000-0000-000000000002';
select pg_temp.ditolak($$select simpan_padanan_batch('[]')$$, 'tidak punya akses', 'gudang tidak bisa ubah padanan');
select pg_temp.ditolak($$insert into resi(platform,no_resi) values('shopee','X')$$, 'permission denied', 'tulis langsung ke tabel ditolak');
select impor_resi_batch('[{"platform":"tiktok","no_resi":"uj-1","waktu_scan":"2026-12-05 08:00:00","items":[{"sku":"U-BLS","nama":"U","varian":"Black","jumlah":1},{"sku":"u-bls ","nama":"U","varian":"Black","jumlah":1},{"sku":"U-X","nama":"U","varian":"X","jumlah":1}]}]', 'f1');
select pg_temp.harus((select status_gudang from resi where no_resi='UJ-1') = 'discan', 'resi discan');
select pg_temp.harus((select count(*)=2 and sum(jumlah)=3 from resi_item where no_resi='UJ-1'), 'SKU sama dalam satu paket dijumlah');
select impor_resi_batch('[{"platform":"tiktok","no_resi":"UJ-1","waktu_kirim":"2026-12-06 08:00:00","items":[{"sku":"U-BLS","nama":"U","varian":"Black","jumlah":2}]}]', 'f2');
select pg_temp.harus((select status_gudang='dikirim' and waktu_scan is not null from resi where no_resi='UJ-1'), 'sel kosong tidak menghapus waktu scan');
select pg_temp.harus((select count(*)=1 and sum(jumlah)=2 from resi_item where no_resi='UJ-1'), 'isi paket mengikuti file terbaru');
select impor_resi_batch('[{"platform":"tiktok","no_resi":"UJ-1","waktu_selesai":"2026-12-09 08:00:00","waktu_retur":"2026-12-10 08:00:00","items":[]}]', 'f3');
select pg_temp.harus((select status_gudang='retur_di_jalan' from resi where no_resi='UJ-1') and (select count(*)=1 from resi_item where no_resi='UJ-1'), 'retur terbaca walau selesai; isi lama tetap');
select pg_temp.ditolak($$select impor_resi_batch('[{"platform":"shopee","no_resi":"A"},{"platform":"shopee","no_resi":"a"}]','f')$$, 'dua kali', 'resi ganda ditolak');
select pg_temp.ditolak($$select impor_resi_batch('[{"platform":"lazada","no_resi":"A"}]','f')$$, 'check constraint', 'marketplace lain ditolak');
select pg_temp.harus((select count(*)=0 from v_pesanan_belum_kirim), 'tanpa modul sales, pesanan tidak terlihat');

set local uji.uid = '00000000-0000-0000-0000-000000000001';
select simpan_produk_batch('[{"kode_induk":"UJI-BLACK","model":"Uji","warna":"Black","po":true,"lead_time_hari":14}]');
select simpan_produk_batch('[{"kode_induk":"UJI-BLACK","model":"Uji","warna":"Black","po":null}]');
select pg_temp.harus((select po and lead_time_hari=14 from produk where kode_induk='UJI-BLACK'), 'kolom PO kosong tidak menghapus isi lama');
select simpan_padanan_batch('[{"sku":"U-BLS","nama":"U","varian":"Black","kode_induk":"UJI-BLACK"}]');
select pg_temp.harus((select kode_induk='UJI-BLACK' from v_resi_item where no_resi='UJ-1'), 'resi lama langsung terbaca setelah padanan diisi');
select pg_temp.ditolak($$select simpan_padanan_batch('[{"sku":"Q","kode_induk":"TIDAK-ADA"}]')$$, 'belum terdaftar', 'kode tak terdaftar ditolak');
select pg_temp.ditolak($$select simpan_padanan_batch('[{"sku":"Q","kode_induk":"UJI-BLACK"},{"sku":"q","kode_induk":null,"alasan":"x"}]')$$, 'dua kode induk', 'satu ejaan ke dua kode ditolak');
select pg_temp.ditolak($$select simpan_padanan_batch('[{"sku":"Q"}]')$$, 'check constraint', 'tanpa kode harus ada alasan');
select pg_temp.harus((select string_agg(no_pesanan||':'||keadaan, ',' order by no_pesanan)='T1:belum_dicetak,T2:menunggu_po,T3:belum_discan' from v_pesanan_belum_kirim where no_pesanan ~ '^T[1-4]$'), 'dicetak/belum, PO, dan yang sudah discan dibedakan');
select pg_temp.harus((select batas_kirim='2026-12-15' from v_pesanan_belum_kirim where no_pesanan='T2'), 'batas kirim PO = tanggal pesanan + 14 hari');
rollback;
