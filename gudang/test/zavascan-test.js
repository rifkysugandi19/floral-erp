// Uji pembaca Zavascan dan kode produk (data palsu): node gudang/test/zavascan-test.js
process.env.TZ = 'Asia/Jakarta';
const path = require('path');
const G = require(path.join(__dirname, '..', 'zavascan.js'));
let fail = 0;
const check = (c, m) => { console.log((c ? 'OK   ' : 'GAGAL') + ' ' + m); if (!c) fail++; };
const galat = (f, re, m) => { let e = ''; try { f(); } catch (x) { e = x.message; } check(re.test(e), m + ' -> ' + (e || 'tidak ada galat')); };

const H = Array(36).fill('');
const JUDUL = { 0: 'No Resi', 1: 'Marketplace', 2: 'Nama Toko', 3: 'Kurir', 4: 'Status Terakhir', 5: 'Detail Produk', 9: 'New Order', 11: 'Scan Resi', 14: 'Scan Packing',
  17: 'Shipping', 19: 'Delivered', 21: 'Completed', 23: 'Retur Transit', 25: 'Scan Retur', 28: 'Cancel Transit', 30: 'Scan Dibatalkan' };
Object.keys(JUDUL).forEach(k => { H[k] = JUDUL[k]; });
const H2 = Array(36).fill(''); ['SKU', 'Nama', 'Variasi', 'Jumlah'].forEach((v, i) => { H2[5 + i] = v; });
const b = o => { const r = Array(36).fill(''); Object.keys(o).forEach(k => { r[k] = o[k]; }); return r; };
const file = rows => [{ name: 'Audit', rows: [H, H2].concat(rows) }];
const r1 = b({ 0: 'jx001', 1: 'TikTok Shop', 4: 'Shipping', 5: 'BLS-A Black', 6: 'Blouse A', 7: 'Black', 8: '1', 11: '2026-12-01', 12: '08:05:09', 14: '2026-12-01', 15: '9:00', 17: '2026-12-02', 18: '10:00:00' });
const r1b = b({ 5: '', 6: 'Blouse Promo', 7: 'A 01', 8: 2 });
const r2 = b({ 0: 'SPX002', 1: 'Shopee', 4: 'Scan Resi', 5: 'BLS-B', 6: 'B', 7: 'Cream', 8: '1', 11: '2026-12-01', 12: '-' });

let h = G.baca(file([r1, r1b, r2]));
check(h.jenis === 'ZAVASCAN' && h.resi.length === 2, 'Dua resi, baris lanjutan digabung');
check(h.resi[0].no_resi === 'JX001' && h.resi[0].items.length === 2 && h.resi[0].items[1].jumlah === 2, 'Resi huruf besar, dua isi');
check(h.resi[0].waktu_scan === '2026-12-01 08:05:09' && h.resi[0].waktu_packing === '2026-12-01 09:00:00', 'Tanggal dan jam digabung');
check(h.resi[0].waktu_retur === null && h.resi[1].waktu_scan === '2026-12-01 00:00:00', 'Tahap kosong = null, jam kosong = 00:00');
const gabung = r1b.slice(); gabung[0] = 'jx001'; gabung[1] = 'TikTok Shop';
check(JSON.stringify(G.baca(file([r1, gabung, r2]))) === JSON.stringify(h), 'Sel gabungan yang mengulang nomor resi terbaca sama');
galat(() => G.baca(file([r1, r2, r1])), /dua kali/, 'Resi ganda ditolak');
galat(() => G.baca(file([b({ 0: 'X', 1: 'Lazada' })])), /Marketplace tidak dikenal/, 'Marketplace baru ditolak');
galat(() => G.baca(file([b({ 0: 'X', 1: 'Shopee', 5: 'A', 8: '0' })])), /Jumlah tidak valid/, 'Jumlah 0 ditolak');
galat(() => G.baca(file([b({ 0: 'X', 1: 'Shopee', 11: '01/12/2026' })])), /Tanggal tidak dikenal/, 'Format tanggal lain ditolak');
galat(() => G.baca(file([b({ 0: 'X', 1: 'TikTok Shop', 5: 1720000000000000000, 8: '1' })])), /digitnya rusak/, 'SKU ID yang jadi angka ditolak');
const Hx = H.slice(); Hx[17] = 'Dikirim';
galat(() => G.baca([{ name: 'A', rows: [Hx, H2, r1] }]), /Kolom tidak ditemukan: Shipping/, 'Kolom berganti nama ditolak');
galat(() => G.baca([{ name: 'A', rows: [['a']] }]), /tidak dikenali/, 'File lain ditolak');

const K = ['Kode induk', 'Model', 'Warna', 'Kategori', 'PO', 'Lead time (hari)'];
const P = ['SKU di Zavascan', 'Varian di pesanan', 'Nama produk di marketplace', 'Kode induk usulan', 'Koreksi (isi kalau salah)', 'Ukuran'];
const V = ['Nama varian di marketplace', 'Nama produk di marketplace', 'Kode induk (isi di sini)', 'ID SKU TikTok'];
const kode = (p, v) => [{ name: 'Kode Induk', rows: [['judul'], [], [], K, ['A-BLACK', 'A', 'Black', 'Blouse', 'Ya', '14'], ['B', 'B', '-', '', '', '']] },
  { name: 'Padanan Zavascan', rows: [P].concat(p) }, { name: 'Isi Varian Bernomor', rows: [V].concat(v) }];
h = G.baca(kode([['BLS-A Black', '(kosong)', 'Blouse A', 'B', 'A-BLACK', ''], ['(kosong)', 'X', 'N', 'B', '', 'Besar']],
  [['A 01', 'Promo', 'A-BLACK', '1720000000000000725, 1720000000000000726'], ['A 02', 'Promo', '', '1720000000000000727']]));
check(h.produk.length === 2 && h.produk[0].po === true && h.produk[0].lead_time_hari === 14 && h.produk[1].po === null && h.produk[1].warna === null, 'Kode induk, PO, lead time terbaca');
check(h.padanan.length === 4 && h.padanan[0].kode_induk === 'A-BLACK' && h.padanan[1].sku === '' && h.padanan[3].sku === '1720000000000000726', 'Koreksi menang atas usulan; dua ID jadi dua padanan');
check(/1 varian bernomor belum/.test(h.peringatan[0]), 'Varian kosong dilaporkan');
galat(() => G.baca(kode([['S', 'V', 'N', 'C-RED', '', '']], [])), /C-RED belum ada/, 'Kode yang tidak terdaftar ditolak');
console.log(fail ? `\n${fail} uji GAGAL` : '\nSemua uji lulus'); process.exit(fail ? 1 : 0);
