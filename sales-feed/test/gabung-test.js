// Uji sales-feed/gabung.js di Node: node sales-feed/test/gabung-test.js
// Semua data di sini PALSU. Jangan menambahkan data penjualan asli ke repo.
const path = require('path');
const G = require(path.join(__dirname, '..', 'gabung.js'));

let gagal = 0;
function cek(kond, pesan) { console.log((kond ? 'OK   ' : 'GAGAL') + ' ' + pesan); if (!kond) gagal++; }
function jml(feed, blok, metrik, pred) {
  return feed.filter(r => r[0] === blok && r[5] === metrik && (!pred || pred(r))).reduce((s, r) => s + Number(r[6]), 0);
}
const bulan = (ym, pl) => r => r[1] === ym && (!pl || r[2] === pl);

// --- feed lama palsu (bentuk sama dengan FEED_OPS) ---
const lama = {
  feed: [
    ['META', 'cutoff', '2026-12-15', '', '', 'teks', 0],
    ['META', 'orders', '', '', '', 'nilai', 30],
    ['BULAN', '2026-11', 'shopee', '', '', 'orders', 10], ['BULAN', '2026-11', 'shopee', '', '', 'gmv_rb', 1000],
    ['BULAN', '2026-11', 'shopee', '', '', 'antrian', 4], ['BULAN', '2026-11', 'shopee', '', '', 'antrian_perlu_kirim', 4],
    ['BULAN', '2026-12', 'shopee', '', '', 'orders', 6], ['BULAN', '2026-12', 'shopee', '', '', 'gmv_rb', 600],
    ['BULAN', '2026-12', 'shopee', '', '', 'cancel', 1],
    ['BULAN', '2026-12', 'tiktok', '', '', 'orders', 9], ['BULAN', '2026-12', 'tiktok', '', '', 'gmv_rb', 900],
    ['BULAN', '2026-12', 'whatsapp', '', '', 'orders', 5], ['BULAN', '2026-12', 'whatsapp', '', '', 'gmv_rb', 500],
    ['HARIAN', '2026-11-30', 'shopee', '', '', 'orders', 2], ['HARIAN', '2026-12-01', 'shopee', '', '', 'orders', 3],
    ['KATEGORI', 'Blouse', 'shopee', '2026-11', '', 'gmv_rb', 300], ['KATEGORI', 'Blouse', 'shopee', '2026-12', '', 'gmv_rb', 200],
    ['PRODUK', 'Produk Lama', 'shopee', '', '', 'gmv_rb', 1600], ['SKU', 'SKU-LAMA', 'shopee', '', '', 'qty', 16],
    ['PRODUK_TREN', 'Produk Lama', '2026-11', '', '', 'qty', 10], ['PRODUK_TREN', 'Produk Lama', '2026-12', '', '', 'qty', 6],
    ['AGING', '2026-11', 'shopee', '>30', 'perlu_kirim', 'orders', 4],
    ['KUALITAS', 'status_kosong', '', '', '', 'orders', 7]
  ],
  antrian: [
    ['L1', '2026-11-02', 'shopee', '', 'SPX', '(tidak valid)', '', 'tak_diketahui', 1, 1, 100000, ''],
    ['L2', '2026-12-10', 'whatsapp', '', '', '(tidak valid)', '', 'perlu_kirim', 1, 1, 90000, '']
  ],
  retur: [
    ['LR1', '2026-12-03', 'shopee', 'R', 'retur', 'x', '', 'SPX', 1, 1, 50000, ''],
    ['LR2', '2026-11-20', 'shopee', 'R', 'retur', 'x', '', 'SPX', 1, 1, 50000, '']
  ]
};

// --- hasil palsu fungsi SQL sales_dashboard ---
const dash = {
  dibuat: '2026-12-24 10:00', dari: '2026-12-01', produk_dari: '2026-12-16',
  harian: [
    ['2026-11-30', 'shopee', 'selesai', 9, 9, 9, 900000, 0, 0],          // sebelum cutover -> dibuang
    ['2026-12-01', 'shopee', 'selesai', 2, 3, 4, 300000, 0, 0],
    ['2026-12-01', 'shopee', 'batal', 1, 1, 1, 100000, 0, 0],
    ['2026-12-02', 'shopee', 'perlu_dikirim', 1, 1, 3, 90000, 0, 0],
    ['2026-12-02', 'shopee', 'retur', 1, 1, 1, 200000, 1, 200000],
    ['2026-12-03', 'shopee', 'belum_bayar', 4, 4, 4, 400000, 0, 0],
    ['2026-12-03', 'tiktok', 'selesai', 7, 7, 7, 700000, 0, 0]          // tiktok tanpa cutover -> dibuang
  ],
  produk_bulan: [['2026-12', 'shopee', 'Floral Id - Blouse Uji', 4, 300000], ['2026-11', 'shopee', 'Floral Id - Rok Uji', 1, 1]],
  produk: [['shopee', 'Floral Id - Blouse Uji', 3, 4, 300000, 1, 100000]],
  sku: [['shopee', 'BLS-UJI', 4, 300000]],
  antrian: [['shopee', 'S3', '2026-12-02', '2026-12-02 10:05', null, 'SPX Hemat', 1, 3, 90000, 'Hijab ×3 @30000', '2026-12-19'],
            ['tiktok', 'T9', '2026-12-20', '2026-12-20 10:00', null, 'J&T', 1, 1, 10000, '', '2026-12-24']],
  retur: [['shopee', 'S4', '2026-12-02', 'R4', 'retur', 'Ukuran', 'SPX', 1, 1, 200000, 'Dress ×1 @200000']],
  cakupan: [['shopee', 9, '2026-11-30', '2026-12-03', '2026-12-24 10:00'], ['tiktok', 1, '2026-12-03', '2026-12-03', '2026-12-24 10:00']],
  hariIni: '2026-12-24'
};

// 1. tanpa cutover: feed lama lewat apa adanya
let g = G.gabung(lama, dash, {});
cek(jml(g.feed, 'BULAN', 'orders') === 30 && g.antrian.length === 2 && g.retur.length === 2, 'tanpa cutover: angka sama dengan feed lama');

// 2. cutover Shopee Des 2026
g = G.gabung(lama, dash, { shopee: '2026-12' });
cek(jml(g.feed, 'BULAN', 'orders', bulan('2026-11', 'shopee')) === 10, 'Nov (sebelum cutover) tetap dari feed lama');
cek(jml(g.feed, 'BULAN', 'orders', bulan('2026-12', 'shopee')) === 4, 'Des Shopee = 2 selesai + 1 perlu dikirim + 1 retur (batal & belum bayar tidak dihitung)');
cek(jml(g.feed, 'BULAN', 'cancel', bulan('2026-12', 'shopee')) === 1, 'batal dihitung terpisah, tidak dobel dengan feed lama');
cek(Math.abs(jml(g.feed, 'BULAN', 'gmv_rb', bulan('2026-12', 'shopee')) - 590) < 0.01, 'nilai Des Shopee = 590 rb (ribuan rupiah)');
cek(jml(g.feed, 'BULAN', 'orders', bulan('2026-12', 'tiktok')) === 9, 'TikTok tanpa cutover tetap dari feed lama');
cek(jml(g.feed, 'BULAN', 'orders', bulan('2026-12', 'whatsapp')) === 5, 'WhatsApp tetap dari feed lama');
cek(jml(g.feed, 'BULAN', 'antrian', r => r[2] === 'shopee') === 1, 'antrian Shopee = keadaan sekarang dari unggahan (antrian lama Nov dibuang)');
cek(jml(g.feed, 'BULAN', 'overdue_nyata', r => r[2] === 'shopee') === 1, 'antrian bayar 2 Des sudah lewat batas 2 hari');
cek(!g.feed.some(r => r[0] === 'AGING' && r[2] === 'shopee'), 'umur antrian lama Shopee tidak dipakai lagi');
cek(jml(g.feed, 'HARIAN', 'orders', r => r[1] === '2026-11-30') === 2 && jml(g.feed, 'HARIAN', 'orders', r => r[1] === '2026-12-01') === 2,
  'harian: 30 Nov dari lama, 1 Des dari unggahan');
cek(jml(g.feed, 'KATEGORI', 'gmv_rb', r => r[3] === '2026-11') === 300 && jml(g.feed, 'KATEGORI', 'gmv_rb', r => r[3] === '2026-12') === 300,
  'kategori: Nov lama, Des dari unggahan (kategori ditebak dari nama produk)');
cek(jml(g.feed, 'PRODUK_TREN', 'qty', r => r[2] === '2026-12') === 4 && jml(g.feed, 'PRODUK_TREN', 'qty', r => r[2] === '2026-11') === 10,
  'musim produk: bulan cutover diganti unggahan');
cek(jml(g.feed, 'PRODUK', 'gmv_rb') === 1900, 'produk: lama + unggahan sesudah cutoff feed lama');
cek(g.feed.some(r => r[0] === 'META' && r[1] === 'cutoff' && r[2] === '2026-12-15'), 'cutoff: tetap tanggal terbaru (feed lama 15 Des > unggahan 3 Des)');
cek(g.feed.some(r => r[0] === 'META' && r[1] === 'orders' && r[6] === 28), 'pesanan terpantau: 30 lama − 6 Des Shopee lama + 4 unggahan = 28');
cek(g.antrian.length === 2 && g.antrian.some(r => r[0] === 'S3' && r[6] === 20) && !g.antrian.some(r => r[0] === 'L1'),
  'detail antrian: Shopee lama diganti, WhatsApp tetap, telat 20 hari (24 Des - 2 Des - 2)');
cek(g.retur.length === 2 && g.retur[0][0] === 'S4' && g.retur.some(r => r[0] === 'LR2') && !g.retur.some(r => r[0] === 'LR1'),
  'detail retur: Nov lama tetap, Des diganti unggahan');
cek(g.info.banding.length === 1 && g.info.banding[0].dari === '2026-12-01' && g.info.banding[0].sampai === '2026-12-03',
  'banding hanya pada tanggal yang dicakup keduanya (1–3 Des)');
cek(g.info.banding[0].lama.orders === 3 && g.info.banding[0].baru.orders === 4 && g.info.banding[0].baru.cancel === 1 && g.info.banding[0].baru.belum_bayar === 4,
  'banding: lama 3 pesanan (harian 1 Des), unggahan 4 + 1 batal + 4 belum bayar');
cek(JSON.stringify(g.info.hariKosong.shopee.kosong) === '[]' && g.info.hariKosong.shopee.jedaHari === 21, 'hari kosong & jeda unggahan terdeteksi');
cek(jml(g.feed, 'KUALITAS', 'orders') === 7, 'temuan kualitas feed lama tetap ada');

// 3. cutover untuk platform yang belum punya unggahan: dashboard tidak kosong
g = G.gabung(lama, Object.assign({}, dash, { cakupan: [['shopee', 9, '2026-11-30', '2026-12-03', '']] }), { tiktok: '2026-12' });
cek(jml(g.feed, 'BULAN', 'orders', bulan('2026-12', 'tiktok')) === 9 && g.info.menunggu[0] === 'tiktok', 'TikTok belum ada unggahan: tetap feed lama + diberi tanda');

// 4. tanggal cutover pertengahan bulan dibulatkan ke awal bulan
cek(G.normCutover({ shopee: '2026-12-16', tiktok: 'x' }).shopee === '2026-12-01' && !G.normCutover({ tiktok: 'x' }).tiktok, 'cutover dibulatkan ke awal bulan, isian salah diabaikan');
cek(G.produkDari({ shopee: '2026-12' }, lama.feed) === '2026-12-16', 'produk unggahan dihitung mulai sehari sesudah cutoff feed lama');
cek(G.produkDari({ shopee: '2027-01' }, lama.feed) === '2027-01-01', 'produk unggahan mulai cutover kalau feed lama sudah berhenti sebelumnya');

// 5. kategori sama dengan Apps Script lama
cek(G.kategori('Floral Id - Blouse Ruffle Polos Meira') === 'Blouse' && G.kategori('Pashmina Ceruty') === 'Hijab' && G.kategori('Rok Plisket') === 'Rok'
  && G.kategori('Kaos') === 'Kaos & Top' && G.kategori('Tas') === 'Lainnya', 'aturan kategori sama dengan feed lama');

console.log(gagal ? '\n' + gagal + ' uji GAGAL' : '\nSemua uji lulus');
process.exit(gagal ? 1 : 0);
