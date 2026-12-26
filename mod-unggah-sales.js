/* Halaman "Unggah Marketplace" — Portal Floral.id, modul Sales & Operasional
   Admin sales mengunggah export pesanan Shopee / TikTok Shop dan laporan
   penghasilan / settlement. File dibaca di browser (tidak dikirim ke mana pun
   selain Supabase), dikenali dari header-nya, lalu disimpan lewat RPC
   impor_sales_batch: baris dengan kunci sama diperbarui, bukan digandakan,
   dan sel kosong tidak menghapus isi lama.

   Dipanggil index.html:
     GAMBAR.unggah  -> window.__UNGGAH.html()
     setelah render -> window.__UNGGAH.pasang(elemenHalaman)
   Supabase client: window.__FL.sb (dipasang di skrip modul index.html). */
(function () {
  "use strict";

  var CORE = function () { return window.SalesImporCore; };
  var BACA = function () { return window.SalesBacaFile; };
  var POTONG = 500;               // baris per panggilan RPC
  var MAKS_MB = 40;

  var S = { files: [], sibuk: false, log: null, harian: null, galatDb: "", boleh: null, el: null, muatAwal: false };
  var nomor = 0;

  /* ---------- util ---------- */
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]; }); }
  function fmt(n) { return (Math.round(Number(n) || 0)).toLocaleString("id-ID"); }
  function rp(n) { return "Rp " + fmt(n); }
  var BLN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Ags", "Sep", "Okt", "Nov", "Des"];
  function tgl(s) { s = String(s || ""); if (s.length < 10) return "—";
    return parseInt(s.slice(8, 10), 10) + " " + BLN[parseInt(s.slice(5, 7), 10) - 1] + " " + s.slice(0, 4); }
  function rentang(a, b) { return !a ? "—" : (a === b ? tgl(a) : tgl(a) + " – " + tgl(b)); }
  function sb() { return window.__FL && window.__FL.sb; }

  var JENIS = {
    SHOPEE_ORDER: "Pesanan Shopee", TIKTOK_ORDER: "Pesanan TikTok",
    SHOPEE_INCOME: "Penghasilan Shopee", TIKTOK_SETTLEMENT: "Settlement TikTok"
  };

  /* ExcelJS (vendor/exceljs.min.js, ~1 MB) hanya dimuat saat halaman ini dipakai. */
  var janjiExcel = null;
  function muatExcel() {
    if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
    if (janjiExcel) return janjiExcel;
    janjiExcel = new Promise(function (ok, gagal) {
      var s = document.createElement("script");
      s.src = "vendor/exceljs.min.js";
      s.onload = function () { window.ExcelJS ? ok(window.ExcelJS) : gagal(new Error("ExcelJS tidak termuat")); };
      s.onerror = function () { janjiExcel = null; gagal(new Error("Gagal memuat pembaca Excel")); };
      document.head.appendChild(s);
    });
    return janjiExcel;
  }

  /* ---------- baca & ringkas satu file ---------- */
  function ringkas(res) {
    var C = CORE(), r = { periode: ["", ""], status: {} };
    function catat(d) { var s = C.ymd(d); if (!s) return;
      if (!r.periode[0] || s < r.periode[0]) r.periode[0] = s;
      if (!r.periode[1] || s > r.periode[1]) r.periode[1] = s; }
    if (res.kind === "order") {
      r.pesanan = res.headers.length;
      r.baris = res.records.length;
      r.nilai = 0; r.tanpaTanggal = 0;
      res.records.forEach(function (x) {
        catat(x.tanggal_order);
        if (!x.tanggal_order) r.tanpaTanggal++;
        if (x.status !== "batal" && x.status !== "belum_bayar") r.nilai += Number(x.subtotal || 0);
      });
      res.headers.forEach(function (h) { r.status[h.status || "lainnya"] = (r.status[h.status || "lainnya"] || 0) + 1; });
    } else {
      r.baris = res.records.length; r.cair = 0;
      res.records.forEach(function (x) { catat(x.tanggal_cair); r.cair += Number(x.jumlah_cair || 0); });
    }
    return r;
  }

  function bacaBuffer(file) {
    if (file.arrayBuffer) return Promise.resolve().then(function () { return file.arrayBuffer(); });
    return new Promise(function (ok, gagal) {
      var fr = new FileReader();
      fr.onload = function () { ok(fr.result); };
      fr.onerror = function () { gagal(fr.error || new Error("File tidak bisa dibaca")); };
      fr.readAsArrayBuffer(file);
    });
  }

  function bacaSatu(f) {
    var file = f.file;
    if (file.size > MAKS_MB * 1048576) return Promise.reject(new Error("File lebih dari " + MAKS_MB + " MB"));
    var csv = /\.csv$/i.test(file.name);
    if (/\.xls$/i.test(file.name)) return Promise.reject(new Error("Format .xls lama belum didukung. Ekspor ulang sebagai .xlsx"));
    if (!csv && !/\.xlsx$/i.test(file.name)) return Promise.reject(new Error("Hanya file .xlsx atau .csv"));
    return bacaBuffer(file).then(function (buf) {
      if (csv) return BACA().dariCsv(new TextDecoder("utf-8").decode(buf), file.name);
      return muatExcel().then(function (ExcelJS) {
        var wb = new ExcelJS.Workbook();
        return wb.xlsx.load(buf).then(function () { return BACA().dariWorkbook(wb); });
      });
    }).then(function (hasil) {
      var res = CORE().parseFile(hasil.sheets, { dayFirst: true });
      if (res.error) throw new Error(res.error);
      if (!res.records.length) throw new Error("File dikenali sebagai " + (JENIS[res.type] || res.type) + ", tapi tidak ada baris data.");
      f.res = res;
      f.jenis = res.type;
      f.ringkas = ringkas(res);
      f.peringatan = [];
      if (res.truncatedWarning) f.peringatan.push("Isinya tepat 1.000 baris. Cek apakah export terpotong.");
      if (hasil.angkaBesar) f.peringatan.push(hasil.angkaBesar + " sel berisi angka 15+ digit. Kalau itu nomor pesanan, digitnya mungkin sudah rusak di file; ekspor ulang dari Seller Center tanpa dibuka-simpan di Excel.");
      if (f.ringkas.tanpaTanggal) f.peringatan.push(fmt(f.ringkas.tanpaTanggal) + " baris tanpa tanggal pesanan.");
      f.status = "siap";
    });
  }

  function tambahFile(list) {
    Array.prototype.forEach.call(list || [], function (file) {
      var f = { id: ++nomor, file: file, nama: file.name, status: "membaca", pesan: "" };
      S.files.push(f);
      Promise.resolve().then(function () { return bacaSatu(f); }).catch(function (e) { f.status = "gagal"; f.pesan = e.message || String(e); })
        .then(gambar);
    });
    gambar();
  }

  /* ---------- simpan ---------- */
  /* waktu file diunduh; dipakai server untuk mengenali file yang lebih lama */
  function waktuFile(file) { var t = Number(file && file.lastModified); return t > 0 ? new Date(t).toISOString() : null; }
  function kirim(tabel, baris, f, jumlah) {
    var i = 0, kiriman = CORE().potongKiriman(baris, POTONG, waktuFile(f.file)), namaFile = f.nama;
    function lanjut() {
      if (i >= kiriman.length) return Promise.resolve(jumlah);
      var potong = kiriman[i];
      return sb().rpc("impor_sales_batch", { p_tabel: tabel, p_baris: potong, p_file: namaFile }).then(function (r) {
        if (r.error) throw new Error(r.error.message);
        jumlah.baru += r.data.baru; jumlah.diperbarui += r.data.diperbarui; jumlah.tetap += r.data.tetap;
        jumlah.dilewati += r.data.dilewati || 0;
        i++;
        return lanjut();
      });
    }
    return lanjut();
  }

  function simpanSatu(f) {
    var C = CORE(), res = f.res;
    f.status = "menyimpan"; gambar();
    var hasil = {}, nol = function () { return { baru: 0, diperbarui: 0, tetap: 0, dilewati: 0 }; };
    var jalan;
    if (res.kind === "order") {
      hasil.baris = nol(); hasil.pesanan = nol();
      jalan = kirim("sales_order_line", C.untukDb(C.ORDER_COLUMNS, res.records), f, hasil.baris)
        .then(function () { return kirim("sales_order_header", C.untukDb(C.ORDER_HEADER_COLUMNS, res.headers), f, hasil.pesanan); });
    } else {
      hasil.transaksi = nol();
      jalan = kirim("sales_settlement", C.untukDb(C.SETTLEMENT_COLUMNS, res.records), f, hasil.transaksi);
    }
    return jalan.then(function () {
      f.hasil = hasil; f.status = "tersimpan";
      return sb().rpc("catat_impor_sales", { p_file: f.nama, p_jenis: f.jenis, p_baris: res.records.length, p_ringkasan: hasil });
    }).then(function (r) {
      if (r && r.error) f.pesan = "Data tersimpan, tapi riwayat unggah gagal dicatat: " + r.error.message;
    }).catch(function (e) {
      f.status = "gagal-simpan";
      f.pesan = pesanDb(e.message || String(e)) + " Baris yang sudah terkirim aman; unggah ulang file ini untuk melanjutkan.";
    });
  }

  function simpanSemua() {
    if (S.sibuk || !sb() || S.boleh === false) return;
    var antre = S.files.filter(function (f) { return f.status === "siap" || f.status === "gagal-simpan"; });
    if (!antre.length) return;
    S.sibuk = true; gambar();
    antre.reduce(function (p, f) { return p.then(function () { return simpanSatu(f); }); }, Promise.resolve())
      .then(function () { S.sibuk = false; return muatRiwayat(); })
      .then(gambar);
  }

  function pesanDb(m) {
    if (/impor_sales_batch|catat_impor_sales|function .* does not exist|Could not find the function/i.test(m))
      return "Tabel impor sales belum dipasang di Supabase.";
    if (/tidak punya akses/i.test(m)) return "Akun ini belum punya akses impor sales. Minta owner membuka modul sales untuk akunmu.";
    return "Gagal menyimpan: " + m + ".";
  }

  /* cap "Diperbarui" di judul halaman: waktu unggah terakhir, bukan waktu feed Google Sheets */
  function setCap(hal, waktu) { if (window.__setCapHalaman) window.__setCapHalaman(hal, waktu); }

  /* ---------- data yang sudah masuk ---------- */
  function muatRiwayat() {
    if (!sb()) return Promise.resolve();
    var dari = new Date(Date.now() - 13 * 86400000);
    var dariS = dari.getFullYear() + "-" + ("0" + (dari.getMonth() + 1)).slice(-2) + "-" + ("0" + dari.getDate()).slice(-2);
    return Promise.all([
      sb().from("sales_import_log").select("waktu,nama_file,jenis_file,baris_terbaca,ringkasan").order("waktu", { ascending: false }).limit(15),
      sb().from("v_sales_harian").select("*").gte("tanggal", dariS).order("tanggal", { ascending: false }),
      sb().rpc("boleh_impor_sales")
    ]).then(function (r) {
      /* Tab ini tampil untuk siapa pun yang bisa membaca feed sales, tapi hak
         menyimpan diatur terpisah di Supabase (profiles.role/moduls). */
      S.boleh = r[2] && !r[2].error ? r[2].data === true : null;
      var e = r[0].error || r[1].error;
      if (e) { S.galatDb = /does not exist|schema cache|Could not find/i.test(e.message || "") ?
        "Tabel impor sales belum dipasang di Supabase, jadi file belum bisa disimpan. Pratinjau tetap bisa dipakai untuk mengecek file." :
        "Riwayat belum bisa dibaca: " + e.message; return; }
      S.galatDb = ""; S.log = r[0].data || []; S.harian = r[1].data || [];
      var ps = S.log.filter(function (x) { return /_ORDER$/.test(x.jenis_file); })[0];
      setCap("unggah", ps ? ps.waktu : "");
    }).catch(function (e) { S.galatDb = "Riwayat belum bisa dibaca: " + (e.message || e); });
  }

  /* ---------- tampilan ---------- */
  var CSS = ".ung-drop{display:block;border:2px dashed var(--line);border-radius:14px;padding:26px 18px;text-align:center;background:var(--surface-2);cursor:pointer}"
    + ".ung-drop.aktif{border-color:var(--rose);background:var(--surface)}"
    + ".ung-drop b{display:block;font-size:15px;margin-bottom:4px}.ung-drop span{font-size:12.5px;color:var(--muted)}"
    + ".ung-aksi{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}"
    + ".ung-btn{appearance:none;border:1px solid var(--line);background:var(--surface);color:var(--ink);font:600 13px var(--body);padding:9px 14px;border-radius:10px;cursor:pointer}"
    + ".ung-btn.utama{background:var(--pill);color:var(--pill-ink);border-color:transparent}"
    + ".ung-btn[disabled]{opacity:.5;cursor:default}"
    + ".ung-file{border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin-top:10px;background:var(--surface)}"
    + ".ung-file h4{margin:0 0 4px;font-size:14px;word-break:break-all}"
    + ".ung-file .meta{font-size:12.5px;color:var(--ink-2)}"
    + ".ung-file .peringatan{font-size:12.5px;color:var(--warn);margin-top:6px}"
    + ".ung-file .galat{font-size:12.5px;color:var(--crit);margin-top:6px}"
    + ".ung-file .ok{font-size:12.5px;color:var(--ok, #2f7a4f);margin-top:6px}"
    + ".ung-file .hapus{float:right;border:0;background:none;color:var(--muted);cursor:pointer;font-size:12px}";
  function pasangCss() {
    if (document.getElementById("ung-css")) return;
    var s = document.createElement("style"); s.id = "ung-css"; s.textContent = CSS; document.head.appendChild(s);
  }

  var LABEL_STATUS = { belum_bayar: "belum bayar", perlu_dikirim: "perlu dikirim", dikirim: "dikirim",
    selesai: "selesai", batal: "batal", retur: "retur", lainnya: "lainnya" };

  /* file yang lebih lama dari data tersimpan: tidak menimpa, tapi harus kelihatan */
  function pesanLama(j) { return j && j.dilewati ? '<div class="peringatan">' + fmt(j.dilewati) + " data di file ini lebih lama dari yang tersimpan, jadi tidak dipakai.</div>" : ""; }

  function kartuFile(f) {
    var h = '<div class="ung-file">';
    if (!S.sibuk && f.status !== "menyimpan") h += '<button type="button" class="hapus" data-hapus="' + f.id + '">Hapus dari daftar</button>';
    h += "<h4>" + esc(f.nama) + "</h4>";
    if (f.status === "membaca") return h + '<div class="meta">Membaca file…</div></div>';
    if (f.status === "gagal") return h + '<div class="galat">' + esc(f.pesan) + "</div></div>";
    var r = f.ringkas, jenis = JENIS[f.jenis] || f.jenis;
    if (f.res.kind === "order") {
      var st = Object.keys(r.status).map(function (k) { return fmt(r.status[k]) + " " + (LABEL_STATUS[k] || k); }).join(", ");
      h += '<div class="meta"><b>' + esc(jenis) + "</b> · " + fmt(r.pesanan) + " pesanan · " + fmt(r.baris) + " baris SKU · tanggal pesanan " + esc(rentang(r.periode[0], r.periode[1])) + "</div>";
      h += '<div class="meta">Nilai produk (tanpa batal dan belum bayar): ' + rp(r.nilai) + " · " + esc(st) + "</div>";
    } else {
      h += '<div class="meta"><b>' + esc(jenis) + "</b> · " + fmt(r.baris) + " transaksi · dana cair " + esc(rentang(r.periode[0], r.periode[1])) + " · total " + rp(r.cair) + "</div>";
    }
    (f.peringatan || []).forEach(function (p) { h += '<div class="peringatan">' + esc(p) + "</div>"; });
    if (f.status === "menyimpan") h += '<div class="meta">Menyimpan…</div>';
    if (f.status === "tersimpan") {
      var x = f.hasil, bag = [];
      Object.keys(x).forEach(function (k) { bag.push(k + ": " + fmt(x[k].baru) + " baru, " + fmt(x[k].diperbarui) + " diperbarui, " + fmt(x[k].tetap) + " sudah ada"); });
      h += '<div class="ok">Tersimpan. ' + esc(bag.join(" · ")) + "</div>" + pesanLama(x.pesanan || x.transaksi);
    }
    if (f.pesan && f.status !== "gagal") h += '<div class="galat">' + esc(f.pesan) + "</div>";
    return h + "</div>";
  }

  function tabelHarian() {
    if (!S.harian || !S.harian.length) return '<p class="sub">Belum ada data pesanan 14 hari terakhir.</p>';
    var h = '<div class="tblwrap"><table><thead><tr><th>Tanggal</th><th>Marketplace</th><th class="n">Pesanan</th><th class="n">Batal</th><th class="n">Qty</th><th class="n">Nilai produk</th></tr></thead><tbody>';
    S.harian.forEach(function (r) {
      h += "<tr><td>" + esc(tgl(r.tanggal)) + "</td><td>" + esc(r.platform === "tiktok" ? "TikTok" : r.platform === "shopee" ? "Shopee" : r.platform)
        + '</td><td class="n">' + fmt(r.pesanan) + '</td><td class="n">' + fmt(r.batal) + '</td><td class="n">' + fmt(r.qty)
        + '</td><td class="n">' + rp(r.nilai_produk) + "</td></tr>";
    });
    return h + "</tbody></table></div>";
  }

  function tabelLog() {
    if (!S.log || !S.log.length) return '<p class="sub">Belum ada file yang diunggah.</p>';
    var h = '<div class="tblwrap"><table><thead><tr><th>Waktu</th><th>File</th><th>Jenis</th><th class="n">Baris</th></tr></thead><tbody>';
    S.log.forEach(function (r) {
      var w = new Date(r.waktu);
      h += "<tr><td>" + esc(w.toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }))
        + "</td><td>" + esc(r.nama_file) + "</td><td>" + esc(JENIS[r.jenis_file] || r.jenis_file) + '</td><td class="n">' + fmt(r.baris_terbaca) + "</td></tr>";
    });
    return h + "</tbody></table></div>";
  }

  function html() {
    pasangCss();
    var siap = S.files.filter(function (f) { return f.status === "siap" || f.status === "gagal-simpan"; }).length;
    var membaca = S.files.some(function (f) { return f.status === "membaca"; });
    var h = '<div class="panel"><h3>Unggah export marketplace</h3>'
      + '<p class="sub">Pilih file hasil export Seller Center: pesanan Shopee (Order.all…xlsx), pesanan TikTok Shop (All order…xlsx/csv), '
      + "Laporan Penghasilan Shopee, atau settlement TikTok. Jenis file dikenali otomatis dari kolomnya. "
      + "File yang sama boleh diunggah lagi: pesanan yang sudah ada hanya diperbarui, tidak digandakan.</p>"
      + '<label class="ung-drop" data-drop="1"><b>Taruh file di sini atau klik untuk memilih</b>'
      + "<span>.xlsx atau .csv · boleh beberapa file sekaligus · data pembeli (nama, telepon, alamat) tidak disimpan</span>"
      + '<input type="file" multiple accept=".xlsx,.csv" hidden data-pilih="1"></label>';
    if (S.galatDb) h += '<div class="note" style="margin-top:12px">' + esc(S.galatDb) + "</div>";
    else if (S.boleh === false) h += '<div class="note" style="margin-top:12px">Akun ini bisa melihat pratinjau, tapi belum punya akses menyimpan data sales. Minta owner membuka modul sales untuk akunmu.</div>';
    S.files.forEach(function (f) { h += kartuFile(f); });
    if (S.files.length) {
      h += '<div class="ung-aksi"><button type="button" class="ung-btn utama" data-simpan="1"' + ((!siap || S.sibuk || membaca || !sb() || S.boleh === false) ? " disabled" : "") + ">"
        + (S.sibuk ? "Menyimpan…" : "Simpan " + siap + " file ke database") + "</button>"
        + '<button type="button" class="ung-btn" data-kosong="1"' + (S.sibuk ? " disabled" : "") + ">Kosongkan daftar</button></div>";
    }
    h += "</div>";
    h += '<div class="grid2" style="margin-top:18px"><div class="panel"><h3>Data pesanan yang sudah masuk</h3><p class="sub">14 hari terakhir, per tanggal pesanan.</p>'
      + (S.harian ? tabelHarian() : '<p class="sub">Memuat…</p>') + "</div>"
      + '<div class="panel"><h3>Riwayat unggah</h3><p class="sub">15 file terakhir.</p>' + (S.log ? tabelLog() : '<p class="sub">Memuat…</p>') + "</div></div>";
    return h;
  }

  function gambar() {
    var el = document.getElementById("p-unggah");
    if (!el || el.hidden) return;
    el.innerHTML = html();
    pasang(el);
  }

  function pasang(el) {
    S.el = el;
    if (!S.muatAwal) { S.muatAwal = true; muatRiwayat().then(gambar); }
    if (el.__ungTerpasang) return;
    el.__ungTerpasang = true;
    el.addEventListener("change", function (e) {
      if (e.target && e.target.matches("[data-pilih]")) { tambahFile(e.target.files); e.target.value = ""; }
    });
    el.addEventListener("click", function (e) {
      var t = e.target.closest("button"); if (!t) return;
      if (t.hasAttribute("data-simpan")) simpanSemua();
      else if (t.hasAttribute("data-kosong")) { S.files = []; gambar(); }
      else if (t.hasAttribute("data-hapus")) { var id = +t.getAttribute("data-hapus");
        S.files = S.files.filter(function (f) { return f.id !== id; }); gambar(); }
    });
    el.addEventListener("dragover", function (e) { var d = e.target.closest("[data-drop]"); if (!d) return; e.preventDefault(); d.classList.add("aktif"); });
    el.addEventListener("dragleave", function (e) { var d = e.target.closest("[data-drop]"); if (d) d.classList.remove("aktif"); });
    el.addEventListener("drop", function (e) { var d = e.target.closest("[data-drop]"); if (!d) return; e.preventDefault(); d.classList.remove("aktif");
      tambahFile(e.dataTransfer && e.dataTransfer.files); });
  }

  window.__UNGGAH = { html: html, pasang: pasang,
    /* dipakai juga oleh mod-resi.js */
    alat: { esc: esc, fmt: fmt, tgl: tgl, muatExcel: muatExcel, bacaBuffer: bacaBuffer, pasangCss: pasangCss, waktuFile: waktuFile, pesanLama: pesanLama, setCap: setCap } };
})();
