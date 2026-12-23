# Unggah Marketplace (Shopee + TikTok Shop)

Halaman **Sales & Operasional → Unggah Marketplace** di portal menggantikan
copy-paste harian admin sales dari Seller Center ke database sales.

## Alur

1. Admin export dari Seller Center seperti biasa:
   - Shopee: Pesanan Saya → Semua → Ekspor (`Order.all.*.xlsx`)
   - TikTok Shop: Orders → Manage Orders → Export Orders (`All order-*.xlsx` / `.csv`)
   - Laporan Penghasilan Shopee dan laporan settlement TikTok juga bisa.
2. Buka portal, halaman Unggah Marketplace, taruh file-filenya.
3. Portal membaca file **di browser**, mengenali jenisnya dari nama kolom
   (bukan dari nama file), lalu menampilkan pratinjau: jumlah pesanan, baris
   SKU, rentang tanggal, nilai produk, status, dan peringatan kalau ada.
4. Klik **Simpan** → baris dikirim ke Supabase lewat RPC `impor_sales_batch`.

## Aturan data

| Tabel | Isi | Kunci |
|---|---|---|
| `sales_order_line` | 1 baris = 1 SKU dalam 1 pesanan | platform, no pesanan, SKU ID (TikTok) atau SKU, varian, urutan |
| `sales_order_header` | 1 baris = 1 pesanan. Ongkir, voucher, total bayar, refund disimpan sekali, tidak dijumlah dari baris SKU | platform, no pesanan |
| `sales_settlement` | dana cair per pesanan dari laporan penghasilan / settlement | platform, id pesanan, jenis, tanggal cair |
| `sales_import_log` | riwayat file yang diunggah | id |

- File yang sama diunggah dua kali = 0 perubahan.
- Export hari berikutnya memperbarui status/resi pesanan yang sama, tidak menambah baris.
- Sel kosong di file baru **tidak** menghapus isi lama (mis. resi atau total bayar).
- Order ID dan SKU ID disimpan sebagai teks (ID TikTok 18–19 digit).
- Nama, telepon, dan alamat lengkap pembeli tidak disimpan; hanya kota dan provinsi.

## Berkas

- `core.js` — logika mapping kolom, deteksi jenis file, normalisasi status, pembentukan baris (dipakai browser dan Node).
- `baca-file.js` — xlsx (lewat `vendor/exceljs.min.js`, ExcelJS 4.4.0, MIT) dan csv jadi array baris.
- `../mod-unggah-sales.js` — tampilan halaman.
- `../supabase/migrations/20261223120000_impor_sales_marketplace.sql` — tabel, RLS, RPC, view `v_sales_harian`.

## Sebelum dipakai

1. Cek asumsi di kepala file migration (`profiles.role`, `profiles.moduls` berisi `sales`).
2. Jalankan migration, idealnya dulu di branch/proyek Supabase uji.
3. Uji dengan **1 file export asli per marketplace** dari akun Floral.id. Logika
   pesanan sejauh ini baru diuji dengan data sintetis yang disusun dari
   referensi kolom Seller Center.

## Uji

```
node sales-impor/test/run-tests.js          # mapping, upsert, kunci, status
node sales-impor/test/baca-file-test.js     # baca xlsx/csv
```

`run-tests.js [folder]` juga bisa diberi folder fixture teks dari file asli.
Fixture berisi data klien: jangan di-commit ke repo ini (repo publik).
