window.FLORAL_CONFIG = {
    url: "https://oukiwvsfcjjbrqnwqflf.supabase.co",
    key: "sb_publishable_Npj8wYut25xGEO264ehZcg_asTKRmTy",
    /* Dashboard sales: bulan mulai angka Shopee/TikTok dibaca dari halaman
       Unggah Marketplace, bukan dari Database Order. Kosong = semua masih dari
       Database Order. Contoh setelah unggahan Desember lengkap:
       salesCutover: { shopee: "2026-12", tiktok: "2026-12" }
       Coba dulu tanpa mengubah file ini: buka portal dengan
       ?pratinjau_unggahan=2026-12 di belakang alamatnya (hanya browser itu). */
    salesCutover: {},
    /* batas kirim yang dipakai untuk menghitung "telat" (hari sejak bayar) */
    salesBatasKirimHari: 2
  };
