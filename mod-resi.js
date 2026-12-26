/* Halaman "Status Resi" — Portal Floral.id, modul Sales & Operasional
   Admin gudang mengunggah export Zavascan (dan penanggung jawab kode produk
   mengunggah file Padanan kode produk). File dibaca di browser, disimpan lewat
   RPC di migration 20261224130000. Halaman ini TIDAK mengubah stok.

   Dipanggil index.html:
     GAMBAR.resi    -> window.__RESI.html()
     setelah render -> window.__RESI.pasang(elemenHalaman)
   Gaya, pembaca Excel, dan pembaca file dipakai bersama dari mod-unggah-sales.js. */
(function () {
  "use strict";

  var POTONG = 500, MAKS_MB = 40;
  var S = { files: [], sibuk: false, muatAwal: false, galatDb: "", bolehResi: null, bolehKode: null, bolehSales: null, d: null };
  var nomor = 0;

  function A() { return window.__UNGGAH.alat; }
  function esc(s) { return A().esc(s); }
  function fmt(n) { return A().fmt(n); }
  function sb() { return window.__FL && window.__FL.sb; }

  var STATUS = [
    ["discan", "Discan, belum dipacking"], ["siap_kirim", "Siap kirim"], ["dikirim", "Dikirim"], ["sampai", "Sampai"], ["selesai", "Selesai"],
    ["retur_di_jalan", "Retur di jalan"], ["retur_diterima", "Retur diterima"],
    ["batal_sebelum_kirim", "Batal sebelum kirim"], ["batal_di_jalan", "Batal, paket di jalan"], ["batal_diterima", "Batal, paket diterima"],
    ["belum_discan", "Tanpa waktu scan"]
  ];
  var LABEL = {}; STATUS.forEach(function (s) { LABEL[s[0]] = s[1]; });
  var KEADAAN = { belum_dicetak: "Belum dicetak", belum_discan: "Dicetak, belum discan", menunggu_po: "Dicetak, menunggu barang PO" };
  function plat(p) { return p === "tiktok" ? "TikTok" : p === "shopee" ? "Shopee" : p === "manual" ? "Manual" : p; }

  /* ---------- baca file ---------- */
  function bacaSatu(f) {
    if (f.file.size > MAKS_MB * 1048576) return Promise.reject(new Error("File lebih dari " + MAKS_MB + " MB"));
    if (!/\.xlsx$/i.test(f.nama)) return Promise.reject(new Error("Hanya file .xlsx"));
    return Promise.all([A().bacaBuffer(f.file), A().muatExcel()]).then(function (r) {
      var wb = new r[1].Workbook();
      /* Export Zavascan punya ribuan sel gabungan. Tanpa opsi ini file 20 ribu resi
         butuh sekitar 27 detik dan halaman macet; dengan opsi ini sekitar 2 detik. */
      return wb.xlsx.load(r[0], { ignoreNodes: ["mergeCells", "dataValidations", "conditionalFormatting"] })
        .then(function () { return window.SalesBacaFile.dariWorkbook(wb); });
    }).then(function (h) {
      f.res = window.GudangCore.baca(h.sheets);
      f.jenis = f.res.jenis; f.peringatan = f.res.peringatan; f.status = "siap";
    });
  }

  function tambahFile(list) {
    Array.prototype.forEach.call(list || [], function (file) {
      var f = { id: ++nomor, file: file, nama: file.name, status: "membaca", pesan: "" };
      S.files.push(f);
      bacaSatu(f).catch(function (e) { f.status = "gagal"; f.pesan = e.message || String(e); }).then(gambar);
    });
    gambar();
  }

  /* ---------- simpan ---------- */
  function boleh(f) { return f.jenis === "ZAVASCAN" ? S.bolehResi === true : S.bolehKode === true; }
  function bisaSimpan(f) { return (f.status === "siap" || f.status === "gagal-simpan") && boleh(f); }

  function kirim(rpc, baris, param) {
    var j = { baru: 0, diperbarui: 0, tetap: 0, dilewati: 0 }, i = 0;
    function lanjut() {
      if (i >= baris.length) return Promise.resolve(j);
      var p = { p_baris: baris.slice(i, i + POTONG) };
      Object.keys(param || {}).forEach(function (k) { p[k] = param[k]; });
      return sb().rpc(rpc, p).then(function (r) {
        if (r.error) throw new Error(r.error.message);
        ["baru", "diperbarui", "tetap", "dilewati"].forEach(function (k) { j[k] += r.data[k] || 0; });
        i += POTONG; return lanjut();
      });
    }
    return lanjut();
  }

  function simpanSatu(f) {
    f.status = "menyimpan"; f.pesan = ""; gambar();
    var hasil = {}, jalan;
    if (f.jenis === "ZAVASCAN") jalan = kirim("impor_resi_batch", f.res.resi.map(function (x) {
      return Object.assign({}, x, { waktu_data: A().waktuFile(f.file) }); }), { p_file: f.nama }).then(function (j) { hasil.resi = j; });
    else jalan = kirim("simpan_produk_batch", f.res.produk).then(function (j) { hasil.produk = j; return kirim("simpan_padanan_batch", f.res.padanan); })
      .then(function (j) { hasil.padanan = j; });
    return jalan.then(function () {
      f.hasil = hasil; f.status = "tersimpan";
      return sb().rpc("catat_impor_gudang", { p_jenis: f.jenis, p_file: f.nama, p_ringkasan: hasil });
    }).then(function (r) {
      if (r && r.error) f.pesan = "Data tersimpan, tapi riwayat unggah gagal dicatat: " + r.error.message;
    }).catch(function (e) {
      f.status = "gagal-simpan";
      f.pesan = "Gagal menyimpan: " + (e.message || e) + ". Baris yang sudah terkirim aman; unggah ulang file ini untuk melanjutkan.";
    });
  }

  function simpanSemua() {
    if (S.sibuk || !sb()) return;
    /* kode produk lebih dulu, supaya resi langsung terbaca produknya */
    var antre = S.files.filter(bisaSimpan).sort(function (a, b) { return a.jenis < b.jenis ? -1 : a.jenis > b.jenis ? 1 : a.id - b.id; });
    if (!antre.length) return;
    S.sibuk = true; gambar();
    antre.reduce(function (p, f) { return p.then(function () { return simpanSatu(f); }); }, Promise.resolve())
      .then(muat).then(function () { S.sibuk = false; gambar(); });
  }

  /* ---------- data tersimpan ---------- */
  function muat() {
    if (!sb()) { S.galatDb = "Belum terhubung ke database."; return Promise.resolve(); }
    return Promise.all([
      sb().rpc("boleh_gudang"), sb().rpc("boleh_kode_produk"), sb().rpc("boleh_impor_sales"),
      sb().from("v_resi_status").select("*"),
      sb().from("v_pesanan_belum_kirim_ringkas").select("*"),
      sb().from("v_padanan_ringkas").select("*"),
      sb().from("v_sku_belum_dipetakan").select("*").order("pcs", { ascending: false }).limit(20),
      sb().from("v_resi_tanpa_pesanan").select("*", { count: "exact" }).order("waktu_scan", { ascending: false }).limit(20),
      sb().from("gudang_import_log").select("waktu,jenis,nama_file").order("waktu", { ascending: false }).limit(10),
      sb().from("v_data_masuk").select("*")
    ]).then(function (r) {
      /* Bagian yang gagal (mis. kelamaan) hanya mengosongkan panelnya sendiri.
         Kalau tabel intinya yang gagal, barulah seluruh halaman berhenti. */
      var e = r.slice(0, 4).filter(function (x) { return x.error; })[0];
      if (e) {
        S.d = null;
        S.galatDb = /does not exist|schema cache|Could not find/i.test(e.error.message || "")
          ? "Tabel resi belum dipasang di Supabase, jadi file belum bisa disimpan. Pratinjau tetap bisa dipakai untuk mengecek file."
          : "Data resi belum bisa dibaca: " + e.error.message;
        return;
      }
      S.galatDb = ""; S.bolehResi = r[0].data === true; S.bolehKode = r[1].data === true; S.bolehSales = r[2].data === true;
      var g = {}; ["", "", "", "status", "pesanan", "padanan", "sku", "tanpa", "log", "masuk"].forEach(function (k, i) { if (k && r[i].error) g[k] = r[i].error.message || "galat"; });
      S.d = { galat: g, masuk: r[9].data || [], status: r[3].data || [], pesanan: r[4].data || [], padanan: (r[5].data || [])[0] || {}, sku: r[6].data || [],
        tanpa: r[7].data || [], nTanpa: r[7].count || 0, log: r[8].data || [] };
      var z = S.d.masuk.filter(function (x) { return x.sumber === "zavascan"; })[0];
      var zl = S.d.log.filter(function (x) { return x.jenis === "ZAVASCAN"; })[0];
      A().setCap("resi", (z && z.diunggah) || (zl && zl.waktu) || "");
    }).catch(function (e) { S.d = null; S.galatDb = "Data resi belum bisa dibaca: " + (e.message || e); });
  }

  /* ---------- tampilan ---------- */
  function tabel(kepala, baris, kosong) {
    if (!baris.length) return '<p class="sub">' + esc(kosong) + "</p>";
    return '<div class="tblwrap"><table><thead><tr>' + kepala.map(function (k) { return "<th" + (k[1] ? ' class="n"' : "") + ">" + esc(k[0]) + "</th>"; }).join("")
      + "</tr></thead><tbody>" + baris.map(function (b) { return "<tr>" + b.map(function (s, i) {
        return "<td" + (kepala[i][1] ? ' class="n"' : "") + ">" + esc(s) + "</td>"; }).join("") + "</tr>"; }).join("") + "</tbody></table></div>";
  }
  function gagalBaca(k) { return S.d.galat[k] ? '<div class="note">Bagian ini belum bisa dibaca. Coba muat ulang halaman. (' + esc(S.d.galat[k]) + ")</div>" : ""; }
  /* data tiap sumber sudah sampai kapan; tiap sumber bisa ketinggalan sendiri-sendiri */
  function sampaiKapan() {
    var ada = S.d.masuk.filter(function (m) { return m.data_sampai; });
    if (!ada.length) return "";
    return '<div class="note" style="margin-top:18px"><b>Data sampai:</b> ' + ada.map(function (m) {
      var jam = String(m.data_sampai).slice(11, 16).replace(":", ".");
      return m.sumber === "zavascan" ? "scan Zavascan terakhir " + esc(A().tgl(m.data_sampai)) + " " + esc(jam)
        : "pesanan " + esc(plat(m.sumber)) + " terakhir " + esc(A().tgl(m.data_sampai)) + " " + esc(jam); }).join(" · ") + "</div>";
  }
  function panel(judul, sub, isi) { return '<div class="panel"><h3>' + esc(judul) + '</h3><p class="sub">' + esc(sub) + "</p>" + isi + "</div>"; }

  function kartu(f) {
    var h = '<div class="ung-file">';
    if (!S.sibuk) h += '<button type="button" class="hapus" data-hapus="' + f.id + '">Hapus dari daftar</button>';
    h += "<h4>" + esc(f.nama) + "</h4>";
    if (f.status === "membaca") return h + '<div class="meta">Membaca file…</div></div>';
    if (f.status === "gagal") return h + '<div class="galat">' + esc(f.pesan) + "</div></div>";
    if (f.jenis === "ZAVASCAN") {
      var pcs = 0, per = {};
      f.res.resi.forEach(function (x) { per[x.platform] = (per[x.platform] || 0) + 1; x.items.forEach(function (i) { pcs += i.jumlah; }); });
      h += '<div class="meta"><b>Export Zavascan</b> · ' + fmt(f.res.resi.length) + " resi · " + fmt(pcs) + " pcs · "
        + Object.keys(per).map(function (p) { return fmt(per[p]) + " " + esc(plat(p)); }).join(", ") + "</div>";
    } else h += '<div class="meta"><b>Kode produk</b> · ' + fmt(f.res.produk.length) + " kode induk · " + fmt(f.res.padanan.length) + " padanan SKU</div>";
    f.peringatan.forEach(function (p) { h += '<div class="peringatan">' + esc(p) + "</div>"; });
    if (S.d && !boleh(f)) h += '<div class="peringatan">Akun ini belum punya akses menyimpan file jenis ini.</div>';
    if (f.status === "menyimpan") h += '<div class="meta">Menyimpan…</div>';
    if (f.status === "tersimpan") h += '<div class="ok">Tersimpan. ' + esc(Object.keys(f.hasil).map(function (k) { var x = f.hasil[k];
      return k + ": " + fmt(x.baru) + " baru, " + fmt(x.diperbarui) + " diperbarui, " + fmt(x.tetap) + " tidak berubah"; }).join(" · ")) + "</div>" + A().pesanLama(f.hasil.resi);
    if (f.pesan) h += '<div class="galat">' + esc(f.pesan) + "</div>";
    return h + "</div>";
  }

  function isiData() {
    if (!S.d) return S.galatDb ? "" : '<div class="panel" style="margin-top:18px"><p class="sub">Memuat…</p></div>';
    var d = S.d, h = "", per = {}, plats = ["shopee", "tiktok", "manual"];
    d.status.forEach(function (r) { (per[r.status_gudang] = per[r.status_gudang] || {})[r.platform] = Number(r.resi); });
    var baris = STATUS.filter(function (s) { return per[s[0]]; }).map(function (s) { var x = per[s[0]], t = 0;
      return [s[1]].concat(plats.map(function (p) { t += x[p] || 0; return fmt(x[p]); }), [fmt(t)]); });
    var pes = d.pesanan.slice().sort(function (a, b) { return (a.keadaan + a.platform) < (b.keadaan + b.platform) ? -1 : 1; }).map(function (r) {
      return [KEADAAN[r.keadaan] || r.keadaan, plat(r.platform), fmt(r.pesanan), fmt(r.pcs), A().tgl(r.terlama), fmt(r.lewat_batas)]; });
    h += sampaiKapan() + '<div class="grid2" style="margin-top:18px">'
      + panel("Status resi di gudang", "Jumlah resi menurut Zavascan. Stok belum dipotong dari sini.",
        tabel([["Status"], ["Shopee", 1], ["TikTok", 1], ["Manual", 1], ["Total", 1]], baris, "Belum ada export Zavascan yang disimpan."))
      + panel("Pesanan belum berangkat", "Pesanan perlu dikirim yang resinya belum ada di Zavascan. Lewat batas dihitung untuk produk yang punya lead time.",
        gagalBaca("pesanan") || (S.bolehSales ? tabel([["Keadaan"], ["Marketplace"], ["Pesanan", 1], ["Pcs", 1], ["Terlama"], ["Lewat batas", 1]], pes, "Tidak ada, atau export pesanan belum diunggah.")
          : '<div class="note">Butuh akses modul sales untuk melihat data pesanan.</div>')) + "</div>";
    var p = d.padanan, pc = Number(p.pcs) ? Math.floor(1000 * Number(p.pcs_terpetakan) / Number(p.pcs)) / 10 : 0;
    h += '<div class="grid2" style="margin-top:18px">'
      + panel("SKU belum punya kode produk", d.galat.padanan ? "20 ejaan terbanyak:" : fmt(p.pcs_terpetakan) + " dari " + fmt(p.pcs) + " pcs sudah dikenali (" + pc.toLocaleString("id-ID") + "%). "
        + fmt(p.ejaan_belum) + " ejaan belum; 20 terbanyak:",
        gagalBaca("sku") || tabel([["Varian"], ["Nama listing"], ["Pcs", 1]], d.sku.map(function (r) { return [r.varian || r.sku_asli || "(kosong)", r.nama_produk || "—", fmt(r.pcs)]; }), "Semua SKU sudah dikenali."))
      + panel("Resi tanpa pesanan", "Ada di Zavascan, tidak ada di export pesanan pada masa yang sama." + (S.bolehSales && !d.galat.tanpa ? " Jumlah: " + fmt(d.nTanpa) + "." : ""),
        gagalBaca("tanpa") || (S.bolehSales ? tabel([["Resi"], ["Marketplace"], ["Status"], ["Discan"]], d.tanpa.map(function (r) { return [r.no_resi, plat(r.platform), LABEL[r.status_gudang], A().tgl(r.waktu_scan)]; }), "Tidak ada, atau export pesanan belum diunggah.")
          : '<div class="note">Butuh akses modul sales untuk melihat data pesanan.</div>')) + "</div>";
    h += '<div style="margin-top:18px">' + panel("Riwayat unggah", "10 file terakhir.", tabel([["Waktu"], ["File"], ["Jenis"]], d.log.map(function (r) {
      return [new Date(r.waktu).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }), r.nama_file, r.jenis === "ZAVASCAN" ? "Export Zavascan" : "Kode produk"]; }), "Belum ada file yang diunggah.")) + "</div>";
    return h;
  }

  function html() {
    A().pasangCss();
    var siap = S.files.filter(bisaSimpan).length, membaca = S.files.some(function (f) { return f.status === "membaca"; });
    var h = '<div class="panel"><h3>Unggah export Zavascan</h3><p class="sub">Pilih export resi dari Zavascan. File Padanan kode produk juga diunggah di sini. '
      + "File yang sama boleh diunggah lagi: resi yang sudah ada hanya diperbarui.</p>"
      + '<label class="ung-drop" data-drop="1"><b>Taruh file di sini atau klik untuk memilih</b><span>.xlsx · boleh beberapa file sekaligus</span>'
      + '<input type="file" multiple accept=".xlsx" hidden data-pilih="1"></label>';
    if (S.galatDb) h += '<div class="note" style="margin-top:12px">' + esc(S.galatDb) + "</div>";
    S.files.forEach(function (f) { h += kartu(f); });
    if (S.files.length) h += '<div class="ung-aksi"><button type="button" class="ung-btn utama" data-simpan="1"' + (!siap || S.sibuk || membaca ? " disabled" : "") + ">"
      + (S.sibuk ? "Menyimpan…" : "Simpan " + siap + " file ke database") + '</button><button type="button" class="ung-btn" data-kosong="1"' + (S.sibuk ? " disabled" : "") + ">Kosongkan daftar</button></div>";
    return h + "</div>" + isiData();
  }

  function gambar() {
    var el = document.getElementById("p-resi");
    if (!el || el.hidden) return;
    el.innerHTML = html(); pasang(el);
  }

  function pasang(el) {
    if (!S.muatAwal) { S.muatAwal = true; muat().then(gambar); }
    if (el.__resiTerpasang) return;
    el.__resiTerpasang = true;
    el.addEventListener("change", function (e) { if (e.target.matches("[data-pilih]")) { tambahFile(e.target.files); e.target.value = ""; } });
    el.addEventListener("click", function (e) {
      var t = e.target.closest("button"); if (!t) return;
      if (t.hasAttribute("data-simpan")) simpanSemua();
      else if (t.hasAttribute("data-kosong")) { S.files = []; gambar(); }
      else if (t.hasAttribute("data-hapus")) { var id = +t.getAttribute("data-hapus"); S.files = S.files.filter(function (f) { return f.id !== id; }); gambar(); }
    });
    el.addEventListener("dragover", function (e) { var d = e.target.closest("[data-drop]"); if (d) { e.preventDefault(); d.classList.add("aktif"); } });
    el.addEventListener("dragleave", function (e) { var d = e.target.closest("[data-drop]"); if (d) d.classList.remove("aktif"); });
    el.addEventListener("drop", function (e) { var d = e.target.closest("[data-drop]"); if (d) { e.preventDefault(); d.classList.remove("aktif"); tambahFile(e.dataTransfer && e.dataTransfer.files); } });
  }

  window.__RESI = { html: html, pasang: pasang };
})();
