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
