# Kode produk dan status resi (tahap 1 dan 2)

Halaman **Status Resi** membaca export Zavascan dan file Padanan kode produk, lalu menyimpannya ke Supabase.
Halaman ini **belum memotong stok**.

| File | Isi |
|---|---|
| `../mod-resi.js` | halaman portal |
| `zavascan.js` | pembaca file, dipakai di browser dan Node |
| `../supabase/migrations/20261224130000_produk_padanan_resi.sql` | tabel, hak akses, RPC, view |
| `test/` | uji dengan data palsu |

Repo ini publik. Jangan commit export asli, nomor resi asli, atau data pelanggan.

## Aturan yang dipakai

- Urutan kerja: resi dicetak, nomor resi muncul di marketplace, lalu data pesanan didownload. Pesanan perlu dikirim tanpa nomor resi berarti belum dicetak.
- Status gudang dibaca dari waktu tiap tahap, bukan dari status terakhir Zavascan. Retur yang akhirnya berstatus Selesai tetap terbaca retur.
- Unggah ulang memperbarui, tidak menggandakan. Sel kosong tidak menghapus waktu yang sudah tercatat.
- Kode produk per model dan warna. Ukuran hanya keterangan.
- ID SKU TikTok bisa dipakai ulang untuk produk lain, jadi kuncinya ID ditambah nama varian.

## Hak akses (`profiles.moduls`)

| Modul | Bisa |
|---|---|
| owner | semua |
| `gudang` atau `sales` | lihat dan unggah resi |
| `kodeproduk` | ubah kode induk dan padanan |

Daftar pesanan belum berangkat dan resi tanpa pesanan butuh modul `sales`. Tab-nya tampil untuk akun yang bisa membaca feed sales.
Sebelum memasang, pastikan pengguna tidak bisa mengubah `role` atau `moduls` miliknya sendiri. Query ceknya ada di `sales-impor/README.md`.

## Uji

```bash
node gudang/test/zavascan-test.js
```

Untuk SQL, di database Postgres lokal yang kosong (bukan Supabase):

```bash
psql -v ON_ERROR_STOP=1 -f gudang/test/siapkan-lokal.sql -f supabase/migrations/20261223120000_impor_sales_marketplace.sql -f supabase/migrations/20261224090000_rapikan_hak_view_sales.sql -f supabase/migrations/20261224130000_produk_padanan_resi.sql -f gudang/test/uji-sql.sql
```

Lalu uji perbaikan 26 Des di database yang sama:

```bash
psql -v ON_ERROR_STOP=1 -f supabase/migrations/20261226120000_perbaikan_unggahan_dan_resi.sql -f gudang/test/uji-perbaikan.sql
```

## File lama dan pesanan dobel

- Tiap baris membawa waktu file diunduh (`waktu_data`). Baris yang statusnya mundur, atau berasal dari file yang lebih tua, hanya mengisi kolom kosong. Jumlahnya tampil di kartu file.
- File yang dibuka lalu disimpan ulang, atau dikirim lewat chat, bisa terlihat lebih baru dari aslinya. Status mundur tetap tertahan, tapi status batal atau retur bisa tertimpa. Jadi unggah file langsung dari Seller Center.
- Kalau SKU atau nama listing berubah, baris yang sama dikenali lewat nama dan varian, lalu varian dan jumlah.

## Membatalkan perbaikan 26 Des

Tidak ada data yang terhapus selain dua kolom bantu (`waktu_data`, `resi_rapi`).

```sql
begin;
drop view if exists public.v_data_masuk;
drop function public.impor_sales_batch(text, jsonb, text), public.impor_resi_batch(jsonb, text), public.waktu_file(jsonb);
alter function public.impor_sales_batch_dasar(text, jsonb, text) rename to impor_sales_batch;
alter function public.impor_resi_batch_dasar(jsonb, text) rename to impor_resi_batch;
grant execute on function public.impor_sales_batch(text, jsonb, text), public.impor_resi_batch(jsonb, text) to authenticated;
create or replace view public.v_resi_tanpa_pesanan with (security_invoker = true) as
select r.platform, r.no_resi, r.status_gudang, r.waktu_scan
from public.resi r
join (select platform, min(tanggal_order) as dari, max(tanggal_order) as sampai from public.sales_order_line group by 1) m
  on m.platform = r.platform and coalesce(r.waktu_pesanan, r.waktu_scan) between m.dari and m.sampai
where not exists (select 1 from public.sales_order_line l where l.platform = r.platform and upper(btrim(l.no_resi)) = r.no_resi);
alter table public.sales_order_line drop column if exists waktu_data, drop column if exists resi_rapi;
alter table public.sales_order_header drop column if exists waktu_data;
alter table public.sales_settlement drop column if exists waktu_data;
alter table public.resi drop column if exists waktu_data;
commit;
```

## Membatalkan

Untuk menyembunyikan halamannya saja, kembalikan perubahan `index.html`. Tabel lama tidak bergantung pada tabel ini.
Perintah berikut menghapus tabel baru **beserta isinya**, jadi backup dulu:

```sql
begin;
drop view if exists public.v_resi_tanpa_pesanan, public.v_pesanan_belum_kirim_ringkas, public.v_pesanan_belum_kirim,
  public.v_padanan_ringkas, public.v_sku_belum_dipetakan, public.v_resi_status, public.v_resi_item;
drop function if exists public.impor_resi_batch(jsonb, text), public.simpan_produk_batch(jsonb),
  public.simpan_padanan_batch(jsonb), public.catat_impor_gudang(text, text, jsonb), public.kunci_sku(text, text, text);
drop table if exists public.resi_item, public.resi, public.padanan_sku, public.produk, public.gudang_import_log;
drop function if exists public.boleh_gudang(), public.boleh_kode_produk();
drop index if exists public.sales_order_line_resi_idx;
commit;
```
