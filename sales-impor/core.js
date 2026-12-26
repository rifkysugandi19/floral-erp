/**
 * Floral.id — Otomasi Database Sales (Shopee + TikTok Shop)
 * core.js : logika murni yang sama dengan Core.gs versi Apps Script, dipakai
 *           halaman "Unggah Marketplace" di portal (browser) dan diuji di Node.
 *           Kalau aturan mapping berubah, ubah di sini; Core.gs hanya cadangan.
 *
 * Alur: file export (xlsx/csv) -> array 2D per sheet -> deteksi jenis file
 *       -> normalisasi kolom -> record standar -> rencana upsert (insert/update).
 *
 * Empat jenis file yang dikenali:
 *   SHOPEE_ORDER      : export Pesanan Seller Centre Shopee (Order.all / Order.completed / dst)
 *   TIKTOK_ORDER      : export Pesanan Seller Center TikTok Shop (All order / Completed order)
 *   SHOPEE_INCOME     : Laporan Penghasilan Shopee (sheet "Penghasilan", baris "Order")
 *   TIKTOK_SETTLEMENT : Laporan settlement TikTok Shop (sheet "Detail pesanan")
 */

// Dibungkus fungsi supaya nama-nama di bawah tidak jadi variabel global di
// portal (hanya SalesImporCore yang keluar).
(function (root) {

// ---------------------------------------------------------------------------
// Skema tabel tujuan
// ---------------------------------------------------------------------------

/** Tabel item-level: 1 baris = 1 SKU dalam 1 pesanan. */
var ORDER_COLUMNS = [
  'key', 'platform', 'no_pesanan', 'tanggal_order', 'waktu_bayar', 'tanggal_kirim',
  'tanggal_selesai', 'status', 'status_asli', 'alasan_batal', 'no_resi',
  'opsi_pengiriman', 'kurir', 'produk', 'sku_induk', 'sku', 'sku_id', 'varian',
  'qty', 'qty_retur', 'harga_awal', 'harga_satuan', 'subtotal_awal',
  'diskon_penjual', 'diskon_platform', 'subtotal', 'metode_bayar', 'kota',
  'provinsi', 'sumber_file', 'pertama_masuk', 'terakhir_update'
];

/**
 * Tabel order-level: 1 baris = 1 pesanan. Nilai yang di export diulang di
 * setiap baris SKU (Order Amount / Total Pembayaran, ongkir, voucher, refund)
 * disimpan di sini SEKALI per pesanan, supaya tidak terhitung dobel kalau
 * order_line dijumlahkan.
 */
var ORDER_HEADER_COLUMNS = [
  'key', 'platform', 'no_pesanan', 'tanggal_order', 'waktu_bayar',
  'tanggal_selesai', 'status', 'metode_bayar', 'jumlah_baris_sku', 'total_qty',
  'total_subtotal_sku', 'ongkir_dibayar_pembeli', 'voucher_penjual',
  'voucher_platform', 'total_pembayaran', 'refund', 'sumber_file',
  'pertama_masuk', 'terakhir_update'
];

/** Field order-level yang dibaca dari baris pertama yang terisi per pesanan. */
var ORDER_LEVEL_FIELDS = ['ongkir_dibayar_pembeli', 'voucher_penjual', 'voucher_platform',
  'total_pembayaran', 'refund'];

/** Tabel order-level: 1 baris = 1 transaksi pencairan dana. */
var SETTLEMENT_COLUMNS = [
  'key', 'platform', 'id_pesanan', 'jenis', 'tanggal_order', 'tanggal_cair',
  'pendapatan_kotor', 'total_biaya', 'jumlah_cair', 'sumber_file',
  'pertama_masuk', 'terakhir_update'
];

/** Kolom yang TIDAK pernah ditimpa saat update. */
var KEEP_ON_UPDATE = ['key', 'pertama_masuk'];

// ---------------------------------------------------------------------------
// Alias header per sumber (huruf kecil, spasi dirapikan). Bahasa Indonesia &
// Inggris, karena tampilan Seller Center bisa beda bahasa per akun admin.
// Tambahkan alias di sini kalau marketplace mengganti nama kolom.
// ---------------------------------------------------------------------------

var ALIASES = {
  SHOPEE_ORDER: {
    no_pesanan:      ['no. pesanan', 'no pesanan', 'order id', 'order sn'],
    status_asli:     ['status pesanan', 'order status'],
    alasan_batal:    ['alasan pembatalan', 'cancel reason'],
    status_retur:    ['status pembatalan/ pengembalian', 'status pembatalan/pengembalian', 'return / refund / cancel status'],
    no_resi:         ['no. resi', 'no resi', 'tracking number*', 'tracking number'],
    opsi_pengiriman: ['opsi pengiriman', 'shipping option'],
    tanggal_order:   ['waktu pesanan dibuat', 'order creation date'],
    waktu_bayar:     ['waktu pembayaran dilakukan', 'order paid time'],
    tanggal_kirim:   ['waktu pengiriman diatur', 'ship time'],
    tanggal_selesai: ['waktu pesanan selesai', 'order complete time'],
    metode_bayar:    ['metode pembayaran', 'payment method'],
    sku_induk:       ['sku induk', 'parent sku reference no.', 'parent sku'],
    produk:          ['nama produk', 'product name'],
    sku:             ['nomor referensi sku', 'sku reference no.', 'sku'],
    varian:          ['nama variasi', 'variation name'],
    harga_awal:      ['harga awal', 'original price'],
    harga_satuan:    ['harga setelah diskon', 'deal price'],
    qty:             ['jumlah', 'quantity'],
    qty_retur:       ['returned quantity', 'jumlah dikembalikan'],
    subtotal:        ['subtotal pesanan', 'total harga produk', 'product subtotal'],
    diskon_penjual:  ['diskon dari penjual', 'seller discount'],
    diskon_platform: ['diskon dari shopee', 'shopee rebate', 'shopee discount'],
    kota:            ['kota/kabupaten', 'city'],
    provinsi:        ['provinsi', 'province'],
    // order-level (diulang di tiap baris SKU)
    ongkir_dibayar_pembeli: ['ongkos kirim dibayar oleh pembeli', 'buyer paid shipping fee'],
    voucher_penjual:  ['voucher ditanggung penjual', 'seller voucher'],
    voucher_platform: ['voucher ditanggung shopee', 'shopee voucher'],
    total_pembayaran: ['total pembayaran', 'grand total']
  },
  TIKTOK_ORDER: {
    no_pesanan:      ['order id', 'id pesanan'],
    status_asli:     ['order status', 'status pesanan'],
    sub_status:      ['order substatus', 'substatus pesanan'],
    alasan_batal:    ['cancel reason', 'alasan pembatalan'],
    status_retur:    ['cancelation/return type', 'jenis pembatalan/pengembalian'],
    sku:             ['seller sku', 'sku penjual'],
    sku_id:          ['sku id', 'id sku'],
    produk:          ['product name', 'nama produk'],
    varian:          ['variation', 'variasi'],
    qty:             ['quantity', 'jumlah', 'kuantitas'],
    qty_retur:       ['sku quantity of return', 'jumlah sku yang dikembalikan'],
    harga_awal:      ['sku unit original price', 'harga asli satuan sku'],
    subtotal:        ['sku subtotal after discount', 'subtotal sku setelah diskon'],
    subtotal_awal:   ['sku subtotal before discount', 'subtotal sku sebelum diskon'],
    diskon_penjual:  ['sku seller discount', 'diskon penjual sku'],
    diskon_platform: ['sku platform discount', 'diskon platform sku'],
    tanggal_order:   ['created time', 'waktu dibuat', 'waktu pembuatan'],
    waktu_bayar:     ['paid time', 'waktu pembayaran'],
    tanggal_kirim:   ['shipped time', 'waktu pengiriman', 'rts time'],
    tanggal_selesai: ['delivered time', 'waktu diterima'],
    no_resi:         ['tracking id', 'id pelacakan', 'nomor pelacakan'],
    opsi_pengiriman: ['delivery option', 'opsi pengiriman'],
    kurir:           ['shipping provider name', 'nama penyedia jasa pengiriman', 'jasa kirim'],
    metode_bayar:    ['payment method', 'metode pembayaran'],
    kota:            ['regency and city', 'kabupaten dan kota', 'kota/kabupaten'],
    provinsi:        ['province', 'provinsi'],
    // order-level (diulang di tiap baris SKU)
    ongkir_dibayar_pembeli: ['shipping fee after discount', 'biaya pengiriman setelah diskon'],
    total_pembayaran: ['order amount', 'jumlah pesanan', 'total pesanan'],
    refund:           ['order refund amount', 'jumlah pengembalian dana pesanan']
  },
  SHOPEE_INCOME: {
    lihat:          ['lihat berdasarkan', 'view by'],
    id_pesanan:     ['no. pesanan', 'order id'],
    tanggal_order:  ['waktu pesanan dibuat', 'order creation date'],
    tanggal_cair:   ['tanggal dana dilepaskan', 'payout completed date'],
    jenis:          ['tipe pesanan', 'order type'],
    jumlah_cair:    ['total penghasilan', 'total released amount'],
    pendapatan_kotor: ['harga produk', 'product price']
  },
  TIKTOK_SETTLEMENT: {
    id_pesanan:     ['id pesanan/penyesuaian', 'order/adjustment id', 'order/adjustment id  '],
    jenis:          ['jenis transaksi', 'type'],
    tanggal_order:  ['waktu pemesanan', 'order created time(utc)', 'order created time'],
    tanggal_cair:   ['waktu pembayaran pesanan', 'order settled time(utc)', 'order settled time'],
    jumlah_cair:    ['jumlah penyelesaian pembayaran', 'total settlement amount'],
    pendapatan_kotor: ['total pendapatan', 'total revenue'],
    total_biaya:    ['total biaya', 'total fees']
  }
};

/**
 * Kolom wajib untuk mengenali tiap jenis file. Nama file tidak dipakai sama
 * sekali (admin boleh mengganti nama file); urutan kolom juga bebas.
 * Penanda marketplace:
 *   Shopee : No. Pesanan + SKU Induk + Nomor Referensi SKU
 *   TikTok : Order ID + Seller SKU + SKU Unit Original Price
 */
var REQUIRED = {
  SHOPEE_ORDER:      ['no_pesanan', 'status_asli', 'sku_induk', 'sku', 'qty', 'harga_satuan'],
  TIKTOK_ORDER:      ['no_pesanan', 'status_asli', 'sku', 'harga_awal', 'qty', 'subtotal'],
  SHOPEE_INCOME:     ['lihat', 'id_pesanan', 'tanggal_cair', 'jumlah_cair'],
  TIKTOK_SETTLEMENT: ['id_pesanan', 'jenis', 'tanggal_cair', 'jumlah_cair']
};

// ---------------------------------------------------------------------------
// Normalisasi status pesanan ke 6 nilai baku
// ---------------------------------------------------------------------------

var STATUS_RULES = [
  [/batal|cancel/i, 'batal'],
  // Shopee: "Pesanan diterima, namun Pembeli masih dapat mengajukan pengembalian
  // hingga ..." = barang sudah sampai, masa komplain masih jalan. Bukan retur.
  // Retur sungguhan terbaca dari kolom Status Pembatalan/ Pengembalian.
  [/^pesanan diterima/i, 'selesai'],
  [/pengembalian|retur|return|refund/i, 'retur'],
  [/selesai|completed|delivered|diterima|terkirim/i, 'selesai'],
  [/perlu dikirim|to ship|awaiting shipment|siap dikirim|dikemas|processed|diproses/i, 'perlu_dikirim'],
  [/sedang dikirim|dikirim|shipped|in transit|awaiting collection|siap diambil/i, 'dikirim'],
  [/belum bayar|unpaid|menunggu pembayaran|awaiting payment/i, 'belum_bayar']
];

function normStatus(raw, returStatus) {
  var s = String(raw || '').trim();
  if (returStatus && /pengembalian|return|refund/i.test(String(returStatus)) &&
      !/ditolak|rejected|dibatalkan/i.test(String(returStatus))) {
    return 'retur';
  }
  for (var i = 0; i < STATUS_RULES.length; i++) {
    if (STATUS_RULES[i][0].test(s)) return STATUS_RULES[i][1];
  }
  return s ? 'lainnya' : '';
}

// ---------------------------------------------------------------------------
// Utilitas
// ---------------------------------------------------------------------------

function normHeader(h) {
  return String(h == null ? '' : h).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}

function isBlank(v) {
  return v === null || v === undefined || (typeof v === 'string' && v.trim() === '') || v === '-';
}

function cleanText(v) {
  if (isBlank(v)) return '';
  return String(v).replace(/\u00a0/g, ' ').trim();
}

/** Angka: terima number, "Rp 125.000", "125.000", "1,234.50", "-11.272". */
function toNum(v) {
  if (typeof v === 'number') return v;
  if (isBlank(v)) return 0;
  var s = String(v).replace(/rp/ig, '').replace(/\s/g, '').replace(/\u00a0/g, '');
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
  else s = s.replace(',', '.');
  var n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}

/** ID pesanan selalu teks (ID TikTok 18 digit melebihi presisi angka). */
function toId(v) {
  if (isBlank(v)) return '';
  if (typeof v === 'number') {
    // Angka 18 digit sudah rusak presisinya sebelum sampai sini; tandai.
    return v.toFixed(0);
  }
  return String(v).replace(/^'/, '').replace(/[\u00a0\t]/g, '').trim();
}

/** Angka opsional: sel kosong / kolom tidak ada -> '' (tidak menimpa nilai lama). */
function numOrBlank(v) { return isBlank(v) ? '' : toNum(v); }
function absOrBlank(v) { return isBlank(v) ? '' : Math.abs(toNum(v)); }

/**
 * Tanggal. dayFirst menentukan cara baca "01/06/2026":
 *   true  -> 1 Juni (format Indonesia)
 *   false -> 6 Januari (format Amerika, biasa muncul kalau ada AM/PM)
 * Mengembalikan Date (waktu lokal) atau ''.
 */
function toDate(v, dayFirst) {
  if (isBlank(v)) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') return isNaN(v.getTime()) ? '' : v;
  if (typeof v === 'number') {
    // serial Excel/Sheets
    var ms = Math.round((v - 25569) * 86400000);
    var d = new Date(ms);
    return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
  }
  var s = String(v).trim();
  var m = s.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  m = s.match(/^(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?)?/i);
  if (m) {
    var a = +m[1], b = +m[2], hh = +(m[4] || 0);
    var ampm = m[7];
    if (ampm) { if (/pm/i.test(ampm) && hh < 12) hh += 12; if (/am/i.test(ampm) && hh === 12) hh = 0; }
    var df = dayFirst;
    if (ampm) df = false;          // AM/PM hampir pasti format Amerika
    if (a > 12) df = true;         // 25/06/2026 pasti hari dulu
    if (b > 12) df = false;        // 06/25/2026 pasti bulan dulu
    var day = df ? a : b, mon = df ? b : a;
    return new Date(+m[3], mon - 1, day, hh, +(m[5] || 0), +(m[6] || 0));
  }
  return '';
}

function ymd(d) {
  if (!d || Object.prototype.toString.call(d) !== '[object Date]') return '';
  var mm = ('0' + (d.getMonth() + 1)).slice(-2), dd = ('0' + d.getDate()).slice(-2);
  return d.getFullYear() + '-' + mm + '-' + dd;
}

// ---------------------------------------------------------------------------
// Deteksi header & jenis file
// ---------------------------------------------------------------------------

/** Peta field -> indeks kolom untuk satu baris header. */
function mapHeader(headerRow, aliases) {
  var idx = {};
  var norm = headerRow.map(normHeader);
  Object.keys(aliases).forEach(function (field) {
    var list = aliases[field];
    for (var i = 0; i < list.length; i++) {
      var pos = norm.indexOf(list[i]);
      if (pos >= 0) { idx[field] = pos; return; }
    }
  });
  return idx;
}

/** Cari baris header di 15 baris pertama yang memuat semua kolom wajib. */
function findHeader(rows, type) {
  var limit = Math.min(rows.length, 15);
  for (var r = 0; r < limit; r++) {
    var idx = mapHeader(rows[r] || [], ALIASES[type]);
    var ok = REQUIRED[type].every(function (f) { return idx[f] !== undefined; });
    if (ok) return { headerRow: r, idx: idx };
  }
  return null;
}

/**
 * sheets: [{name: 'Sheet1', rows: [[...],[...]]}, ...]
 * Mengembalikan [{type, sheet, headerRow, idx}] — bisa lebih dari satu sheet
 * (laporan penghasilan Shopee kadang dipecah "Penghasilan - 1..6").
 */
function detectFile(sheets) {
  var order = ['SHOPEE_INCOME', 'TIKTOK_SETTLEMENT', 'SHOPEE_ORDER', 'TIKTOK_ORDER'];
  var found = [];
  for (var t = 0; t < order.length; t++) {
    var type = order[t];
    sheets.forEach(function (sh) {
      if (type === 'SHOPEE_INCOME' && !/^penghasilan|^income/i.test(sh.name)) return;
      if (type === 'TIKTOK_SETTLEMENT' && !/detail pesanan|order details/i.test(sh.name)) return;
      var h = findHeader(sh.rows, type);
      if (h) found.push({ type: type, sheet: sh, headerRow: h.headerRow, idx: h.idx });
    });
    if (found.length) return found;
  }
  return found;
}

/** Sheet yang cocok ke pola Shopee DAN TikTok sekaligus dianggap tidak jelas. */
function ambiguousOrderSheet(sheets) {
  return sheets.some(function (sh) {
    return findHeader(sh.rows, 'SHOPEE_ORDER') && findHeader(sh.rows, 'TIKTOK_ORDER');
  });
}

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

function get(row, idx, f) { return idx[f] === undefined ? '' : row[idx[f]]; }

/** Baris data pesanan valid: ID berisi angka/huruf, bukan baris keterangan. */
function looksLikeOrderId(id) {
  return /^[0-9A-Z]{8,25}$/i.test(id) && /\d/.test(id);
}

function parseOrders(det, opts) {
  opts = opts || {};
  var platform = det.type === 'SHOPEE_ORDER' ? 'shopee' : 'tiktok';
  var dayFirst = opts.dayFirst !== false;
  var rows = det.sheet.rows, idx = det.idx, out = [], occ = {};
  for (var r = det.headerRow + 1; r < rows.length; r++) {
    var row = rows[r];
    var id = toId(get(row, idx, 'no_pesanan'));
    if (!looksLikeOrderId(id)) continue;      // lewati baris keterangan TikTok & baris kosong
    var qty = toNum(get(row, idx, 'qty'));
    var rec = {
      platform: platform,
      no_pesanan: id,
      tanggal_order: toDate(get(row, idx, 'tanggal_order'), dayFirst),
      waktu_bayar: toDate(get(row, idx, 'waktu_bayar'), dayFirst),
      tanggal_kirim: toDate(get(row, idx, 'tanggal_kirim'), dayFirst),
      tanggal_selesai: toDate(get(row, idx, 'tanggal_selesai'), dayFirst),
      status_asli: cleanText(get(row, idx, 'status_asli')) +
        (cleanText(get(row, idx, 'sub_status')) ? ' / ' + cleanText(get(row, idx, 'sub_status')) : ''),
      alasan_batal: cleanText(get(row, idx, 'alasan_batal')),
      no_resi: cleanText(get(row, idx, 'no_resi')),
      opsi_pengiriman: cleanText(get(row, idx, 'opsi_pengiriman')),
      kurir: cleanText(get(row, idx, 'kurir')),
      produk: cleanText(get(row, idx, 'produk')),
      sku_induk: cleanText(get(row, idx, 'sku_induk')),
      sku: cleanText(get(row, idx, 'sku')),
      varian: cleanText(get(row, idx, 'varian')),
      qty: qty,
      sku_id: toId(get(row, idx, 'sku_id')),
      qty_retur: numOrBlank(get(row, idx, 'qty_retur')),
      harga_awal: numOrBlank(get(row, idx, 'harga_awal')),
      diskon_penjual: absOrBlank(get(row, idx, 'diskon_penjual')),
      diskon_platform: absOrBlank(get(row, idx, 'diskon_platform')),
      metode_bayar: cleanText(get(row, idx, 'metode_bayar')),
      kota: cleanText(get(row, idx, 'kota')),
      provinsi: cleanText(get(row, idx, 'provinsi'))
    };
    // TikTok: substatus ikut dibaca ("Dikirim / Terkirim" = sudah sampai).
    rec.status = normStatus(rec.status_asli, get(row, idx, 'status_retur'));
    if (platform === 'shopee') {
      rec.harga_satuan = toNum(get(row, idx, 'harga_satuan'));
      var sub = get(row, idx, 'subtotal');
      rec.subtotal = isBlank(sub) ? rec.harga_satuan * qty : toNum(sub);
      // Gross Shopee = Harga Awal x Jumlah (tidak ada kolom subtotal sebelum diskon)
      rec.subtotal_awal = rec.harga_awal === '' ? '' : rec.harga_awal * qty;
      if (!rec.kurir) rec.kurir = rec.opsi_pengiriman;
    } else {
      rec.subtotal = toNum(get(row, idx, 'subtotal'));
      rec.harga_satuan = qty ? Math.round(rec.subtotal / qty) : 0;
      rec.subtotal_awal = numOrBlank(get(row, idx, 'subtotal_awal'));
      if (rec.harga_awal === '' && rec.subtotal_awal !== '' && qty) rec.harga_awal = Math.round(rec.subtotal_awal / qty);
    }
    // Nilai order-level: TIDAK masuk order_line, dipakai untuk order_header.
    rec._ord = {};
    ORDER_LEVEL_FIELDS.forEach(function (f) { rec._ord[f] = numOrBlank(get(row, idx, f)); });
    // Kunci: platform|no pesanan|SKU|varian|urutan kemunculan dalam pesanan.
    // TikTok memakai SKU ID kalau ada (tetap walau Seller SKU diganti penjual).
    var skuKey = (platform === 'tiktok' && rec.sku_id) ? rec.sku_id : (rec.sku || rec.produk);
    var base = [platform, id, skuKey, rec.varian].join('|');
    occ[base] = (occ[base] || 0) + 1;
    rec.key = base + '|' + occ[base];
    out.push(rec);
  }
  return out;
}

function parseSettlement(det, opts) {
  opts = opts || {};
  var rows = det.sheet.rows, idx = det.idx, out = [];
  var platform = det.type === 'SHOPEE_INCOME' ? 'shopee' : 'tiktok';
  for (var r = det.headerRow + 1; r < rows.length; r++) {
    var row = rows[r];
    if (platform === 'shopee' && !/^order$/i.test(cleanText(get(row, idx, 'lihat')))) continue; // lewati baris "Sku"
    var id = toId(get(row, idx, 'id_pesanan'));
    if (!looksLikeOrderId(id)) continue;
    var cair = toDate(get(row, idx, 'tanggal_cair'), true);
    var rec = {
      platform: platform,
      id_pesanan: id,
      jenis: cleanText(get(row, idx, 'jenis')) || (platform === 'shopee' ? 'Order' : ''),
      tanggal_order: toDate(get(row, idx, 'tanggal_order'), true),
      tanggal_cair: cair,
      pendapatan_kotor: toNum(get(row, idx, 'pendapatan_kotor')),
      total_biaya: toNum(get(row, idx, 'total_biaya')),
      jumlah_cair: toNum(get(row, idx, 'jumlah_cair'))
    };
    if (platform === 'shopee' && !rec.total_biaya) rec.total_biaya = rec.jumlah_cair - rec.pendapatan_kotor;
    rec.key = [platform, id, rec.jenis, ymd(cair)].join('|');
    out.push(rec);
  }
  return out;
}

/** Satu file -> {kind:'order'|'settlement', type, records[]} atau error. */
function parseFile(sheets, opts) {
  if (ambiguousOrderSheet(sheets)) return { error: 'Header cocok dengan Shopee dan TikTok sekaligus; cek file secara manual.' };
  var dets = detectFile(sheets);
  if (!dets.length) return { error: 'Format file tidak dikenali (bukan export pesanan/penghasilan Shopee atau TikTok).' };
  var type = dets[0].type;
  var isOrder = type === 'SHOPEE_ORDER' || type === 'TIKTOK_ORDER';
  var records = [];
  dets.forEach(function (d) {
    records = records.concat(isOrder ? parseOrders(d, opts) : parseSettlement(d, opts));
  });
  // Dalam satu file, kunci ganda = baris terakhir yang menang.
  var seen = {}, dedup = [];
  records.forEach(function (rec) {
    if (seen[rec.key] !== undefined) dedup[seen[rec.key]] = rec;
    else { seen[rec.key] = dedup.length; dedup.push(rec); }
  });
  return {
    kind: isOrder ? 'order' : 'settlement',
    type: type,
    sheets: dets.map(function (d) { return d.sheet.name; }),
    records: dedup,
    headers: isOrder ? buildOrderHeaders(dedup) : [],
    truncatedWarning: dets.some(function (d) { return d.sheet.rows.length - d.headerRow - 1 === 1000; })
  };
}

/**
 * Ringkas baris SKU jadi 1 baris per pesanan. Nilai order-level diambil dari
 * baris pertama yang terisi (export mengulangnya di tiap baris SKU, atau
 * hanya mengisi baris pertama), jadi tidak pernah dijumlahkan.
 */
function buildOrderHeaders(lines) {
  var map = {}, out = [];
  lines.forEach(function (l) {
    var k = l.platform + '|' + l.no_pesanan;
    var h = map[k];
    if (!h) {
      h = map[k] = { key: k, platform: l.platform, no_pesanan: l.no_pesanan, jumlah_baris_sku: 0,
        total_qty: 0, total_subtotal_sku: 0, status: l.status };
      ['tanggal_order', 'waktu_bayar', 'tanggal_selesai', 'metode_bayar'].forEach(function (f) { h[f] = ''; });
      ORDER_LEVEL_FIELDS.forEach(function (f) { h[f] = ''; });
      out.push(h);
    }
    h.jumlah_baris_sku++;
    h.total_qty += Number(l.qty || 0);
    h.total_subtotal_sku += Number(l.subtotal || 0);
    ['tanggal_order', 'waktu_bayar', 'tanggal_selesai', 'metode_bayar'].forEach(function (f) {
      if (isBlank(h[f]) && !isBlank(l[f])) h[f] = l[f];
    });
    ORDER_LEVEL_FIELDS.forEach(function (f) {
      // "Order Refund Amount" TikTok ternyata per barang (beda tiap baris), jadi dijumlah.
      if (f === 'refund' && l.platform === 'tiktok') {
        if (l._ord && l._ord[f] !== '') h[f] = Number(h[f] || 0) + l._ord[f];
        return;
      }
      if (h[f] === '' && l._ord && l._ord[f] !== '') h[f] = l._ord[f];
    });
    if (!h.status && l.status) h.status = l.status;
  });
  return out;
}

// ---------------------------------------------------------------------------
// Upsert
// ---------------------------------------------------------------------------

function sameValue(a, b) {
  if (a instanceof Date || b instanceof Date) {
    var ta = a instanceof Date ? a.getTime() : (a === '' ? '' : NaN);
    var tb = b instanceof Date ? b.getTime() : (b === '' ? '' : NaN);
    return ta === tb;
  }
  if (typeof a === 'number' || typeof b === 'number') return Number(a || 0) === Number(b || 0);
  return String(a == null ? '' : a) === String(b == null ? '' : b);
}

/**
 * existing: {key -> {row: nomor baris (1-based), values: [..]}}
 * Aturan:
 *  - kunci baru            -> insert
 *  - kunci ada, isi berubah -> update baris yang sama (bukan baris baru)
 *  - nilai kosong di file baru TIDAK menghapus nilai lama (mis. resi yang sudah ada)
 *  - 'pertama_masuk' tidak pernah ditimpa
 */
function planUpsert(columns, existing, records, meta) {
  var inserts = [], updates = [], unchanged = 0;
  records.forEach(function (rec) {
    var full = {};
    columns.forEach(function (c) { full[c] = rec[c] === undefined ? '' : rec[c]; });
    full.sumber_file = meta.fileName;
    full.terakhir_update = meta.now;
    var ex = existing[rec.key];
    if (!ex) {
      full.pertama_masuk = meta.now;
      inserts.push(columns.map(function (c) { return full[c]; }));
      existing[rec.key] = { row: null, values: columns.map(function (c) { return full[c]; }) };
      return;
    }
    var merged = ex.values.slice(), changed = false;
    columns.forEach(function (c, i) {
      if (KEEP_ON_UPDATE.indexOf(c) >= 0 || c === 'sumber_file' || c === 'terakhir_update') return;
      var nv = full[c];
      if (isBlank(nv) && !isBlank(merged[i])) return;
      if (!sameValue(merged[i], nv)) { merged[i] = nv; changed = true; }
    });
    if (!changed) { unchanged++; return; }
    merged[columns.indexOf('sumber_file')] = meta.fileName;
    merged[columns.indexOf('terakhir_update')] = meta.now;
    if (ex.row) updates.push({ row: ex.row, values: merged });
    else {
      // kunci baru yang muncul dua kali dalam batch yang sama: timpa insert
      for (var k = inserts.length - 1; k >= 0; k--) {
        if (inserts[k][0] === rec.key) { inserts[k] = merged; break; }
      }
    }
    ex.values = merged;
  });
  return { inserts: inserts, updates: updates, unchanged: unchanged };
}

// ---------------------------------------------------------------------------
// Bentuk baris untuk Supabase
// ---------------------------------------------------------------------------

function tsLokal(d) {
  if (!d || Object.prototype.toString.call(d) !== '[object Date]' || isNaN(d.getTime())) return null;
  var p = function (n) { return ('0' + n).slice(-2); };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' +
    p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}

/**
 * Ubah record hasil parse jadi baris JSON untuk RPC impor_sales_batch.
 * Sel kosong dikirim sebagai null, dan server memakai COALESCE sehingga null
 * tidak pernah menimpa nilai lama. Kolom waktu impor diisi server.
 */
function untukDb(columns, records) {
  var lewati = { pertama_masuk: 1, terakhir_update: 1, sumber_file: 1 };
  return records.map(function (rec) {
    var o = {};
    columns.forEach(function (c) {
      if (lewati[c]) return;
      var v = rec[c];
      if (Object.prototype.toString.call(v) === '[object Date]') v = tsLokal(v);
      else if (v === undefined || v === '' || (typeof v === 'number' && isNaN(v))) v = null;
      o[c] = v;
    });
    return o;
  });
}

/**
 * Bagi baris untuk dikirim: satu pesanan tidak pernah terpisah ke dua kiriman,
 * karena server membandingkan semua baris satu pesanan sekaligus. Tiap baris
 * diberi waktu file supaya file lama tidak menimpa data yang lebih baru.
 */
function potongKiriman(baris, ukuran, waktuFile) {
  var urut = [], per = {}, out = [], isi = [];
  baris.forEach(function (b) {
    var k = b.platform + '|' + (b.no_pesanan || b.id_pesanan);
    if (!per[k]) { per[k] = []; urut.push(k); }
    var c = {}; Object.keys(b).forEach(function (f) { c[f] = b[f]; });
    c.waktu_data = waktuFile || null;
    per[k].push(c);
  });
  urut.forEach(function (k) {
    if (isi.length && isi.length + per[k].length > ukuran) { out.push(isi); isi = []; }
    isi = isi.concat(per[k]);
  });
  if (isi.length) out.push(isi);
  return out;
}

var SalesImporCore = {
  ORDER_COLUMNS: ORDER_COLUMNS, SETTLEMENT_COLUMNS: SETTLEMENT_COLUMNS,
  ORDER_HEADER_COLUMNS: ORDER_HEADER_COLUMNS, buildOrderHeaders: buildOrderHeaders,
  toNum: toNum, toDate: toDate, toId: toId, normStatus: normStatus, detectFile: detectFile,
  parseFile: parseFile, planUpsert: planUpsert, ymd: ymd, tsLokal: tsLokal, untukDb: untukDb, potongKiriman: potongKiriman
};
if (root) root.SalesImporCore = SalesImporCore;

// Ekspor untuk pengujian di Node.
if (typeof module !== 'undefined' && module.exports) module.exports = SalesImporCore;
})(typeof window !== 'undefined' ? window : null);
