// Uji sales-impor/core.js di Node: node sales-impor/test/run-tests.js [folder-fixture-teks]
// Tanpa argumen hanya uji data sintetis. Fixture berisi data asli klien: jangan di-commit.
// Fixture teks = hasil konversi xlsx ke teks ("## Sheet: nama" + baris ber-tab).
const fs = require('fs'), path = require('path');
const core = require(path.join(__dirname, '..', 'core.js'));

function sheetsFromText(txt) {
  const out = []; let cur = null;
  for (const line of txt.split('\n')) {
    const m = line.match(/^## Sheet: (.*)$/);
    if (m) { cur = { name: m[1].trim(), rows: [] }; out.push(cur); continue; }
    if (!cur) continue;
    cur.rows.push(line.replace(/\r$/, '').split('\t'));
  }
  // buang baris kosong pertama setelah judul sheet (artefak konversi teks)
  out.forEach(s => { if (s.rows.length && s.rows[0].join('') === '') s.rows.shift(); });
  return out;
}

let fail = 0;
function check(cond, msg) { console.log((cond ? 'OK   ' : 'GAGAL') + ' ' + msg); if (!cond) fail++; }

// --- 1. File penghasilan/settlement asli (versi teks terpotong) ---
const dir = process.argv[2];
const ringkas = [];
if (dir) {
  for (const f of fs.readdirSync(dir).sort()) {
    const sheets = sheetsFromText(fs.readFileSync(path.join(dir, f), 'utf8'));
    const res = core.parseFile(sheets, { dayFirst: true });
    const nama = f.replace(/^[0-9a-f]{8}-/, '').replace(/\.txt$/, '');
    if (res.error) { check(false, nama + ': ' + res.error); continue; }
    const sum = res.records.reduce((a, r) => a + r.jumlah_cair, 0);
    const tgl = res.records.map(r => core.ymd(r.tanggal_cair)).filter(Boolean).sort();
    const jenis = {}; res.records.forEach(r => jenis[r.jenis] = (jenis[r.jenis] || 0) + 1);
    const idRusak = res.records.filter(r => !/^[0-9A-Z]+$/.test(r.id_pesanan)).length;
    ringkas.push({ file: nama, type: res.type, sheet: res.sheets.length, baris: res.records.length,
      cair_awal: tgl[0], cair_akhir: tgl[tgl.length - 1], total_cair: sum, jenis: JSON.stringify(jenis),
      terpotong: res.truncatedWarning });
    check(res.records.length > 0 && idRusak === 0, `${nama}: ${res.type}, ${res.records.length} transaksi, ID utuh`);
    // impor dua kali -> tidak boleh ada baris baru di impor kedua
    const ex = {}, meta = { fileName: nama, now: new Date(2026, 11, 24) };
    const p1 = core.planUpsert(core.SETTLEMENT_COLUMNS, ex, res.records, meta);
    const p2 = core.planUpsert(core.SETTLEMENT_COLUMNS, ex, res.records, meta);
    check(p2.inserts.length === 0 && p2.updates.length === 0, `${nama}: impor ulang tidak menambah duplikat (${p1.inserts.length} baru, lalu 0)`);
  }
  console.table(ringkas);
}

// --- 2. Export pesanan (CONTOH SINTETIS dari referensi kolom Seller Center yang dikirim Rifky, 23 Des 2026) ---
const shopeeHdr = ['No. Pesanan','Status Pesanan','Alasan Pembatalan','Status Pembatalan/ Pengembalian','No. Resi','Opsi Pengiriman','Antar ke counter/ pick-up','Pesanan Harus Dikirimkan Sebelum (Menghindari keterlambatan)','Waktu Pengiriman Diatur','Waktu Pesanan Dibuat','Waktu Pembayaran Dilakukan','Metode Pembayaran','SKU Induk','Nama Produk','Nomor Referensi SKU','Nama Variasi','Harga Awal','Harga Setelah Diskon','Jumlah','Returned quantity','Total Harga Produk','Total Diskon','Diskon Dari Penjual','Diskon Dari Shopee','Berat Produk','Jumlah Produk di Pesan','Voucher Ditanggung Penjual','Voucher Ditanggung Shopee','Ongkos Kirim Dibayar oleh Pembeli','Total Pembayaran','Username (Pembeli)','Nama Penerima','No. Telepon','Alamat Pengiriman','Kota/Kabupaten','Provinsi','Waktu Pesanan Selesai'];
const S = (o) => shopeeHdr.map(h => o[h] !== undefined ? o[h] : '');
const shopeeHari1 = [shopeeHdr,
  S({'No. Pesanan':'261222AB12CD34','Status Pesanan':'Perlu Dikirim','Opsi Pengiriman':'Hemat Kargo-SPX Hemat','Waktu Pesanan Dibuat':'2026-12-22 09:15','Waktu Pembayaran Dilakukan':'2026-12-22 09:16','Metode Pembayaran':'COD (Bayar di Tempat)','SKU Induk':'BLS-Meira','Nama Produk':'Floral Id - Blouse Ruffle Polos Meira','Nomor Referensi SKU':'BLS-Meira-Pink Pas P','Nama Variasi':'Pink pastel poplin','Harga Awal':'250.000','Harga Setelah Diskon':'125.000','Jumlah':'1','Total Harga Produk':'125.000','Diskon Dari Penjual':'125.000','Diskon Dari Shopee':'5.000','Voucher Ditanggung Penjual':'10.000','Ongkos Kirim Dibayar oleh Pembeli':'12.000','Total Pembayaran':'416.800','Nama Penerima':'(dihapus)','Kota/Kabupaten':'KOTA BANDUNG','Provinsi':'JAWA BARAT'}),
  S({'No. Pesanan':'261222AB12CD34','Status Pesanan':'Perlu Dikirim','Opsi Pengiriman':'Hemat Kargo-SPX Hemat','Waktu Pesanan Dibuat':'2026-12-22 09:15','SKU Induk':'BLS-Dottie','Nama Produk':'Floral Id - Blouse Polkadot Dottie','Nomor Referensi SKU':'BLS-Dottie-Black Rayon','Nama Variasi':'Dottie - Black Rayon','Harga Setelah Diskon':'144.900','Jumlah':'2','Total Harga Produk':'289.800','Voucher Ditanggung Penjual':'10.000','Ongkos Kirim Dibayar oleh Pembeli':'12.000','Total Pembayaran':'416.800'}),
  S({'No. Pesanan':'261222EF56GH78','Status Pesanan':'Belum Bayar','Waktu Pesanan Dibuat':'2026-12-22 21:40','Nama Produk':'Floral Id - Blouse Parita','Nomor Referensi SKU':'BLS-Parita-Blue Linen','Nama Variasi':'Parita- Blue linen','Harga Setelah Diskon':'155.000','Jumlah':'1'})
];
const shopeeHari2 = [shopeeHdr,
  S({'No. Pesanan':'261222AB12CD34','Status Pesanan':'Sedang Dikirim','No. Resi':'SPXID000000000001','Opsi Pengiriman':'Hemat Kargo-SPX Hemat','Waktu Pengiriman Diatur':'2026-12-23 10:00','Waktu Pesanan Dibuat':'2026-12-22 09:15','Nama Produk':'Floral Id - Blouse Ruffle Polos Meira','Nomor Referensi SKU':'BLS-Meira-Pink Pas P','Nama Variasi':'Pink pastel poplin','Harga Setelah Diskon':'125.000','Jumlah':'1','Total Harga Produk':'125.000'}),
  S({'No. Pesanan':'261222AB12CD34','Status Pesanan':'Sedang Dikirim','No. Resi':'SPXID000000000001','Waktu Pesanan Dibuat':'2026-12-22 09:15','Nama Produk':'Floral Id - Blouse Polkadot Dottie','Nomor Referensi SKU':'BLS-Dottie-Black Rayon','Nama Variasi':'Dottie - Black Rayon','Harga Setelah Diskon':'144.900','Jumlah':'2','Total Harga Produk':'289.800'}),
  S({'No. Pesanan':'261222EF56GH78','Status Pesanan':'Batal','Alasan Pembatalan':'Dibatalkan otomatis oleh sistem','Waktu Pesanan Dibuat':'2026-12-22 21:40','Nama Produk':'Floral Id - Blouse Parita','Nomor Referensi SKU':'BLS-Parita-Blue Linen','Nama Variasi':'Parita- Blue linen','Harga Setelah Diskon':'155.000','Jumlah':'1'}),
  S({'No. Pesanan':'261223JK90LM12','Status Pesanan':'Perlu Dikirim','Waktu Pesanan Dibuat':'2026-12-23 08:05','Nama Produk':'Floral Id - Blouse Liana','Nomor Referensi SKU':'BLS-Liana-CocoaBrown','Nama Variasi':'Liana - Cocoa brown','Harga Setelah Diskon':'125.500','Jumlah':'1'})
];
const ttHdr = ['Order ID','Order Status','Order Substatus','Cancelation/Return Type','Normal or Pre-order','SKU ID','Seller SKU','Product Name','Variation','Quantity','Sku Quantity of return','SKU Unit Original Price','SKU Subtotal Before Discount','SKU Platform Discount','SKU Seller Discount','SKU Subtotal After Discount','Shipping Fee After Discount','Original Shipping Fee','Order Amount','Order Refund Amount','Created Time','Paid Time','RTS Time','Shipped Time','Delivered Time','Cancel Reason','Tracking ID','Delivery Option','Shipping Provider Name','Buyer Username','Recipient','Phone #','Province','Regency and City','Payment Method','Purchase Channel'];
const ttDesc = ttHdr.map(h => 'Keterangan kolom ' + h);   // TikTok menaruh baris keterangan di bawah header
const T = (o) => ttHdr.map(h => o[h] !== undefined ? o[h] : '');
const ttHari1 = [ttHdr, ttDesc,
  T({'Order ID':'580000000000000101','Order Status':'To ship','Order Substatus':'Awaiting shipment','SKU ID':'1720000000000000011','Seller SKU':'BLS-Jemima Cream','Product Name':'Floral Id - Blouse Polos Ruffle Jemima','Variation':'Jemima - Cream','Quantity':'1','SKU Unit Original Price':'300000','SKU Subtotal Before Discount':'300000','SKU Platform Discount':'20000','SKU Seller Discount':'139840','SKU Subtotal After Discount':'140160','Shipping Fee After Discount':'9000','Order Amount':'149160','Created Time':'12/22/2026 10:21:05 AM','Paid Time':'12/22/2026 10:21:30 AM','Shipping Provider Name':'J&T Express','Province':'Jawa Barat','Regency and City':'Kota Bogor','Payment Method':'COD'}),
  T({'Order ID':'580000000000000202','Order Status':'Unpaid','Seller SKU':'BLS-Black','Product Name':'Floral Id - Blouse Polos Ruffle Jemima','Variation':'Jemima - Black','Quantity':'1','SKU Unit Original Price':'300000','SKU Subtotal After Discount':'160160','Created Time':'12/22/2026 11:00:00 PM'})
];
const ttHari2 = [ttHdr, ttDesc,
  T({'Order ID':'580000000000000101','Order Status':'Shipped','Order Substatus':'In transit','SKU ID':'1720000000000000011','Seller SKU':'BLS-Jemima Cream','Product Name':'Floral Id - Blouse Polos Ruffle Jemima','Variation':'Jemima - Cream','Quantity':'1','SKU Unit Original Price':'300000','SKU Subtotal After Discount':'140160','Order Amount':'149160','Created Time':'12/22/2026 10:21:05 AM','Shipped Time':'12/23/2026 02:00:00 PM','Tracking ID':'JY0000000001','Shipping Provider Name':'J&T Express'}),
  T({'Order ID':'580000000000000202','Order Status':'Canceled','Cancel Reason':'Pembeli tidak membayar','Seller SKU':'BLS-Black','Product Name':'Floral Id - Blouse Polos Ruffle Jemima','Variation':'Jemima - Black','Quantity':'1','SKU Unit Original Price':'300000','SKU Subtotal After Discount':'160160','Created Time':'12/22/2026 11:00:00 PM'})
];

function simulasi(label, hari1, hari2, nBaris1, nBaris2) {
  const ex = {}, now = new Date(2026, 11, 23);
  const r1 = core.parseFile([{ name: 'Sheet1', rows: hari1 }], { dayFirst: true });
  check(!r1.error, `${label}: dikenali sebagai ${r1.type}`);
  const p1 = core.planUpsert(core.ORDER_COLUMNS, ex, r1.records, { fileName: 'hari1', now });
  // simpan ke "tabel" dan beri nomor baris
  let row = 2; Object.values(ex).forEach(v => v.row = row++);
  const r2 = core.parseFile([{ name: 'Sheet1', rows: hari2 }], { dayFirst: true });
  const p2 = core.planUpsert(core.ORDER_COLUMNS, ex, r2.records, { fileName: 'hari2', now });
  const p3 = core.planUpsert(core.ORDER_COLUMNS, ex, r2.records, { fileName: 'hari2-ulang', now });
  check(p1.inserts.length === nBaris1, `${label} hari 1: ${p1.inserts.length} baris baru`);
  check(p2.inserts.length === nBaris2 && p2.updates.length === nBaris1, `${label} hari 2: ${p2.inserts.length} baru, ${p2.updates.length} diperbarui (status/resi berubah), tidak ada duplikat`);
  check(p3.inserts.length === 0 && p3.updates.length === 0, `${label} file yang sama masuk dua kali: 0 baru, 0 update`);
  const cols = core.ORDER_COLUMNS;
  const tampil = Object.values(ex).map(v => {
    const o = {}; ['no_pesanan','status','no_resi','sku','qty','harga_satuan','tanggal_order'].forEach(c => o[c] = v.values[cols.indexOf(c)] instanceof Date ? core.ymd(v.values[cols.indexOf(c)]) : v.values[cols.indexOf(c)]);
    return o;
  });
  console.table(tampil);
  return { ex, r1, r2 };
}
const sp = simulasi('Shopee (sintetis)', shopeeHari1, shopeeHari2, 3, 1);
const tt = simulasi('TikTok (sintetis)', ttHari1, ttHari2, 2, 0);
check(sp.r1.records[0].kota === 'KOTA BANDUNG' && !('nama_penerima' in sp.r1.records[0]), 'Data pribadi pembeli (nama, telepon, alamat) tidak ikut disimpan');
check(core.ymd(tt.r1.records[0].tanggal_order) === '2026-12-22', 'Tanggal TikTok format AM/PM dibaca 22 Des');

// --- 3. Nilai order-level tidak terhitung dobel ---
const hSp = sp.r1.headers.find(h => h.no_pesanan === '261222AB12CD34');
const lineSum = sp.r1.records.filter(r => r.no_pesanan === '261222AB12CD34').reduce((a, r) => a + (r.total_pembayaran || 0), 0);
check(sp.r1.headers.length === 2 && hSp.jumlah_baris_sku === 2 && hSp.total_qty === 3, 'Shopee: 2 baris SKU diringkas jadi 1 baris pesanan (qty 3)');
check(hSp.total_pembayaran === 416800 && hSp.voucher_penjual === 10000 && hSp.ongkir_dibayar_pembeli === 12000 && lineSum === 0 && !core.ORDER_COLUMNS.includes('total_pembayaran'),
  'Shopee: Total Pembayaran 416.800 dicatat sekali per pesanan, bukan 833.600, dan tidak ada di order_line');
const hTt = tt.r1.headers.find(h => h.no_pesanan === '580000000000000101');
check(hTt.total_pembayaran === 149160 && hTt.ongkir_dibayar_pembeli === 9000, 'TikTok: Order Amount & ongkir masuk order_header sekali');
const l1 = tt.r1.records[0];
check(l1.diskon_platform === 20000 && l1.diskon_penjual === 139840 && l1.subtotal_awal === 300000 && l1.harga_awal === 300000, 'TikTok: diskon platform & penjual terpisah, gross = SKU Subtotal Before Discount');
const l2 = sp.r1.records[0];
check(l2.diskon_platform === 5000 && l2.subtotal_awal === 250000 && l2.sku_induk === 'BLS-Meira', 'Shopee: Diskon Dari Shopee terpisah, gross = Harga Awal x Jumlah');
// order_header diupsert juga tanpa duplikat
const exH = {}, nowH = new Date(2026, 11, 23);
const ph1 = core.planUpsert(core.ORDER_HEADER_COLUMNS, exH, sp.r1.headers, { fileName: 'h1', now: nowH });
let rr = 2; Object.values(exH).forEach(v => v.row = rr++);
const ph2 = core.planUpsert(core.ORDER_HEADER_COLUMNS, exH, sp.r2.headers, { fileName: 'h2', now: nowH });
const ph3 = core.planUpsert(core.ORDER_HEADER_COLUMNS, exH, sp.r2.headers, { fileName: 'h2', now: nowH });
const totalTetap = exH['shopee|261222AB12CD34'].values[core.ORDER_HEADER_COLUMNS.indexOf('total_pembayaran')];
check(ph1.inserts.length === 2 && ph2.inserts.length === 1 && ph2.updates.length === 2 && ph3.inserts.length + ph3.updates.length === 0 && totalTetap === 416800,
  'order_header: hari 2 memperbarui status, Total Pembayaran lama tidak hilang walau sel kosong, impor ulang 0 perubahan');

// --- 4. ID sebagai teks & deteksi marketplace dari header ---
check(l1.no_pesanan === '580000000000000101' && l1.sku_id === '1720000000000000011' && l1.key.indexOf('1720000000000000011') > 0, 'Order ID & SKU ID TikTok 18-19 digit tetap utuh sebagai teks, kunci memakai SKU ID');
check(core.toId('\t580000000000000101') === '580000000000000101', 'ID dengan tab di depan (export CSV TikTok) dibersihkan');
check(sp.r1.type === 'SHOPEE_ORDER' && tt.r1.type === 'TIKTOK_ORDER', 'Nama file diabaikan: marketplace dikenali dari header (sheet bernama "Sheet1")');
const acak = ttHari1.map(r => r.slice().reverse());
check(core.parseFile([{ name: 'data apa saja', rows: acak }]).type === 'TIKTOK_ORDER', 'Urutan kolom diacak tetap dikenali');
const campur = [shopeeHdr.concat(['Order ID','Seller SKU','SKU Unit Original Price','Order Status','Quantity','SKU Subtotal After Discount'])];
check(!!core.parseFile([{ name: 'x', rows: campur }]).error, 'Header campuran Shopee+TikTok ditolak, tidak disimpan');
const tanpaPenanda = [shopeeHdr.filter(h => h !== 'SKU Induk')];
check(!!core.parseFile([{ name: 'x', rows: tanpaPenanda }]).error, 'File tanpa kolom penanda (SKU Induk) tidak ditebak-tebak');
check(core.toNum('Rp 1.250.000') === 1250000 && core.toNum('-11.272') === -11272 && core.toNum('1,234.5') === 1234.5, 'Angka format Indonesia/Inggris terbaca benar');
check(core.normStatus('Selesai') === 'selesai' && core.normStatus('Perlu Dikirim') === 'perlu_dikirim' && core.normStatus('Completed') === 'selesai', 'Status dinormalkan');


// --- 5. Bentuk baris untuk Supabase ---
{
  const tanggal = new Date(2026, 5, 1, 9, 5, 7);
  const rows = core.untukDb(['key', 'tanggal_order', 'qty', 'no_resi', 'pertama_masuk', 'sumber_file'],
    [{ key: 'shopee|A|X||0', tanggal_order: tanggal, qty: 2, no_resi: '', pertama_masuk: tanggal, sumber_file: 'a.xlsx', _ord: {} }]);
  check(rows[0].tanggal_order === '2026-06-01 09:05:07', 'untukDb: tanggal jadi teks waktu lokal');
  check(rows[0].no_resi === null, 'untukDb: sel kosong jadi null (tidak menimpa nilai lama)');
  check(!('pertama_masuk' in rows[0]) && !('sumber_file' in rows[0]) && !('_ord' in rows[0]), 'untukDb: kolom waktu impor dan _ord tidak dikirim');
  const semua = core.untukDb(core.ORDER_COLUMNS, sp.r1.records);
  check(semua.length === sp.r1.records.length && semua.every(r => typeof r.key === 'string' && r.no_pesanan), 'untukDb: semua baris order punya key dan no_pesanan');
}

// Untuk uji SQL lokal: DUMP_DIR=/tmp/x node sales-impor/test/run-tests.js
if (process.env.DUMP_DIR) {
  const tulis = (n, cols, recs) => fs.writeFileSync(path.join(process.env.DUMP_DIR, n + '.json'), JSON.stringify(core.untukDb(cols, recs)));
  tulis('shopee1_line', core.ORDER_COLUMNS, sp.r1.records); tulis('shopee1_header', core.ORDER_HEADER_COLUMNS, sp.r1.headers);
  tulis('shopee2_line', core.ORDER_COLUMNS, sp.r2.records); tulis('shopee2_header', core.ORDER_HEADER_COLUMNS, sp.r2.headers);
  tulis('tiktok1_line', core.ORDER_COLUMNS, tt.r1.records); tulis('tiktok2_line', core.ORDER_COLUMNS, tt.r2.records);
  tulis('tiktok1_header', core.ORDER_HEADER_COLUMNS, tt.r1.headers);
}

console.log(fail ? `\n${fail} uji GAGAL` : '\nSemua uji lulus');
process.exit(fail ? 1 : 0);
