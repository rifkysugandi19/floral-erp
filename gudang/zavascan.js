/**
 * Floral.id — baca export Zavascan dan file "Padanan kode produk" jadi baris
 * siap simpan. Masukannya sheets dari SalesBacaFile.dariWorkbook().
 * Dipakai di browser dan Node. Tidak menyentuh jaringan.
 */
(function (root) {
  'use strict';

  function teks(v) { return v === null || v === undefined ? '' : String(v).replace(/\s+/g, ' ').trim(); }
  function dua(n) { return ('0' + n).slice(-2); }
  function isTgl(v) { return Object.prototype.toString.call(v) === '[object Date]'; }

  /** Tanggal dan jam di dua sel -> 'YYYY-MM-DD HH:MM:SS', atau null kalau kosong. */
  function waktu(tgl, jam) {
    var t = '', j = '';
    if (isTgl(tgl)) {
      t = tgl.getFullYear() + '-' + dua(tgl.getMonth() + 1) + '-' + dua(tgl.getDate());
      j = dua(tgl.getHours()) + ':' + dua(tgl.getMinutes()) + ':' + dua(tgl.getSeconds());
    } else t = teks(tgl).slice(0, 10);
    if (!t || t === '-') return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) throw new Error('Tanggal tidak dikenal: ' + t);
    if (isTgl(jam)) j = dua(jam.getHours()) + ':' + dua(jam.getMinutes()) + ':' + dua(jam.getSeconds());
    else if (teks(jam) && teks(jam) !== '-') j = teks(jam);
    if (/^\d{1,2}:\d{2}$/.test(j)) j += ':00';
    if (!j) j = '00:00:00';
    if (!/^\d{1,2}:\d{2}:\d{2}$/.test(j)) throw new Error('Jam tidak dikenal: ' + j);
    return t + ' ' + (j.length === 7 ? '0' + j : j);
  }

  var PLATFORM = { 'tiktok shop': 'tiktok', 'tiktok': 'tiktok', 'shopee': 'shopee', 'manual': 'manual' };
  var TAHAP = { 'New Order': 'waktu_pesanan', 'Scan Resi': 'waktu_scan', 'Scan Packing': 'waktu_packing',
    'Shipping': 'waktu_kirim', 'Delivered': 'waktu_sampai', 'Completed': 'waktu_selesai',
    'Retur Transit': 'waktu_retur', 'Scan Retur': 'waktu_scan_retur',
    'Cancel Transit': 'waktu_batal', 'Scan Dibatalkan': 'waktu_scan_batal' };

  function kolomDari(baris) {
    var k = {};
    (baris || []).forEach(function (v, i) { v = teks(v); if (v && k[v] === undefined) k[v] = i; });
    return k;
  }

  function kenal(sheets) {
    for (var s = 0; s < sheets.length; s++) {
      var r = sheets[s].rows, k = kolomDari(r[0]);
      if (k['No Resi'] !== undefined && k['Detail Produk'] !== undefined && k['Scan Packing'] !== undefined) return 'ZAVASCAN';
      if (sheets[s].name === 'Kode Induk') return 'KODE_PRODUK';
    }
    return null;
  }

  function bacaZavascan(sheets) {
    var sheet = sheets.filter(function (s) { return kolomDari(s.rows[0])['No Resi'] !== undefined; })[0];
    if (!sheet) throw new Error('Kolom No Resi tidak ditemukan.');
    var h = kolomDari(sheet.rows[0]), kurang = ['No Resi', 'Marketplace', 'Status Terakhir', 'Detail Produk']
      .concat(Object.keys(TAHAP)).filter(function (n) { return h[n] === undefined; });
    if (kurang.length) throw new Error('Kolom tidak ditemukan: ' + kurang.join(', ') + '. Format export Zavascan mungkin berubah.');
    // baris kedua: SKU, Nama, Variasi, Jumlah di bawah "Detail Produk"
    var d = h['Detail Produk'], sub = (sheet.rows[1] || []).slice(d, d + 4).map(teks).join('|');
    if (sub !== 'SKU|Nama|Variasi|Jumlah') throw new Error('Susunan kolom Detail Produk berubah.');

    var hasil = [], peta = {}, kini = null, peringatan = [], tanpaIsi = 0;
    sheet.rows.slice(2).forEach(function (r, n) {
      var no = teks(r[h['No Resi']]).toUpperCase();
      if (no) {
        var mp = teks(r[h.Marketplace]), pf = PLATFORM[mp.toLowerCase()];
        if (!pf) throw new Error('Marketplace tidak dikenal: ' + (mp || '(kosong)') + ' di baris ' + (n + 3));
        var kunci = pf + '|' + no;
        // sel yang digabung ke bawah mengulang nomor resi yang sama: itu isi berikutnya
        if (!kini || kini.kunci !== kunci) {
          if (peta[kunci]) throw new Error('Resi ' + no + ' muncul dua kali di file.');
          var x = { platform: pf, no_resi: no, toko: teks(r[h['Nama Toko']]) || null, kurir: teks(r[h.Kurir]) || null,
            status_zavascan: teks(r[h['Status Terakhir']]) || null, items: [] };
          Object.keys(TAHAP).forEach(function (t) {
            try { x[TAHAP[t]] = waktu(r[h[t]], r[h[t] + 1]); }
            catch (e) { throw new Error('Resi ' + no + ', kolom ' + t + ': ' + e.message); }
          });
          kini = { kunci: kunci, x: x }; peta[kunci] = x; hasil.push(x);
        }
      }
      if (!kini) return;
      var sku = teks(r[d]), nama = teks(r[d + 1]), varian = teks(r[d + 2]), jml = teks(r[d + 3]);
      if (!sku && !nama && !varian && !jml) return;
      if (typeof r[d] === 'number' && r[d] >= 1e15) throw new Error('SKU ID di resi ' + kini.x.no_resi + ' terbaca sebagai angka dan digitnya rusak. Export ulang dari Zavascan tanpa dibuka-simpan di Excel.');
      if (!/^[1-9]\d*$/.test(jml)) throw new Error('Jumlah tidak valid di resi ' + kini.x.no_resi + ': ' + (jml || '(kosong)'));
      kini.x.items.push({ sku: sku, nama: nama, varian: varian, jumlah: Number(jml) });
    });
    hasil.forEach(function (x) { if (!x.items.length) tanpaIsi++; });
    if (!hasil.length) throw new Error('File dikenali sebagai export Zavascan, tapi tidak ada resi.');
    if (tanpaIsi) peringatan.push(tanpaIsi + ' resi tanpa isi produk.');
    return { jenis: 'ZAVASCAN', resi: hasil, peringatan: peringatan };
  }

  /** Baris data sebuah sheet Padanan (header di baris 4) sebagai objek per judul kolom. */
  function tabel(sheets, nama, wajib) {
    var s = sheets.filter(function (x) { return x.name === nama; })[0];
    if (!s) throw new Error('Sheet "' + nama + '" tidak ada.');
    var hi = -1;
    for (var i = 0; i < Math.min(10, s.rows.length); i++) {
      var k = kolomDari(s.rows[i]);
      if (wajib.every(function (w) { return k[w] !== undefined; })) { hi = i; break; }
    }
    if (hi < 0) throw new Error('Judul kolom di sheet "' + nama + '" berubah. Yang dibutuhkan: ' + wajib.join(', '));
    var kol = kolomDari(s.rows[hi]);
    return s.rows.slice(hi + 1).map(function (r) {
      var o = {}; Object.keys(kol).forEach(function (j) { o[j] = teks(r[kol[j]]); }); return o;
    });
  }
  function kosongkan(v) { return v === '(kosong)' ? '' : v; }

  function bacaKodeProduk(sheets) {
    var produk = [], ada = {}, padanan = [], peringatan = [], galat = [];
    tabel(sheets, 'Kode Induk', ['Kode induk', 'Model', 'Warna']).forEach(function (r) {
      var kode = r['Kode induk'].toUpperCase();
      if (!kode) return;
      if (!/^[A-Z0-9]+(-[A-Z0-9]+)*$/.test(kode)) { galat.push('Kode induk "' + kode + '" hanya boleh huruf, angka, dan tanda hubung'); return; }
      if (ada[kode]) { galat.push('Kode induk ' + kode + ' ditulis dua kali'); return; }
      ada[kode] = true;
      var po = (r.PO || '').toLowerCase(), lt = r['Lead time (hari)'] || '';
      if (po && !/^(ya|tidak)$/.test(po)) galat.push('Kolom PO ' + kode + ' harus Ya atau Tidak');
      if (lt && !/^\d{1,3}$/.test(lt)) galat.push('Lead time ' + kode + ' harus angka');
      produk.push({ kode_induk: kode, model: r.Model || kode.split('-')[0], warna: r.Warna && r.Warna !== '-' ? r.Warna : null,
        kategori: r.Kategori || null, po: po ? po === 'ya' : null, lead_time_hari: /^\d{1,3}$/.test(lt) ? Number(lt) : null });
    });
    function cek(kode, dari) {
      kode = kode.toUpperCase();
      if (!ada[kode]) galat.push(dari + ': kode ' + kode + ' belum ada di sheet Kode Induk');
      return kode;
    }
    tabel(sheets, 'Padanan Zavascan', ['SKU di Zavascan', 'Varian di pesanan', 'Nama produk di marketplace', 'Kode induk usulan', 'Koreksi (isi kalau salah)']).forEach(function (r) {
      var sku = kosongkan(r['SKU di Zavascan']), kode = r['Koreksi (isi kalau salah)'] || r['Kode induk usulan'];
      if (!kode) return;
      padanan.push({ sku: sku, nama: r['Nama produk di marketplace'], varian: kosongkan(r['Varian di pesanan']),
        kode_induk: cek(kode, 'Padanan Zavascan'), ukuran: r.Ukuran || null });
    });
    var belum = 0;
    tabel(sheets, 'Isi Varian Bernomor', ['Nama varian di marketplace', 'Nama produk di marketplace', 'Kode induk (isi di sini)', 'ID SKU TikTok']).forEach(function (r) {
      var varian = r['Nama varian di marketplace']; if (!varian) return;
      if (!r['Kode induk (isi di sini)']) { belum++; return; }
      var kode = cek(r['Kode induk (isi di sini)'], 'Isi Varian Bernomor');
      (r['ID SKU TikTok'].match(/\d{12,}/g) || ['']).forEach(function (id) {
        padanan.push({ sku: id, nama: r['Nama produk di marketplace'], varian: varian, kode_induk: kode, ukuran: null });
      });
    });
    if (galat.length) throw new Error(galat.slice(0, 5).join('. ') + (galat.length > 5 ? '. Dan ' + (galat.length - 5) + ' masalah lain.' : '.'));
    if (belum) peringatan.push(belum + ' varian bernomor belum diisi kode induknya.');
    return { jenis: 'KODE_PRODUK', produk: produk, padanan: padanan, peringatan: peringatan };
  }

  function baca(sheets) {
    var j = kenal(sheets);
    if (j === 'ZAVASCAN') return bacaZavascan(sheets);
    if (j === 'KODE_PRODUK') return bacaKodeProduk(sheets);
    throw new Error('File tidak dikenali. Yang bisa dibaca: export Zavascan atau file Padanan kode produk.');
  }

  var api = { baca: baca, kenal: kenal, waktu: waktu };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GudangCore = api;
})(typeof window !== 'undefined' ? window : this);
