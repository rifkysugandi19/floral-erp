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

## Panduan harian admin sales

Ini pengganti copy-paste ke Database Order untuk Shopee dan TikTok.

1. **Tiap pagi, export dua file** dari Seller Center: Shopee (Pesanan Saya →
   Semua → Ekspor) dan TikTok Shop (Orders → Manage Orders → Export Orders).
2. **Rentang tanggal export: 30 hari terakhir**, bukan hanya kemarin. Status
   pesanan berubah sesudah hari order (dikirim, selesai, batal, retur), dan
   portal hanya tahu perubahan itu dari export yang mencakup tanggal ordernya.
   Pesanan yang sama tidak tercatat dua kali; yang berubah hanya statusnya.
3. Buka portal → Sales & Operasional → **Unggah Marketplace**, taruh kedua file,
   cek pratinjau (jumlah pesanan dan nilai kira-kira sama dengan Seller Center),
   lalu **Simpan**. Dashboard sales ikut diperbarui sesudah simpan.
4. Pakai file **.xlsx asli** dari Seller Center. Jangan dibuka lalu disimpan
   ulang di Excel/Sheets dulu, dan jangan disalin ke teks.
5. WhatsApp tidak punya export, jadi pesanan WhatsApp **tetap dicatat di
   Database Order** seperti sekarang sampai ada keputusan lain.

Kapan copy-paste Shopee/TikTok ke Database Order boleh berhenti: sesudah owner
memasang bulan pindah (lihat bagian berikut) dan angka di panel *Lama vs
unggahan* dianggap cocok. Sampai saat itu, copy-paste jalan terus supaya
dashboard tetap terisi.

## Dashboard sales membaca unggahan

Halaman Ringkasan, Penjualan, Antrian Kirim, Retur, Beban Harian, dan Kualitas
Data bisa membaca data unggahan untuk Shopee dan TikTok, mulai dari satu bulan
tertentu ("bulan pindah"). Bulan sebelumnya dan WhatsApp tetap dari Database
Order (feed Google Sheets).

- Diatur di `config.js`: `salesCutover: { shopee: "2026-12", tiktok: "2026-12" }`.
  Kosong = semua masih dari Database Order (keadaan sekarang).
- Coba dulu tanpa mengubah apa pun: buka portal dengan
  `?pratinjau_unggahan=2026-12` di belakang alamat. Hanya browser itu yang
  melihatnya; di halaman Kualitas Data ada panel *Sumber angka penjualan*
  berisi cakupan unggahan, hari tanpa data, dan perbandingan lama vs unggahan.
- Bulan pindah sebaiknya bulan yang **sudah diunggah lengkap dari tanggal 1**
  (export satu bulan penuh sekali, lalu harian). Kalau belum ada unggahan sama
  sekali untuk satu platform, dashboard otomatis tetap memakai Database Order.
- Butuh fungsi `sales_dashboard` (migration `20261224130000`). Kalau bulan pindah
  diisi tapi fungsinya belum dipasang, dashboard tetap memakai feed lama dan
  menampilkan peringatan.

Perubahan definisi untuk Shopee/TikTok sejak bulan pindah (rincian lengkap di
`sales-feed/PEMETAAN.md`):

- Pesanan dan nilai penjualan **tidak menghitung pesanan batal dan belum
  bayar**. Database Order lama ikut menghitung pesanan yang batal sesudah
  ditempel. Pembatalan tampil terpisah.
- Nilai = subtotal produk sesudah diskon (sama dengan kolom Harga Total untuk
  Shopee). Untuk TikTok, baris dengan qty lebih dari 1 di Database Order
  tercatat qty × subtotal baris, padahal subtotal baris TikTok sudah memuat qty;
  angka unggahan tidak menggandakannya.
- Antrian kirim = pesanan berstatus Perlu Dikirim di export terakhir. Telat =
  hari sejak bayar dikurangi batas kirim (`salesBatasKirimHari`, bawaan 2),
  karena export TikTok tidak memuat batas kirim.
- Retur dari status pengembalian di export dan kolom refund, bukan dari
  database retur per resi.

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
- Status dibakukan jadi `belum_bayar`, `perlu_dikirim`, `dikirim`, `selesai`, `retur`, `batal`.
  Shopee "Pesanan diterima, namun Pembeli masih dapat mengajukan pengembalian ..." dan
  TikTok "Dikirim / Terkirim" dihitung `selesai` (barang sudah sampai). `retur` hanya kalau
  kolom Status Pembatalan/ Pengembalian (Shopee) atau Cancelation/Return Type (TikTok) berisi pengembalian.

## Berkas

- `core.js` — logika mapping kolom, deteksi jenis file, normalisasi status, pembentukan baris (dipakai browser dan Node).
- `baca-file.js` — xlsx (lewat `vendor/exceljs.min.js`, ExcelJS 4.4.0, MIT) dan csv jadi array baris.
- `../mod-unggah-sales.js` — tampilan halaman.
- `../supabase/migrations/20261223120000_impor_sales_marketplace.sql` — tabel, RLS, RPC, view `v_sales_harian`.
- `../supabase/migrations/20261224090000_rapikan_hak_view_sales.sql` — merapikan hak akses view (hanya authenticated SELECT).
- `../supabase/migrations/20261224130000_dashboard_sales_dari_unggahan.sql` — fungsi baca-saja `sales_dashboard` untuk dashboard, plus perapian hak view yang sama dengan `20261224090000`.
- `../sales-feed/gabung.js` — menggabungkan feed Database Order dengan rangkuman unggahan per bulan pindah; `../sales-feed/PEMETAAN.md` — angka lama vs sumber baru.

## Sebelum dipakai

1. Jalankan cek baca-saja di bawah (SQL Editor Supabase). Semuanya hanya
   membaca, tidak mengubah apa pun.
2. Jalankan migration, idealnya dulu di branch/proyek Supabase uji.

Status produksi (24 Des 2026): migration `20261223120000` sudah dijalankan di
Supabase produksi dan terverifikasi (4 tabel dengan RLS, 4 policy baca,
3 fungsi security definer yang hanya bisa dipanggil `authenticated`,
view `v_sales_harian` security_invoker, tabel hanya SELECT untuk
`authenticated`). File `20261224090000` dan `20261224130000` belum dijalankan;
cukup jalankan `20261224130000` karena isinya sudah mencakup `20261224090000`.

Uji dengan export asli 15 Des 2026 (file tidak di-commit): Shopee 269 pesanan /
292 baris SKU dan TikTok 14 pesanan (file teks TikTok terpotong) cocok dengan
hitungan langsung dari file untuk jumlah pesanan, baris, qty, nilai produk,
total bayar, dan refund per status.

### Cek baca-saja sebelum migration

Hak simpan di halaman ini bergantung pada `profiles.role` dan `profiles.moduls`.
Kalau pengguna bisa mengubah dua kolom itu di barisnya sendiri, siapa pun yang
bisa login (termasuk akun Google baru, kalau pendaftaran terbuka) bisa memberi
dirinya akses. Itu juga berlaku untuk data portal yang sudah ada.

```sql
-- 1. Bentuk kolom: role dan moduls tipenya apa (text, text[], jsonb, enum)?
select column_name, data_type, udt_name
from information_schema.columns
where table_schema = 'public' and table_name = 'profiles'
order by ordinal_position;

-- 2. RLS profiles aktif?
select relrowsecurity, relforcerowsecurity
from pg_class where oid = 'public.profiles'::regclass;

-- 3. Policy profiles. Yang dicari: policy UPDATE/INSERT untuk authenticated
--    dengan using/with check seperti (id = auth.uid()) tanpa batas kolom.
select policyname, cmd, roles, qual, with_check
from pg_policies where schemaname = 'public' and tablename = 'profiles';

-- 4. Hak tabel dan kolom untuk anon/authenticated. Aman kalau UPDATE/INSERT
--    tidak mencakup kolom role dan moduls.
select grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public' and table_name = 'profiles'
  and grantee in ('anon', 'authenticated');
select grantee, privilege_type, column_name
from information_schema.column_privileges
where table_schema = 'public' and table_name = 'profiles'
  and grantee in ('anon', 'authenticated')
  and privilege_type in ('INSERT', 'UPDATE')
  and column_name in ('role', 'moduls');

-- 5. Trigger yang membuat/mengisi profiles saat akun baru dibuat
--    (nilai awal role/moduls untuk akun baru harus tanpa akses).
select tgrelid::regclass as tabel, tgname, pg_get_triggerdef(t.oid)
from pg_trigger t
where tgrelid in ('public.profiles'::regclass, 'auth.users'::regclass)
  and not tgisinternal;

-- 6. Siapa yang akan bisa menyimpan dan membaca data sales setelah migration.
select nama, email, role, moduls
from public.profiles
where role = 'owner' or coalesce(to_jsonb(moduls), '[]'::jsonb) ? 'sales';

-- 7. Nama yang akan dibuat migration belum dipakai.
select table_name from information_schema.tables
where table_schema = 'public'
  and table_name in ('sales_order_line', 'sales_order_header', 'sales_settlement',
                     'sales_import_log', 'v_sales_harian');
select routine_name from information_schema.routines
where routine_schema = 'public'
  and routine_name in ('boleh_impor_sales', 'impor_sales_batch', 'catat_impor_sales');
```

Hasil yang diharapkan: no. 3 dan 4 tidak memberi authenticated hak mengubah
`role`/`moduls`; no. 5 memberi akun baru role `pending` tanpa modul; no. 6
berisi hanya owner dan admin sales; no. 7 kosong. Kalau `moduls` ternyata teks
biasa (mis. `"sales,ops"`), `boleh_impor_sales()` perlu disesuaikan dulu.
Di dasbor Supabase, cek juga Authentication > Sign In / Providers: apakah
pendaftaran akun baru (termasuk lewat Google) dibuka untuk siapa saja.
3. Uji dengan **1 file export asli per marketplace** dari akun Floral.id. Logika
   pesanan sejauh ini baru diuji dengan data sintetis yang disusun dari
   referensi kolom Seller Center.

## Uji

```
node sales-impor/test/run-tests.js          # mapping, upsert, kunci, status
node sales-impor/test/baca-file-test.js     # baca xlsx/csv
node sales-feed/test/gabung-test.js         # gabungan feed lama + unggahan
```

`run-tests.js [folder]` juga bisa diberi folder fixture teks dari file asli.
Fixture berisi data klien: jangan di-commit ke repo ini (repo publik).
