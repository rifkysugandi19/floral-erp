-- Floral.id · Perbaikan unggahan marketplace dan Status Resi
--
-- Sudah dijalankan di Supabase portal pada 26 Des 2026. Butuh migration 20261224130000.
-- Aman dijalankan sebelum kode web yang baru tayang (kode lama tetap jalan),
-- dan aman dijalankan ulang. Tidak menghapus atau mengubah isi data.
--
-- Isi:
--   1. Status Resi cepat walau data sudah setahun (index dan cara cek akses).
--   2. Pesanan tidak dobel kalau SKU atau nama listing berubah di unggahan berikutnya.
--   3. File lama yang diunggah belakangan tidak menimpa data yang lebih baru.
--   4. View v_data_masuk: data tiap sumber sudah sampai tanggal berapa.
--
-- Fungsi simpan yang lama tidak diubah isinya. Namanya jadi ..._dasar dan
-- dipanggil oleh fungsi baru dengan nama lama.
-- Membatalkan: lihat bagian "Membatalkan perbaikan 26 Des" di gudang/README.md.

begin;

do $$
begin
  if to_regclass('public.v_resi_tanpa_pesanan') is null then
    raise exception 'BATAL: pasang migration 20261224130000 dulu.';
  end if;
end $$;

-- ---------- 1. kecepatan ----------
-- Akses diperiksa sekali per query, bukan sekali per baris.
drop policy if exists sales_order_line_baca on public.sales_order_line;
create policy sales_order_line_baca on public.sales_order_line for select to authenticated using ((select public.boleh_impor_sales()));
drop policy if exists sales_order_header_baca on public.sales_order_header;
create policy sales_order_header_baca on public.sales_order_header for select to authenticated using ((select public.boleh_impor_sales()));
drop policy if exists sales_settlement_baca on public.sales_settlement;
create policy sales_settlement_baca on public.sales_settlement for select to authenticated using ((select public.boleh_impor_sales()));
drop policy if exists sales_import_log_baca on public.sales_import_log;
create policy sales_import_log_baca on public.sales_import_log for select to authenticated using ((select public.boleh_impor_sales()));

-- Index atas upper(btrim(no_resi)) tidak terpakai di balik RLS, jadi nomor resi
-- yang sudah dirapikan disimpan sebagai kolom turunan.
alter table public.sales_order_line
  add column if not exists resi_rapi text generated always as (upper(btrim(no_resi))) stored;
create index if not exists sales_order_line_resi_rapi_idx on public.sales_order_line (platform, resi_rapi);

create or replace view public.v_resi_tanpa_pesanan with (security_invoker = true) as
select r.platform, r.no_resi, r.status_gudang, r.waktu_scan
from public.resi r
join (select platform, min(tanggal_order) as dari, max(tanggal_order) as sampai from public.sales_order_line group by 1) m
  on m.platform = r.platform and coalesce(r.waktu_pesanan, r.waktu_scan) between m.dari and m.sampai
where not exists (select 1 from public.sales_order_line l where l.platform = r.platform and l.resi_rapi = r.no_resi);

-- ---------- 2 dan 3. unggahan ----------
-- waktu_data = waktu file export dibuat, dikirim web di tiap baris. Kosong = tidak diketahui.
alter table public.sales_order_line add column if not exists waktu_data timestamptz;
alter table public.sales_order_header add column if not exists waktu_data timestamptz;
alter table public.sales_settlement add column if not exists waktu_data timestamptz;
alter table public.resi add column if not exists waktu_data timestamptz;

do $$
begin
  if to_regprocedure('public.impor_sales_batch_dasar(text, jsonb, text)') is null then
    alter function public.impor_sales_batch(text, jsonb, text) rename to impor_sales_batch_dasar;
  end if;
  if to_regprocedure('public.impor_resi_batch_dasar(jsonb, text)') is null then
    alter function public.impor_resi_batch(jsonb, text) rename to impor_resi_batch_dasar;
  end if;
end $$;

-- Kosong tetap kosong (least() mengabaikan null), dan jam komputer yang kecepatan dibatasi ke sekarang.
create or replace function public.waktu_file(b jsonb)
returns timestamptz
language sql stable
set search_path = pg_catalog, pg_temp
as $$ select case when b->>'waktu_data' is not null then least((b->>'waktu_data')::timestamptz, now()) end $$;

create or replace function public.impor_sales_batch(p_tabel text, p_baris jsonb, p_file text)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_baris jsonb := p_baris;
  v_pembeda text;
  n_lama integer := 0;
  hasil jsonb;
begin
  if auth.uid() is null or not public.boleh_impor_sales() then
    raise exception 'Akun ini tidak punya akses impor sales';
  end if;
  v_pembeda := case p_tabel when 'sales_order_line' then 'status_asli' when 'sales_order_header' then 'status'
    when 'sales_settlement' then 'jumlah_cair' end;
  -- data yang tidak wajar diteruskan apa adanya; fungsi dasar yang menolaknya
  if v_pembeda is null or jsonb_typeof(p_baris) is distinct from 'array' or jsonb_array_length(p_baris) not between 1 and 2000 then
    return public.impor_sales_batch_dasar(p_tabel, p_baris, p_file);
  end if;

  if p_tabel = 'sales_order_line' then
    -- Kunci baris memuat SKU (atau nama listing). Kalau itu berubah di Seller Center,
    -- baris yang sama datang dengan kunci lain. Export selalu memuat semua baris satu
    -- pesanan, jadi baris tersimpan yang tidak ada di file dipasangkan dengan baris
    -- baru di pesanan yang sama: pertama lewat nama dan varian, lalu varian dan jumlah.
    with masuk as (
      select b, ord, b->>'key' as key, b->>'platform' as platform, b->>'no_pesanan' as no_pesanan,
        lower(btrim(coalesce(b->>'produk', ''))) as produk, lower(btrim(coalesce(b->>'varian', ''))) as varian,
        (b->>'qty')::numeric as qty
      from jsonb_array_elements(p_baris) with ordinality as x(b, ord)
    ), baru as (
      select m.*, row_number() over (partition by platform, no_pesanan, produk, varian order by ord) as urut
      from masuk m where not exists (select 1 from public.sales_order_line t where t.key = m.key)
    ), yatim as (
      select t.key, t.platform, t.no_pesanan, lower(btrim(coalesce(t.produk, ''))) as produk,
        lower(btrim(coalesce(t.varian, ''))) as varian, t.qty,
        row_number() over (partition by t.platform, t.no_pesanan, lower(btrim(coalesce(t.produk, ''))),
          lower(btrim(coalesce(t.varian, ''))) order by t.key) as urut
      from public.sales_order_line t
      where (t.platform, t.no_pesanan) in (select platform, no_pesanan from baru)
        and not exists (select 1 from masuk m where m.key = t.key)
    ), cocok1 as (
      select b.key as kunci_baru, y.key as kunci_lama from baru b join yatim y using (platform, no_pesanan, produk, varian, urut)
    ), sisa_baru as (
      select *, row_number() over (partition by platform, no_pesanan, varian, qty order by ord) as u2
      from baru where varian <> '' and key not in (select kunci_baru from cocok1)
    ), sisa_yatim as (
      select *, row_number() over (partition by platform, no_pesanan, varian, qty order by key) as u2
      from yatim where varian <> '' and key not in (select kunci_lama from cocok1)
    ), cocok as (
      select * from cocok1
      union all
      select b.key, y.key from sisa_baru b join sisa_yatim y using (platform, no_pesanan, varian, qty, u2)
    )
    select jsonb_agg(case when c.kunci_lama is null then m.b else m.b || jsonb_build_object('key', c.kunci_lama) end order by m.ord)
      into v_baris
    from masuk m left join cocok c on c.kunci_baru = m.key;
  end if;

  -- Baris dianggap lebih lama kalau statusnya mundur (belum bayar > perlu dikirim >
  -- dikirim > selesai), atau kalau file export-nya dibuat lebih dulu. Baris lama hanya
  -- mengisi kolom yang masih kosong.
  execute format($q$
    with x as (
      select b, ord, to_jsonb(t) as t,
        array_position(array['belum_bayar', 'perlu_dikirim', 'dikirim', 'selesai'], b->>'status') as s_masuk,
        array_position(array['belum_bayar', 'perlu_dikirim', 'dikirim', 'selesai'], to_jsonb(t)->>'status') as s_ada,
        public.waktu_file(b) < t.waktu_data as file_lama
      from jsonb_array_elements($1) with ordinality as e(b, ord)
      left join public.%1$I t on t.key = b->>'key'
    ), y as (
      select *, coalesce(t is not null and case when s_masuk <> s_ada then s_masuk < s_ada else file_lama end, false) as lama from x
    )
    select jsonb_agg(case when lama then (b || jsonb_strip_nulls(t)) - 'waktu_data' else b end order by ord),
      count(*) filter (where lama and b->%2$L is distinct from t->%2$L)
    from y$q$, p_tabel, v_pembeda) into v_baris, n_lama using v_baris;

  hasil := public.impor_sales_batch_dasar(p_tabel, v_baris, p_file);

  execute format($q$
    update public.%1$I t set waktu_data = x.w
    from (select b->>'key' as key, max(public.waktu_file(b)) as w from jsonb_array_elements($1) b group by 1) x
    where t.key = x.key and x.w is not null and (t.waktu_data is null or t.waktu_data < x.w)$q$, p_tabel) using v_baris;

  return hasil || jsonb_build_object('dilewati', n_lama);
end;
$$;

create or replace function public.impor_resi_batch(p_baris jsonb, p_file text)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  tahap constant text[] := array['waktu_scan', 'waktu_packing', 'waktu_kirim', 'waktu_sampai', 'waktu_selesai',
    'waktu_retur', 'waktu_scan_retur', 'waktu_batal', 'waktu_scan_batal'];
  v_baris jsonb;
  n_lama integer := 0;
  hasil jsonb;
begin
  if auth.uid() is null or not public.boleh_gudang() then
    raise exception 'Akun ini tidak punya akses unggah resi';
  end if;
  if jsonb_typeof(p_baris) is distinct from 'array' or jsonb_array_length(p_baris) not between 1 and 1000 then
    return public.impor_resi_batch_dasar(p_baris, p_file);
  end if;

  -- Tahap di Zavascan hanya bertambah. Resi yang tahapnya berkurang berasal dari file
  -- lama; kalau tahapnya sama, dilihat dari waktu file dibuat. Resi lama hanya mengisi
  -- kolom yang masih kosong, dan isi paketnya tidak menimpa yang sudah ada.
  with x as (
    select b, ord, to_jsonb(t) as t, public.waktu_file(b) < t.waktu_data as file_lama,
      exists (select 1 from unnest(tahap) k where to_jsonb(t)->>k is not null and b->>k is null) as kurang,
      exists (select 1 from unnest(tahap) k where to_jsonb(t)->>k is null and b->>k is not null) as tambah
    from jsonb_array_elements(p_baris) with ordinality as e(b, ord)
    left join public.resi t on t.platform = b->>'platform' and t.no_resi = upper(btrim(b->>'no_resi'))
  ), y as (
    select *, coalesce(t is not null and case when kurang <> tambah then kurang else file_lama end, false) as lama from x
  )
  select jsonb_agg(case when not lama then b
      when exists (select 1 from public.resi_item i where i.platform = t->>'platform' and i.no_resi = t->>'no_resi')
        then (b || jsonb_strip_nulls(t)) - 'items' - 'waktu_data'
      else (b || jsonb_strip_nulls(t)) - 'waktu_data' end order by ord),
    count(*) filter (where lama and (kurang or b->'status_zavascan' is distinct from t->'status_zavascan'))
    into v_baris, n_lama
  from y;

  hasil := public.impor_resi_batch_dasar(v_baris, p_file);

  update public.resi t set waktu_data = x.w
  from (select b->>'platform' as platform, upper(btrim(b->>'no_resi')) as no_resi, public.waktu_file(b) as w
        from jsonb_array_elements(v_baris) b) x
  where t.platform = x.platform and t.no_resi = x.no_resi and x.w is not null and (t.waktu_data is null or t.waktu_data < x.w);

  return hasil || jsonb_build_object('dilewati', n_lama);
end;
$$;

revoke all on function public.impor_sales_batch_dasar(text, jsonb, text), public.impor_resi_batch_dasar(jsonb, text),
  public.impor_sales_batch(text, jsonb, text), public.impor_resi_batch(jsonb, text), public.waktu_file(jsonb) from public, anon, authenticated;
grant execute on function public.impor_sales_batch(text, jsonb, text), public.impor_resi_batch(jsonb, text) to authenticated;

-- ---------- 4. data tiap sumber sampai kapan ----------
create or replace view public.v_data_masuk with (security_invoker = true) as
select 'zavascan'::text as sumber, max(waktu_scan) as data_sampai,
  (select max(waktu) from public.gudang_import_log where jenis = 'ZAVASCAN') as diunggah
from public.resi
union all
select p.platform, (select max(l.tanggal_order) from public.sales_order_line l where l.platform = p.platform),
  (select max(waktu) from public.sales_import_log where jenis_file = upper(p.platform) || '_ORDER')
from (values ('shopee'), ('tiktok')) p(platform);
revoke all on public.v_data_masuk from public, anon, authenticated;
grant select on public.v_data_masuk to authenticated;

commit;

-- Hasil yang diharapkan: TERPASANG, 4 fungsi, 1 view, fungsi_dasar_tertutup = true.
-- pesanan_perlu_dicek = pesanan yang jumlah barangnya beda dari jumlah di file terakhir
-- (kemungkinan sudah telanjur dobel sebelum perbaikan ini); harusnya 0.
select 'TERPASANG' as status,
  (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname in
    ('impor_sales_batch', 'impor_sales_batch_dasar', 'impor_resi_batch', 'impor_resi_batch_dasar')) as fungsi,
  (select count(*) from pg_views where schemaname = 'public' and viewname = 'v_data_masuk') as view,
  not has_function_privilege('authenticated', 'public.impor_sales_batch_dasar(text, jsonb, text)', 'execute')
    and not has_function_privilege('authenticated', 'public.impor_resi_batch_dasar(jsonb, text)', 'execute') as fungsi_dasar_tertutup,
  (select count(*) from public.sales_order_header h
    join (select platform, no_pesanan, sum(qty) as qty from public.sales_order_line group by 1, 2) l using (platform, no_pesanan)
    where h.total_qty <> l.qty) as pesanan_perlu_dicek;
