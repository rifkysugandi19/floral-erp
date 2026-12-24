# Pemetaan angka dashboard sales: Database Order → Unggah Marketplace

Berlaku untuk Shopee dan TikTok sejak bulan pindah (`salesCutover` di
`config.js`). WhatsApp dan bulan sebelum bulan pindah tetap dari Database
Order lewat feed `FEED_OPS`. Penggabungannya ada di `gabung.js`, sumbernya
fungsi SQL `sales_dashboard` (migration `20261224130000`).

Status baku di tabel unggahan: `belum_bayar`, `perlu_dikirim`, `dikirim`,
`selesai`, `retur`, `batal`. "Pesanan sah" di bawah = bukan `batal` dan
bukan `belum_bayar`.

## Angka per bulan (blok BULAN)

| Angka di dashboard | Database Order (lama) | Unggahan (baru) | Catatan |
|---|---|---|---|
| Pesanan (`orders`) | no pesanan unik, semua baris yang ditempel | pesanan sah | **Berubah.** Lama ikut menghitung pesanan yang batal sesudah ditempel |
| Item (`items`) | jumlah baris | jumlah baris SKU pesanan sah | sama, minus pesanan batal |
| Nilai penjualan (`gmv_rb`) | jumlah kolom Harga Total | subtotal produk sesudah diskon, pesanan sah | Shopee: sama per pesanan. TikTok: lama = qty × subtotal baris (dobel untuk qty > 1) |
| Batal (`cancel`, `cancel_rb`) | dari status/kolom pengiriman | status `batal` di export terakhir | terpisah dari pesanan |
| Belum bayar | — | status `belum_bayar` | baru, tidak ikut nilai penjualan |
| Retur (`retur`, `retur_rb`) | database retur dicocokkan per resi, menimpa status | status `retur` di export | **Berubah sumber** |
| Refund (`refund`, `refund_rb`) | dari database retur | kolom refund di header pesanan (umumnya TikTok) | **Berubah sumber** |
| Terkirim / selesai (`sent`, `done`) | kolom status pengiriman | status `dikirim` / `selesai` | |
| Dana cair (`settle_rb`) | kolom settlement (sekarang 0) | belum dipakai | hanya bisa kalau laporan penghasilan/settlement ikut diunggah |

## Antrian kirim

| Angka | Lama | Baru | Catatan |
|---|---|---|---|
| Antrian | status pengiriman "belum dikirim" diisi admin | status `perlu_dikirim` di export terakhir | keadaan sekarang, tidak per bulan order |
| Kelas *kemungkinan sudah terkirim* (`done_tapi_belum`) | status marketplace done tapi pengiriman belum | **hilang** | tidak mungkin terjadi: status datang dari satu sumber |
| Kelas *status tak diketahui* | status `???`/kosong | **hilang** | |
| Deadline | kolom batas kirim (data terakhir rusak, terbaca 1900) | tanggal bayar + `salesBatasKirimHari` (bawaan 2) | export TikTok tidak memuat batas kirim; Shopee punya tapi tidak disimpan |
| Telat / lewat deadline (`overdue_nyata`) | deadline vs cutoff | hari sejak bayar − batas | **Berubah definisi** |
| Umur antrian (`AGING`) | dihitung | tidak dihitung | memang tidak ditampilkan di dashboard |
| Status basi | — | pesanan antrian yang belum diperbarui > 2 hari | baru; tanda export harian tidak mencakup tanggal ordernya |
| Rincian (`DETAIL_ANTRIAN`) | baris DB | baris unggahan: no, tgl, resi, kurir, item, qty, nilai, isi | |

## Retur

| Angka | Lama | Baru |
|---|---|---|
| Daftar retur (`DETAIL_RETUR`) | database retur per resi | pesanan berstatus `retur` atau ber-refund (bukan batal) |
| Jenis / action plan | kolom action plan di database retur | `retur` / `refund`; action plan tertulis "(dari status marketplace)" |
| Alasan | teks bebas database retur | alasan batal/pengembalian dari export |

## Penjualan produk

| Angka | Lama | Baru | Catatan |
|---|---|---|---|
| Kategori (`KATEGORI`) | aturan nama produk | aturan yang sama (`KAT_RULES`) | per bulan, bulan ≥ bulan pindah diganti |
| Produk & SKU teratas (`PRODUK`, `SKU`) | seluruh DB tanpa tanggal | lama + unggahan **sesudah cutoff feed lama** | tidak dobel selama copy-paste masih jalan |
| Musim per produk (`PRODUK_TREN`) | per produk per bulan, tanpa platform | bulan ≥ bulan pindah diganti unggahan | WhatsApp tidak masuk peta musim untuk bulan itu |
| Ekspedisi (`EKSPEDISI`) | dihitung | tidak | memang tidak ditampilkan |

## Beban harian dan kualitas data

| Angka | Lama | Baru |
|---|---|---|
| Pesanan per hari (`HARIAN`) | baris DB per tanggal | pesanan sah per tanggal order |
| Temuan kualitas (`KUALITAS`) | dari DB copy-paste | tetap dari DB lama (temuan itu soal copy-paste) |
| Pesanan terpantau (`META.orders`) | total DB | total lama − bulan yang digantikan + unggahan |
| Cutoff (`META.cutoff`) | tanggal terakhir DB | tanggal order terakhir yang ada, lama atau unggahan |

## Tidak ada padanan di unggahan

- WhatsApp: tetap Database Order.
- HPP, target, biaya marketplace: tidak ada di dashboard sales; biaya hanya dari laporan penghasilan/settlement.
- Kolom isian manual admin di Database Order (catatan, status pengiriman manual).
