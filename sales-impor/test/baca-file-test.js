// Uji pembacaan file xlsx/csv: node sales-impor/test/baca-file-test.js
// Membuat xlsx sintetis dengan ExcelJS yang sama dengan yang dipakai portal
// (vendor/exceljs.min.js), membacanya lagi, lalu memberi hasilnya ke core.js.
process.env.TZ = 'Asia/Jakarta';
const path = require('path');
const ExcelJS = require(path.join(__dirname, '..', '..', 'vendor', 'exceljs.min.js'));
const core = require(path.join(__dirname, '..', 'core.js'));
const baca = require(path.join(__dirname, '..', 'baca-file.js'));

let fail = 0;
function check(cond, msg) { console.log((cond ? 'OK   ' : 'GAGAL') + ' ' + msg); if (!cond) fail++; }
const jam = (y, m, d, h, mi) => new Date(Date.UTC(y, m - 1, d, h, mi));   // jam dinding di sel

// Zip tanpa kompresi, cukup untuk membuat xlsx kecil dengan XML yang ditulis sendiri.
function crc32(b) { let c = ~0; for (const x of b) { c ^= x; for (let i = 0; i < 8; i++) c = (c >>> 1) ^ (c & 1 ? 0xEDB88320 : 0); } return ~c >>> 0; }
function zipPolos(berkas) {
  const isi = [], pusat = []; let letak = 0;
  Object.keys(berkas).forEach(nama => {
    const n = Buffer.from(nama), d = Buffer.from(berkas[nama]), u = Buffer.alloc(26);
    u.writeUInt16LE(20, 0); u.writeUInt32LE(crc32(d), 10); u.writeUInt32LE(d.length, 14); u.writeUInt32LE(d.length, 18); u.writeUInt16LE(n.length, 22);
    const ekor = Buffer.alloc(14); ekor.writeUInt32LE(letak, 10);
    const lokal = Buffer.concat([Buffer.from('PK\x03\x04'), u, n, d]);
    pusat.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x00'), u, ekor, n]));
    isi.push(lokal); letak += lokal.length;
  });
  const p = Buffer.concat(pusat), akhir = Buffer.alloc(18);
  akhir.writeUInt16LE(pusat.length, 4); akhir.writeUInt16LE(pusat.length, 6); akhir.writeUInt32LE(p.length, 8); akhir.writeUInt32LE(letak, 12);
  return Buffer.concat([...isi, p, Buffer.from('PK\x05\x06'), akhir]);
}

(async () => {
  // --- TikTok xlsx: baris keterangan di bawah header, Order ID teks 18 digit, tanggal sel tanggal ---
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('OrderSKUList');
  const hdr = ['Order ID', 'Order Status', 'SKU ID', 'Seller SKU', 'Product Name', 'Variation', 'Quantity',
    'SKU Unit Original Price', 'SKU Subtotal Before Discount', 'SKU Subtotal After Discount', 'Order Amount', 'Created Time'];
  ws.addRow(hdr);
  ws.addRow(hdr.map(h => 'Keterangan ' + h));
  ws.addRow(['580000000000000101', 'Completed', '1720000000000000011', 'BLS-Jemima Cream', 'Blouse Jemima', 'Cream', 2,
    300000, 600000, 320320, 332320, jam(2026, 12, 22, 9, 15)]);
  ws.addRow(['580000000000000101', 'Completed', '1720000000000000022', 'BLS-Jemima Black', 'Blouse Jemima', 'Black', 1,
    300000, 300000, 160160, null, jam(2026, 12, 22, 9, 15)]);
  ws.getCell('A3').numFmt = '@';
  const buf = await wb.xlsx.writeBuffer();

  const wb2 = new ExcelJS.Workbook();
  await wb2.xlsx.load(buf);
  const hasil = baca.dariWorkbook(wb2);
  const res = core.parseFile(hasil.sheets, { dayFirst: true });
  check(!res.error && res.type === 'TIKTOK_ORDER', 'xlsx TikTok dikenali dari header');
  check(res.records.length === 2, 'Baris keterangan dilewati, 2 baris SKU terbaca');
  check(res.records[0].no_pesanan === '580000000000000101' && res.records[0].sku_id === '1720000000000000011', 'Order ID dan SKU ID tetap teks utuh');
  check(core.tsLokal(res.records[0].tanggal_order) === '2026-12-22 09:15:00', 'Tanggal sel xlsx terbaca sebagai jam WIB yang sama dengan di file');
  check(res.headers.length === 1 && res.headers[0].total_pembayaran === 332320 && res.headers[0].total_qty === 3, 'Order Amount diambil sekali per pesanan, qty dijumlah');
  check(hasil.angkaBesar === 0, 'Tidak ada ID angka besar yang rusak');

  // --- Export TikTok asli: tiap sel ditulis sebagai <row> sendiri dengan nomor baris yang sama ---
  const isi = [['Order ID', 'Order Status', 'Seller SKU', 'Quantity', 'SKU Unit Original Price', 'SKU Subtotal After Discount', 'Order Amount', 'Order Refund Amount'],
    ['580000000000000301', 'Dibatalkan', 'A', '1', '300000', '225000', '423000', '225000'],
    ['580000000000000301', 'Dibatalkan', 'B', '1', '300000', '198000', '423000', '198000']];
  const lembar = isi.map((b, r) => b.map((v, c) => `<row r="${r + 1}"><c r="${String.fromCharCode(65 + c)}${r + 1}" t="str"><v>${v}</v></c></row>`).join('')).join('');
  const NS = 'http://schemas.openxmlformats.org/', KEPALA = '<?xml version="1.0" encoding="UTF-8"?>';
  const pecah = zipPolos({
    '_rels/.rels': `${KEPALA}<Relationships xmlns="${NS}package/2006/relationships"><Relationship Id="rId1" Type="${NS}officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/_rels/workbook.xml.rels': `${KEPALA}<Relationships xmlns="${NS}package/2006/relationships"><Relationship Id="rId4" Type="${NS}officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/></Relationships>`,
    'xl/workbook.xml': `${KEPALA}<workbook xmlns="${NS}spreadsheetml/2006/main" xmlns:r="${NS}officeDocument/2006/relationships"><sheets><sheet name="OrderSKUList" sheetId="2" r:id="rId4"/></sheets></workbook>`,
    'xl/worksheets/sheet2.xml': `${KEPALA}<worksheet xmlns="${NS}spreadsheetml/2006/main"><sheetData>${lembar}</sheetData></worksheet>`
  });
  const rp = core.parseFile(baca.dariWorkbook(await baca.muatWorkbook(ExcelJS, pecah)).sheets, { dayFirst: true });
  check(rp.type === 'TIKTOK_ORDER' && rp.records.length === 2 && rp.records[1].sku === 'B', 'xlsx TikTok dengan satu <row> per sel terbaca utuh');
  check(rp.headers[0].refund === 423000 && rp.headers[0].total_pembayaran === 423000, 'Refund TikTok per barang dijumlah, Order Amount tetap sekali');

  // --- ID yang tersimpan sebagai angka di xlsx: diberi peringatan ---
  const wb3 = new ExcelJS.Workbook();
  wb3.addWorksheet('Sheet1').addRow([580000000000000101, 'x']);
  const wb4 = new ExcelJS.Workbook();
  await wb4.xlsx.load(await wb3.xlsx.writeBuffer());
  check(baca.dariWorkbook(wb4).angkaBesar === 1, 'ID 18 digit yang tersimpan sebagai angka terdeteksi untuk diperingatkan');

  // --- CSV: semua sel teks, kutip ganda, BOM, titik koma ---
  const csv = '\ufeffOrder ID;Order Status;Seller SKU;Product Name;Quantity;SKU Unit Original Price;SKU Subtotal After Discount\r\n'
    + '"\t580000000000000202";Shipped;"BLS-A; varian";"Blouse ""Spesial""";1;300000;160160\r\n';
  const c = baca.dariCsv(csv, 'All order.csv');
  const rc = core.parseFile(c.sheets, { dayFirst: true });
  check(!rc.error && rc.type === 'TIKTOK_ORDER', 'CSV dengan BOM dan titik koma dikenali');
  check(rc.records[0].no_pesanan === '580000000000000202' && rc.records[0].sku === 'BLS-A; varian' && rc.records[0].produk === 'Blouse "Spesial"', 'CSV: ID teks, pemisah dalam kutip, kutip ganda terbaca benar');

  console.log(fail ? `\n${fail} uji GAGAL` : '\nSemua uji lulus');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
