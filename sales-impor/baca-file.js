/**
 * Floral.id — baca file export marketplace (xlsx / csv) jadi
 * [{ name, rows: [[...], ...] }] untuk SalesImporCore.parseFile().
 *
 * xlsx dibaca dengan ExcelJS (vendor/exceljs.min.js, MIT). csv dibaca
 * sendiri supaya semua sel tetap teks: Order ID TikTok 18 digit tidak
 * boleh jadi angka, karena presisinya hilang.
 */
(function (root) {
  'use strict';

  /** Tanggal dari ExcelJS memakai UTC untuk jam dinding di sel; jadikan jam lokal. */
  function jamDinding(d) {
    return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(),
      d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
  }

  function nilaiSel(v, info) {
    if (v === null || v === undefined) return '';
    if (Object.prototype.toString.call(v) === '[object Date]') return isNaN(v.getTime()) ? '' : jamDinding(v);
    if (typeof v === 'number') {
      if (Math.abs(v) >= 1e15) info.angkaBesar++;   // kemungkinan ID yang sudah rusak di file
      return v;
    }
    if (typeof v === 'string' || typeof v === 'boolean') return v;
    if (v.richText) return v.richText.map(function (t) { return t.text; }).join('');
    if (v.formula !== undefined || v.sharedFormula !== undefined) return nilaiSel(v.result, info);
    if (v.text !== undefined) return v.text;
    if (v.error) return '';
    return String(v);
  }

  /**
   * Muat xlsx ke ExcelJS.Workbook. Export TikTok menulis tiap sel sebagai <row>
   * sendiri dengan nomor baris yang sama (<row r="1">A1</row><row r="1">B1</row>...).
   * ExcelJS hanya menyimpan <row> terakhir, jadi potongannya disatukan dulu.
   */
  function muatWorkbook(ExcelJS, buf, opsi) {
    var wb = new ExcelJS.Workbook(), x = wb.xlsx, asli = x.reconcile;
    x.reconcile = function (model) {
      (model.worksheets || []).forEach(function (ws) {
        if (!ws || !ws.rows) return;
        var per = {}, hasil = [];
        ws.rows.forEach(function (r) {
          var ada = per[r.number];
          if (ada) ada.cells = (ada.cells || []).concat(r.cells || []);
          else { per[r.number] = r; hasil.push(r); }
        });
        ws.rows = hasil;
      });
      return asli.apply(this, arguments);
    };
    return x.load(buf, opsi).then(function () { return wb; });
  }

  /** ExcelJS.Workbook yang sudah di-load -> daftar sheet. */
  function dariWorkbook(wb) {
    var info = { angkaBesar: 0 };
    var sheets = [];
    wb.eachSheet(function (ws) {
      var rows = [];
      var nKolom = ws.columnCount || 0;
      for (var r = 1; r <= ws.rowCount; r++) {
        var row = ws.getRow(r), out = [];
        for (var c = 1; c <= nKolom; c++) out.push(nilaiSel(row.getCell(c).value, info));
        while (out.length && out[out.length - 1] === '') out.pop();
        rows.push(out);
      }
      while (rows.length && !rows[rows.length - 1].length) rows.pop();
      sheets.push({ name: ws.name, rows: rows });
    });
    return { sheets: sheets, angkaBesar: info.angkaBesar };
  }

  /** CSV (koma, titik koma, atau tab) -> satu sheet, semua sel teks. */
  function dariCsv(teks, nama) {
    teks = String(teks || '').replace(/^\ufeff/, '');
    var barisPertama = teks.split(/\r?\n/, 1)[0] || '';
    var hitung = function (ch) { return barisPertama.split(ch).length - 1; };
    var pemisah = [',', ';', '\t'].sort(function (a, b) { return hitung(b) - hitung(a); })[0];
    var rows = [], row = [], sel = '', kutip = false;
    for (var i = 0; i < teks.length; i++) {
      var ch = teks[i];
      if (kutip) {
        if (ch === '"') {
          if (teks[i + 1] === '"') { sel += '"'; i++; } else kutip = false;
        } else sel += ch;
      } else if (ch === '"') kutip = true;
      else if (ch === pemisah) { row.push(sel); sel = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && teks[i + 1] === '\n') i++;
        row.push(sel); rows.push(row); row = []; sel = '';
      } else sel += ch;
    }
    if (sel !== '' || row.length) { row.push(sel); rows.push(row); }
    while (rows.length && rows[rows.length - 1].join('') === '') rows.pop();
    return { sheets: [{ name: nama || 'csv', rows: rows }], angkaBesar: 0 };
  }

  var api = { muatWorkbook: muatWorkbook, dariWorkbook: dariWorkbook, dariCsv: dariCsv, jamDinding: jamDinding };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SalesBacaFile = api;
})(typeof window !== 'undefined' ? window : this);
