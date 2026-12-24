/**
 * Floral.id — Dashboard sales dari data unggahan marketplace
 * sales-feed/gabung.js : logika murni (dipakai portal dan diuji di Node).
 *
 * Feed lama (FEED_OPS dari Apps Script "Floral.id Feed Operasional", hasil
 * copy-paste ke Database Order) tetap dibaca. Untuk tiap platform yang punya
 * tanggal pindah (cutover), angka sejak tanggal itu diambil dari tabel
 * unggahan (sales_order_header/line lewat fungsi SQL sales_dashboard), dan
 * angka feed lama untuk platform & periode yang sama dibuang. Jadi riwayat
 * lama tetap tampil dan tidak ada tanggal yang terhitung dua kali.
 *
 * Bentuk keluaran sama persis dengan feed lama, sehingga halaman dashboard
 * tidak perlu tahu dari mana angkanya:
 *   feed    : [blok, d1, d2, d3, d4, metrik, nilai]   (gmv dalam ribuan rupiah)
 *   antrian : [no, tgl, platform, resi, ekspedisi, deadline, telat, kelas, item, qty, nilaiRp, rincian]
 *   retur   : [no, tgl, platform, resi, jenis, action, alasan, ekspedisi, item, qty, nilaiRp, rincian]
 *
 * Definisi baru (perlu persetujuan Rifky, lihat README):
 *   - pesanan & nilai penjualan = pesanan yang bukan batal dan bukan belum bayar
 *   - nilai = subtotal produk setelah diskon (sama dengan kolom "Harga Total" lama)
 *   - batal dihitung terpisah, tidak lagi ikut di jumlah pesanan
 *   - antrian = status "perlu dikirim" di export terakhir; telat = lewat
 *     BATAS_KIRIM_HARI sejak bayar (export tidak menyimpan deadline TikTok)
 */
(function (root) {

var SAH_BUKAN = { batal: 1, belum_bayar: 1 };
var METRIK_ANTRIAN = /^(antrian|overdue|belum$)/;

/* sama dengan KAT_RULES di Apps Script feed lama */
var KAT_RULES = [
  ['Hijab',            /hijab|khimar|pashmina|bergo/i],
  ['Kemeja',           /kemeja|shirt/i],
  ['Oneset & Setelan', /oneset|one set|setelan|set /i],
  ['Blouse',           /blouse|blus/i],
  ['Celana & Kulot',   /celana|kulot|pants|jogger/i],
  ['Kaos & Top',       /kaos|t-?shirt|top |tanktop/i],
  ['Knit & Sweater',   /knit|sweater|cardigan|kardigan/i],
  ['Outer & Vest',     /outer|vest|blazer|jaket/i],
  ['Rok',              /\brok\b|skirt/i],
  ['Dress & Gamis',    /dress|gamis|abaya|tunik/i]
];
function kategori(nm) {
  nm = nm || '';
  for (var i = 0; i < KAT_RULES.length; i++) if (KAT_RULES[i][1].test(nm)) return KAT_RULES[i][0];
  return 'Lainnya';
}

function n(v) { var x = Number(v); return isFinite(x) ? x : 0; }
function r2(v) { return Math.round(v * 100) / 100; }
function ymd(d) {
  return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
}
function tambahHari(s, k) {
  var d = new Date(s.slice(0, 10) + 'T00:00:00');
  d.setDate(d.getDate() + k);
  return ymd(d);
}
function selisihHari(a, b) {
  return Math.round((Date.parse(a.slice(0, 10) + 'T00:00:00') - Date.parse(b.slice(0, 10) + 'T00:00:00')) / 86400000);
}

/** cutover {shopee:'2026-12'} -> {shopee:'2026-12-01'}. Selalu awal bulan:
    angka bulanan tidak bisa dibelah setengah bulan lama, setengah unggahan. */
function normCutover(c) {
  var out = {};
  Object.keys(c || {}).forEach(function (p) {
    var v = String(c[p] || '').trim();
    if (/^\d{4}-\d{2}(-\d{2})?$/.test(v)) out[String(p).toLowerCase()] = v.slice(0, 7) + '-01';
  });
  return out;
}
function cutoverPaling(c, fn) {
  var v = Object.keys(c).map(function (p) { return c[p]; }).sort();
  return v.length ? (fn === 'max' ? v[v.length - 1] : v[0]) : null;
}

/** Feed lama: META.cutoff = tanggal terakhir yang dicakup Database Order */
function metaLama(feedRows) {
  var m = {};
  (feedRows || []).forEach(function (r) { if (r && r[0] === 'META') m[r[1]] = r[5] === 'teks' ? r[2] : r[6]; });
  return m;
}

/** Tanggal awal untuk produk & SKU (blok tanpa tanggal di feed lama). */
function produkDari(cutover, feedLama) {
  var c = normCutover(cutover), awal = cutoverPaling(c, 'min');
  if (!awal) return null;
  var cut = String(metaLama(feedLama).cutoff || '');
  if (/^\d{4}-\d{2}-\d{2}$/.test(cut)) {
    var esok = tambahHari(cut, 1);
    if (esok > awal) awal = esok;
  }
  return awal;
}

/**
 * Hasil fungsi SQL sales_dashboard -> baris feed/antrian/retur bentuk lama,
 * hanya untuk platform yang ikut cutover dan tanggal >= cutover-nya.
 */
function bangunBaru(dash, cutover, opsi) {
  opsi = opsi || {};
  var c = normCutover(cutover);
  var batas = opsi.batasKirimHari == null ? 2 : opsi.batasKirimHari;
  var hariIni = opsi.hariIni || ymd(new Date());
  var ikut = function (pl, tgl) { return c[pl] && String(tgl || '').slice(0, 10) >= c[pl]; };
  var acc = {}, feed = [];
  function tambah(blok, d, m, v) {
    var k = blok + '\u0001' + d.join('\u0001') + '\u0001' + m;
    if (!acc[k]) { acc[k] = { blok: blok, d: d, m: m, v: 0 }; feed.push(acc[k]); }
    acc[k].v += v;
  }

  (dash.harian || []).forEach(function (r) {
    var t = String(r[0]).slice(0, 10), pl = r[1], st = r[2] || 'lainnya';
    if (!ikut(pl, t)) return;
    var ym = t.slice(0, 7), jml = n(r[3]), baris = n(r[4]), qty = n(r[5]), rb = n(r[6]) / 1000;
    if (st === 'batal') { tambah('BULAN', [ym, pl], 'cancel', jml); tambah('BULAN', [ym, pl], 'cancel_rb', rb); return; }
    if (st === 'belum_bayar') { tambah('BULAN', [ym, pl], 'belum_bayar', jml); return; }
    tambah('BULAN', [ym, pl], 'orders', jml);
    tambah('BULAN', [ym, pl], 'items', baris);
    tambah('BULAN', [ym, pl], 'qty', qty);
    tambah('BULAN', [ym, pl], 'gmv_rb', rb);
    if (st === 'retur') { tambah('BULAN', [ym, pl], 'retur', jml); tambah('BULAN', [ym, pl], 'retur_rb', rb); }
    else if (n(r[7]) > 0) { tambah('BULAN', [ym, pl], 'refund', n(r[7])); tambah('BULAN', [ym, pl], 'refund_rb', n(r[8]) / 1000); }
    if (st === 'dikirim') tambah('BULAN', [ym, pl], 'sent', jml);
    if (st === 'selesai') tambah('BULAN', [ym, pl], 'done', jml);
    tambah('HARIAN', [t, pl], 'orders', jml);
    tambah('HARIAN', [t, pl], 'items', baris);
    tambah('HARIAN', [t, pl], 'gmv_rb', rb);
  });

  (dash.produk_bulan || []).forEach(function (r) {
    var ym = r[0], pl = r[1], pr = r[2], q = n(r[3]), rb = n(r[4]) / 1000;
    if (!ikut(pl, ym + '-01')) return;
    tambah('KATEGORI', [kategori(pr), pl, ym], 'qty', q);
    tambah('KATEGORI', [kategori(pr), pl, ym], 'gmv_rb', rb);
    tambah('PRODUK_TREN', [pr, ym], 'qty', q);
    tambah('PRODUK_TREN', [pr, ym], 'gmv_rb', rb);
  });

  var pakaiProduk = function (pl) { return !!c[pl]; };
  (dash.produk || []).forEach(function (r) {
    var pl = r[0]; if (!pakaiProduk(pl)) return;
    tambah('PRODUK', [r[1], pl], 'baris', n(r[2]));
    tambah('PRODUK', [r[1], pl], 'qty', n(r[3]));
    tambah('PRODUK', [r[1], pl], 'gmv_rb', n(r[4]) / 1000);
    if (n(r[5])) tambah('PRODUK', [r[1], pl], 'retur_qty', n(r[5]));
    if (n(r[6])) tambah('PRODUK', [r[1], pl], 'retur_rb', n(r[6]) / 1000);
  });
  (dash.sku || []).forEach(function (r) {
    var pl = r[0]; if (!pakaiProduk(pl)) return;
    tambah('SKU', [r[1], pl], 'qty', n(r[2]));
    tambah('SKU', [r[1], pl], 'gmv_rb', n(r[3]) / 1000);
  });

  /* antrian = keadaan sekarang, tidak dibatasi tanggal cutover */
  var antrian = [], basi = 0;
  (dash.antrian || []).forEach(function (r) {
    var pl = r[0]; if (!c[pl]) return;
    var tgl = String(r[2] || '').slice(0, 10), bayar = String(r[3] || '').slice(0, 10) || tgl;
    var umur = bayar ? selisihHari(hariIni, bayar) : 0;
    var telat = Math.max(0, umur - batas);
    var dl = bayar ? tambahHari(bayar, batas) : '(tidak valid)';
    var ym = tgl.slice(0, 7), rb = n(r[8]) / 1000;
    if (r[10] && selisihHari(hariIni, String(r[10])) > 2) basi++;
    antrian.push([String(r[1]), tgl, pl, r[4] || '', r[5] || '(kosong)', dl, telat, 'perlu_kirim',
      n(r[6]), n(r[7]), Math.round(n(r[8])), r[9] || '']);
    tambah('BULAN', [ym, pl], 'antrian', 1);
    tambah('BULAN', [ym, pl], 'antrian_perlu_kirim', 1);
    tambah('BULAN', [ym, pl], 'belum', 1);
    if (telat > 0) {
      tambah('BULAN', [ym, pl], 'overdue', 1); tambah('BULAN', [ym, pl], 'overdue_rb', rb);
      tambah('BULAN', [ym, pl], 'overdue_nyata', 1); tambah('BULAN', [ym, pl], 'overdue_nyata_rb', rb);
    }
  });
  antrian.sort(function (a, b) { return (b[6] || 0) - (a[6] || 0); });

  var retur = [];
  (dash.retur || []).forEach(function (r) {
    var pl = r[0], tgl = String(r[2] || '').slice(0, 10);
    if (!ikut(pl, tgl)) return;
    retur.push([String(r[1]), tgl, pl, r[3] || '', r[4], '(dari status marketplace)', r[5] || '', r[6] || '(kosong)',
      n(r[7]), n(r[8]), Math.round(n(r[9])), r[10] || '']);
  });

  return {
    feed: feed.map(function (x) {
      var d = x.d.concat(['', '', '', '']).slice(0, 4);
      return [x.blok, d[0], d[1], d[2], d[3], x.m, r2(x.v)];
    }),
    antrian: antrian,
    retur: retur,
    info: { antrianBasi: basi, batasKirimHari: batas, dibuat: dash.dibuat || '' }
  };
}

/** apakah baris feed lama digantikan data unggahan */
function digantikan(r, c) {
  var blok = r[0];
  if (blok === 'BULAN' || blok === 'AGING') {
    var pl = r[2];
    if (!c[pl]) return false;
    if (blok === 'AGING') return true;                 /* umur antrian lama tidak dipakai lagi */
    if (METRIK_ANTRIAN.test(r[5])) return true;        /* antrian = keadaan sekarang */
    return String(r[1]).slice(0, 7) >= c[pl].slice(0, 7);
  }
  if (blok === 'HARIAN') return !!c[r[2]] && String(r[1]).slice(0, 10) >= c[r[2]];
  if (blok === 'KATEGORI') return !!c[r[2]] && String(r[3]) >= c[r[2]].slice(0, 7);
  return false;
}

/**
 * Gabungkan feed lama dengan data unggahan.
 * PRODUK_TREN lama tidak punya platform, jadi bulan >= cutover paling awal
 * dibuang seluruhnya dan diganti angka unggahan (platform tanpa cutover,
 * misalnya WhatsApp, hilang dari peta musim produk untuk bulan itu).
 * PRODUK & SKU lama tidak punya tanggal: dijumlah dengan unggahan yang
 * tanggalnya sesudah cutoff feed lama (lihat produkDari), jadi tidak dobel.
 */
function gabung(lama, baru, cutover) {
  var c = normCutover(cutover);
  var awal = cutoverPaling(c, 'min');
  var punyaData = {};
  (baru.cakupan || []).forEach(function (x) { if (n(x[1]) > 0) punyaData[x[0]] = 1; });
  /* platform tanpa satu pun pesanan unggahan tetap memakai feed lama,
     supaya dashboard tidak mendadak kosong */
  var aktif = {};
  Object.keys(c).forEach(function (p) { if (punyaData[p]) aktif[p] = c[p]; });
  var hasil = bangunBaru(baru, aktif, { batasKirimHari: baru.batasKirimHari, hariIni: baru.hariIni });
  var aw = cutoverPaling(aktif, 'min');

  var feed = [], ordLamaGanti = 0, ordBaru = 0;
  (lama.feed || []).forEach(function (r) {
    if (!r || !r[0]) return;
    if (r[0] === 'PRODUK_TREN' && aw && String(r[2]) >= aw.slice(0, 7)) return;
    if (digantikan(r, aktif)) { if (r[0] === 'BULAN' && r[5] === 'orders') ordLamaGanti += n(r[6]); return; }
    feed.push(r);
  });
  hasil.feed.forEach(function (r) { if (r[0] === 'BULAN' && r[5] === 'orders') ordBaru += n(r[6]); });
  var cutBaru = '';
  hasil.feed.forEach(function (r) { if (r[0] === 'HARIAN' && r[1] > cutBaru) cutBaru = r[1]; });
  feed = feed.map(function (r) {
    if (r[0] === 'META' && r[1] === 'cutoff' && cutBaru > String(r[2] || '')) return ['META', 'cutoff', cutBaru, '', '', 'teks', 0];
    /* jumlah pesanan terpantau: bulan yang digantikan ikut diganti angkanya */
    if (r[0] === 'META' && r[1] === 'orders' && (ordLamaGanti || ordBaru))
      return ['META', 'orders', r[2], r[3], r[4], r[5], Math.max(0, n(r[6]) - ordLamaGanti + ordBaru)];
    return r;
  });
  feed = feed.concat(hasil.feed);
  feed.push(['META', 'sumber', Object.keys(aktif).length ? 'gabungan' : 'lama', '', '', 'teks', 0]);

  var antrian = (lama.antrian || []).filter(function (r) { return !aktif[r[2]]; }).concat(hasil.antrian);
  antrian.sort(function (a, b) { return (Number(b[6]) || 0) - (Number(a[6]) || 0); });
  var retur = (lama.retur || []).filter(function (r) { return !(aktif[r[2]] && String(r[1]).slice(0, 10) >= aktif[r[2]]); })
    .concat(hasil.retur);
  retur.sort(function (a, b) { return a[1] < b[1] ? 1 : a[1] > b[1] ? -1 : 0; });

  return {
    feed: feed, antrian: antrian, retur: retur,
    info: {
      aktif: aktif,
      menunggu: Object.keys(c).filter(function (p) { return !aktif[p]; }),
      awal: awal,
      produkDari: baru.produk_dari || null,
      antrianBasi: hasil.info.antrianBasi,
      batasKirimHari: hasil.info.batasKirimHari,
      dibuat: hasil.info.dibuat,
      cakupan: baru.cakupan || [],
      banding: bandingkan(lama.feed, baru.harian, aktif),
      hariKosong: hariKosong(baru.harian, aktif, baru.hariIni)
    }
  };
}

/**
 * Lama vs unggahan per platform, hanya pada tanggal yang dicakup keduanya:
 * dari cutover sampai cutoff feed lama (atau tanggal unggahan terakhir, mana
 * yang lebih awal). Tanpa batas ini, feed lama yang berhenti 15 Des akan
 * tampak "kurang" dibanding unggahan yang sudah sampai 23 Des.
 * Lama = semua yang ditempel ke Database Order (pesanan batal ikut);
 * unggahan = pesanan bukan batal & bukan belum bayar, batal dihitung terpisah.
 */
function bandingkan(feedLama, harianBaru, aktif) {
  var c = normCutover(aktif), cutLama = metaLama(feedLama).cutoff || '', akhirBaru = {}, out = {};
  (harianBaru || []).forEach(function (r) {
    var t = String(r[0]).slice(0, 10), pl = r[1];
    if (c[pl] && t >= c[pl] && (!akhirBaru[pl] || t > akhirBaru[pl])) akhirBaru[pl] = t;
  });
  Object.keys(c).forEach(function (pl) {
    var sampai = [cutLama, akhirBaru[pl] || ''].sort()[0];
    if (!sampai || sampai < c[pl]) return;
    out[pl] = { platform: pl, dari: c[pl], sampai: sampai, lama: { orders: 0, gmv_rb: 0 }, baru: { orders: 0, gmv_rb: 0, cancel: 0, belum_bayar: 0 } };
  });
  (feedLama || []).forEach(function (r) {
    if (!r || r[0] !== 'HARIAN') return;
    var o = out[r[2]], t = String(r[1]).slice(0, 10);
    if (!o || t < o.dari || t > o.sampai || (r[5] !== 'orders' && r[5] !== 'gmv_rb')) return;
    o.lama[r[5]] += n(r[6]);
  });
  (harianBaru || []).forEach(function (r) {
    var o = out[r[1]], t = String(r[0]).slice(0, 10), st = r[2];
    if (!o || t < o.dari || t > o.sampai) return;
    if (st === 'batal') o.baru.cancel += n(r[3]);
    else if (st === 'belum_bayar') o.baru.belum_bayar += n(r[3]);
    else { o.baru.orders += n(r[3]); o.baru.gmv_rb += n(r[6]) / 1000; }
  });
  return Object.keys(out).sort().map(function (k) { return out[k]; });
}

/** Tanggal tanpa satu pun pesanan unggahan sejak cutover (tanda ada hari yang belum diunggah). */
function hariKosong(harian, aktif, hariIni) {
  var c = normCutover(aktif), ada = {}, akhir = {};
  (harian || []).forEach(function (r) {
    var t = String(r[0]).slice(0, 10), pl = r[1];
    if (!c[pl] || t < c[pl]) return;
    (ada[pl] = ada[pl] || {})[t] = 1;
    if (!akhir[pl] || t > akhir[pl]) akhir[pl] = t;
  });
  var out = {};
  Object.keys(c).forEach(function (pl) {
    var sampai = akhir[pl]; if (!sampai) return;
    var kosong = [];
    for (var t = c[pl]; t <= sampai && kosong.length < 62; t = tambahHari(t, 1)) if (!(ada[pl] || {})[t]) kosong.push(t);
    out[pl] = { kosong: kosong, terakhir: sampai, jedaHari: hariIni ? Math.max(0, selisihHari(hariIni, sampai)) : null };
  });
  return out;
}

var api = { kategori: kategori, normCutover: normCutover, produkDari: produkDari, metaLama: metaLama,
  bangunBaru: bangunBaru, gabung: gabung, bandingkan: bandingkan, hariKosong: hariKosong, KAT_RULES: KAT_RULES };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.SalesFeedGabung = api;

})(typeof window !== 'undefined' ? window : this);
