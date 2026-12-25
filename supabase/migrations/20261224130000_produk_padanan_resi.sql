-- Floral.id · Tahap 1 dan 2 integrasi: kode produk, padanan SKU, dan status resi
--
-- Sudah dijalankan di Supabase portal pada 25 Des 2026. Untuk proyek lain, jalankan setelah
-- disetujui, sebaiknya dulu di branch/proyek uji. Butuh migration
-- 20261223120000 (tabel sales_order_*).
--
-- Isi:
--   1. produk        : satu kode induk per model dan warna (ukuran tidak dipisah)
--   2. padanan_sku   : semua ejaan SKU yang menunjuk ke kode induk
--   3. resi          : satu resi dengan waktu tiap tahap dari export Zavascan
--   4. resi_item     : isi paket, dengan SKU asli
--   5. RPC simpan, dan view untuk halaman portal
--
-- Belum ada tabel stok dan belum ada yang memotong stok di sini (tahap 4-5).
-- Semua waktu disimpan sebagai jam WIB tanpa zona, sama dengan tabel sales.
-- Yang ditambahkan ke tabel lama hanya satu index di sales_order_line.
--
-- Membatalkan: lihat bagian "Membatalkan" di gudang/README.md.

begin;

-- ---------- pengaman: batalkan semuanya kalau hak akses bisa dinaikkan sendiri ----------
-- Hak di file ini bergantung pada profiles.role/moduls. Akun baru mendapat role dari
-- tabel akses_awal (kalau ada), jadi kedua tabel hanya boleh ditulis owner.
do $$
declare t text; v text;
begin
  if to_regclass('public.sales_order_line') is null then
    raise exception 'BATAL: tabel sales_order_line belum ada. Pasang migration 20261223120000 dulu.';
  end if;
  foreach t in array array['profiles', 'akses_awal'] loop
    continue when to_regclass('public.' || t) is null;
    continue when not exists (
      select 1 from unnest(array['anon', 'authenticated']) r, unnest(array['INSERT', 'UPDATE']) h
      where has_any_column_privilege(r, 'public.' || t, h));
    if not (select relrowsecurity from pg_class where oid = to_regclass('public.' || t)) then
      raise exception 'BATAL: tabel % bisa ditulis pengguna karena RLS mati.', t;
    end if;
    select string_agg(policyname, ', ') into v from pg_policies
    where schemaname = 'public' and tablename = t and permissive = 'PERMISSIVE' and cmd in ('ALL', 'INSERT', 'UPDATE')
      and regexp_replace(coalesce(with_check, qual, ''), '[()\s]', '', 'g')
          not in ('my_role=''owner''::text', 'SELECTmy_roleASmy_role=''owner''::text');
    if v is not null then
      raise exception 'BATAL: policy tulis tabel % tidak dibatasi ke owner: %', t, v;
    end if;
  end loop;
  if exists (select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname = 'my_role'
             and (pg_get_functiondef(oid) !~* 'auth\.uid\(\)' or pg_get_functiondef(oid) !~* 'profiles')) then
    raise exception 'BATAL: my_role() tidak membaca role dari profiles milik pengguna yang login.';
  end if;
end $$;

-- ---------- akses ----------
-- Membaca dan mengunggah resi: owner, modul 'gudang', atau modul 'sales'.
create or replace function public.boleh_gudang()
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and (p.role = 'owner'
           or coalesce(to_jsonb(p.moduls), '[]'::jsonb) ?| array['gudang', 'sales'])
  );
$$;

-- Mengubah kode induk dan padanan: owner atau penanggung jawab (modul 'kodeproduk').
create or replace function public.boleh_kode_produk()
returns boolean
language sql stable security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and (p.role = 'owner' or coalesce(to_jsonb(p.moduls), '[]'::jsonb) ? 'kodeproduk')
  );
$$;

-- ---------- kunci ejaan SKU ----------
-- SKU berupa kode     -> kodenya saja
-- SKU berupa ID angka -> ID dan nama varian (ID TikTok bisa dipakai ulang produk lain)
-- SKU kosong          -> nama listing dan nama varian
create or replace function public.kunci_sku(p_sku text, p_nama text, p_varian text)
returns text
language sql immutable parallel safe
set search_path = pg_catalog, pg_temp
as $$
  select case
    when s = '' then 'n:' || n || '|' || v
    when s ~ '^[0-9]{12,}$' then 'i:' || s || '|' || v
    else 's:' || s
  end
  from (select
    lower(btrim(regexp_replace(coalesce(p_sku, ''), '\s+', ' ', 'g'))) as s,
    lower(btrim(regexp_replace(coalesce(p_nama, ''), '\s+', ' ', 'g'))) as n,
    lower(btrim(regexp_replace(coalesce(p_varian, ''), '\s+', ' ', 'g'))) as v) x;
$$;

-- ---------- tabel ----------
create table if not exists public.produk (
  kode_induk text primary key check (kode_induk ~ '^[A-Z0-9]+(-[A-Z0-9]+)*$'),
  model text not null,
  warna text,
  kategori text,
  po boolean not null default false,
  lead_time_hari integer check (lead_time_hari between 0 and 120),
  aktif boolean not null default true,
  dibuat timestamptz not null default now(),
  diubah timestamptz not null default now(),
  diubah_oleh uuid default auth.uid()
);
comment on table public.produk is 'Satu baris per model dan warna. Ukuran tidak dipisah.';

create table if not exists public.padanan_sku (
  kunci text primary key,
  sku text,
  nama_produk text,
  varian text,
  kode_induk text references public.produk (kode_induk) on update cascade,
  ukuran text,
  alasan text,
  diubah timestamptz not null default now(),
  diubah_oleh uuid default auth.uid(),
  check (kode_induk is not null or length(btrim(coalesce(alasan, ''))) > 0)
);
comment on table public.padanan_sku is 'Satu ejaan SKU menunjuk satu kode induk. Tanpa kode induk harus ada alasan tertulis.';
create index if not exists padanan_sku_kode_idx on public.padanan_sku (kode_induk);

create table if not exists public.resi (
  platform text not null check (platform in ('shopee', 'tiktok', 'manual')),
  no_resi text not null check (no_resi = upper(btrim(no_resi)) and no_resi <> ''),
  toko text,
  kurir text,
  status_zavascan text,
  waktu_pesanan timestamp,
  waktu_scan timestamp,
  waktu_packing timestamp,
  waktu_kirim timestamp,
  waktu_sampai timestamp,
  waktu_selesai timestamp,
  waktu_retur timestamp,
  waktu_scan_retur timestamp,
  waktu_batal timestamp,
  waktu_scan_batal timestamp,
  -- Dibaca dari waktu tiap tahap, bukan dari status terakhir: retur yang status
  -- akhirnya Selesai tetap terbaca retur.
  status_gudang text generated always as (case
    when waktu_scan_retur is not null then 'retur_diterima'
    when waktu_scan_batal is not null and waktu_kirim is not null then 'batal_diterima'
    when waktu_retur is not null then 'retur_di_jalan'
    when (waktu_batal is not null or waktu_scan_batal is not null) and waktu_kirim is null then 'batal_sebelum_kirim'
    when waktu_batal is not null then 'batal_di_jalan'
    when waktu_selesai is not null then 'selesai'
    when waktu_sampai is not null then 'sampai'
    when waktu_kirim is not null then 'dikirim'
    when waktu_packing is not null then 'siap_kirim'
    when waktu_scan is not null then 'discan'
    else 'belum_discan' end) stored,
  sumber_file text,
  pertama_masuk timestamptz not null default now(),
  terakhir_update timestamptz not null default now(),
  diubah_oleh uuid default auth.uid(),
  primary key (platform, no_resi)
);
comment on table public.resi is 'Satu resi dengan waktu tiap tahap dari export Zavascan.';
create index if not exists resi_status_idx on public.resi (status_gudang);
create index if not exists resi_scan_idx on public.resi (waktu_scan);

create table if not exists public.resi_item (
  id bigserial primary key,
  platform text not null,
  no_resi text not null,
  kunci text not null,
  sku_asli text,
  nama_produk text,
  varian text,
  jumlah integer not null check (jumlah > 0),
  unique (platform, no_resi, kunci),
  foreign key (platform, no_resi) references public.resi (platform, no_resi)
);
comment on table public.resi_item is 'Isi paket. Kode induk dibaca lewat padanan_sku (view v_resi_item), jadi ikut berubah saat padanan dilengkapi.';
create index if not exists resi_item_kunci_idx on public.resi_item (kunci);

create table if not exists public.gudang_import_log (
  id bigserial primary key,
  waktu timestamptz not null default now(),
  oleh uuid default auth.uid(),
  jenis text not null,
  nama_file text,
  ringkasan jsonb
);

create index if not exists sales_order_line_resi_idx
  on public.sales_order_line (platform, upper(btrim(no_resi)));

-- ---------- RLS: baca lewat policy, tulis hanya lewat RPC ----------
alter table public.produk enable row level security;
alter table public.padanan_sku enable row level security;
alter table public.resi enable row level security;
alter table public.resi_item enable row level security;
alter table public.gudang_import_log enable row level security;

drop policy if exists produk_baca on public.produk;
create policy produk_baca on public.produk for select to authenticated
  using ((select public.boleh_gudang()) or (select public.boleh_kode_produk()));
drop policy if exists padanan_sku_baca on public.padanan_sku;
create policy padanan_sku_baca on public.padanan_sku for select to authenticated
  using ((select public.boleh_gudang()) or (select public.boleh_kode_produk()));
drop policy if exists resi_baca on public.resi;
create policy resi_baca on public.resi for select to authenticated
  using ((select public.boleh_gudang()) or (select public.boleh_kode_produk()));
drop policy if exists resi_item_baca on public.resi_item;
create policy resi_item_baca on public.resi_item for select to authenticated
  using ((select public.boleh_gudang()) or (select public.boleh_kode_produk()));
drop policy if exists gudang_import_log_baca on public.gudang_import_log;
create policy gudang_import_log_baca on public.gudang_import_log for select to authenticated
  using ((select public.boleh_gudang()) or (select public.boleh_kode_produk()));

revoke all on public.produk, public.padanan_sku, public.resi, public.resi_item, public.gudang_import_log
  from public, anon, authenticated;
revoke all on sequence public.resi_item_id_seq, public.gudang_import_log_id_seq from public, anon, authenticated;
grant select on public.produk, public.padanan_sku, public.resi, public.resi_item, public.gudang_import_log to authenticated;

-- ---------- RPC: resi ----------
-- p_baris: [{platform, no_resi, ..., items:[{sku, nama, varian, jumlah}]}]
-- Unggah ulang memperbarui, tidak menggandakan. Sel kosong tidak menghapus waktu
-- yang sudah tercatat.
create or replace function public.impor_resi_batch(p_baris jsonb, p_file text)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  n_total integer; n_baru integer; n_ubah integer; n_item integer := 0; n integer;
begin
  if auth.uid() is null or not public.boleh_gudang() then
    raise exception 'Akun ini tidak punya akses unggah resi';
  end if;
  if jsonb_typeof(p_baris) is distinct from 'array' then raise exception 'Data resi tidak valid'; end if;
  n_total := jsonb_array_length(p_baris);
  if n_total > 1000 then raise exception 'Maksimal 1000 resi per panggilan'; end if;
  if p_file is null or length(p_file) > 300 then raise exception 'Nama file kosong atau terlalu panjang'; end if;
  if n_total <> (select count(distinct (b->>'platform', upper(btrim(b->>'no_resi')))) from jsonb_array_elements(p_baris) b) then
    raise exception 'Ada nomor resi yang muncul dua kali dalam satu kiriman';
  end if;

  with masuk as (
    insert into public.resi as t (platform, no_resi, toko, kurir, status_zavascan, waktu_pesanan, waktu_scan, waktu_packing,
      waktu_kirim, waktu_sampai, waktu_selesai, waktu_retur, waktu_scan_retur, waktu_batal, waktu_scan_batal, sumber_file)
    select x.platform, upper(btrim(x.no_resi)), x.toko, x.kurir, x.status_zavascan, x.waktu_pesanan, x.waktu_scan, x.waktu_packing,
      x.waktu_kirim, x.waktu_sampai, x.waktu_selesai, x.waktu_retur, x.waktu_scan_retur, x.waktu_batal, x.waktu_scan_batal, p_file
    from jsonb_to_recordset(p_baris) as x(platform text, no_resi text, toko text, kurir text, status_zavascan text,
      waktu_pesanan timestamp, waktu_scan timestamp, waktu_packing timestamp, waktu_kirim timestamp, waktu_sampai timestamp,
      waktu_selesai timestamp, waktu_retur timestamp, waktu_scan_retur timestamp, waktu_batal timestamp, waktu_scan_batal timestamp)
    on conflict (platform, no_resi) do update set
      toko = coalesce(excluded.toko, t.toko), kurir = coalesce(excluded.kurir, t.kurir),
      status_zavascan = coalesce(excluded.status_zavascan, t.status_zavascan),
      waktu_pesanan = coalesce(excluded.waktu_pesanan, t.waktu_pesanan),
      waktu_scan = coalesce(excluded.waktu_scan, t.waktu_scan),
      waktu_packing = coalesce(excluded.waktu_packing, t.waktu_packing),
      waktu_kirim = coalesce(excluded.waktu_kirim, t.waktu_kirim),
      waktu_sampai = coalesce(excluded.waktu_sampai, t.waktu_sampai),
      waktu_selesai = coalesce(excluded.waktu_selesai, t.waktu_selesai),
      waktu_retur = coalesce(excluded.waktu_retur, t.waktu_retur),
      waktu_scan_retur = coalesce(excluded.waktu_scan_retur, t.waktu_scan_retur),
      waktu_batal = coalesce(excluded.waktu_batal, t.waktu_batal),
      waktu_scan_batal = coalesce(excluded.waktu_scan_batal, t.waktu_scan_batal),
      sumber_file = excluded.sumber_file, terakhir_update = now(), diubah_oleh = auth.uid()
    where (t.toko, t.kurir, t.status_zavascan, t.waktu_pesanan, t.waktu_scan, t.waktu_packing, t.waktu_kirim, t.waktu_sampai,
           t.waktu_selesai, t.waktu_retur, t.waktu_scan_retur, t.waktu_batal, t.waktu_scan_batal)
      is distinct from (coalesce(excluded.toko, t.toko), coalesce(excluded.kurir, t.kurir), coalesce(excluded.status_zavascan, t.status_zavascan),
           coalesce(excluded.waktu_pesanan, t.waktu_pesanan), coalesce(excluded.waktu_scan, t.waktu_scan), coalesce(excluded.waktu_packing, t.waktu_packing),
           coalesce(excluded.waktu_kirim, t.waktu_kirim), coalesce(excluded.waktu_sampai, t.waktu_sampai), coalesce(excluded.waktu_selesai, t.waktu_selesai),
           coalesce(excluded.waktu_retur, t.waktu_retur), coalesce(excluded.waktu_scan_retur, t.waktu_scan_retur), coalesce(excluded.waktu_batal, t.waktu_batal),
           coalesce(excluded.waktu_scan_batal, t.waktu_scan_batal))
    returning (xmax = 0) as baru
  )
  select count(*) filter (where baru), count(*) filter (where not baru) into n_baru, n_ubah from masuk;

  -- isi paket; resi tanpa isi di file tidak menghapus isi yang sudah tercatat
  with isi as (
    select b->>'platform' as platform, upper(btrim(b->>'no_resi')) as no_resi,
      public.kunci_sku(i->>'sku', i->>'nama', i->>'varian') as kunci,
      min(nullif(btrim(i->>'sku'), '')) as sku_asli, min(nullif(btrim(i->>'nama'), '')) as nama_produk,
      min(nullif(btrim(i->>'varian'), '')) as varian, sum((i->>'jumlah')::integer) as jumlah
    from jsonb_array_elements(p_baris) b
      cross join lateral jsonb_array_elements(coalesce(nullif(b->'items', 'null'::jsonb), '[]'::jsonb)) i
    group by 1, 2, 3
  ), hapus as (
    delete from public.resi_item t
    using (select distinct platform, no_resi from isi) r
    where t.platform = r.platform and t.no_resi = r.no_resi
      and not exists (select 1 from isi where isi.platform = t.platform and isi.no_resi = t.no_resi and isi.kunci = t.kunci)
    returning 1
  ), tulis as (
    insert into public.resi_item as t (platform, no_resi, kunci, sku_asli, nama_produk, varian, jumlah)
    select platform, no_resi, kunci, sku_asli, nama_produk, varian, jumlah from isi
    on conflict (platform, no_resi, kunci) do update set
      sku_asli = excluded.sku_asli, nama_produk = excluded.nama_produk, varian = excluded.varian, jumlah = excluded.jumlah
    where (t.sku_asli, t.nama_produk, t.varian, t.jumlah)
      is distinct from (excluded.sku_asli, excluded.nama_produk, excluded.varian, excluded.jumlah)
    returning 1
  )
  select (select count(*) from hapus) + (select count(*) from tulis) into n;
  n_item := n;

  return jsonb_build_object('baru', n_baru, 'diperbarui', n_ubah, 'tetap', n_total - n_baru - n_ubah, 'item_berubah', n_item);
end;
$$;

-- ---------- RPC: kode induk dan padanan ----------
create or replace function public.simpan_produk_batch(p_baris jsonb)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare n_total integer; n_baru integer; n_ubah integer;
begin
  if auth.uid() is null or not public.boleh_kode_produk() then
    raise exception 'Akun ini tidak punya akses mengubah kode produk';
  end if;
  if jsonb_typeof(p_baris) is distinct from 'array' then raise exception 'Data produk tidak valid'; end if;
  n_total := jsonb_array_length(p_baris);
  if n_total > 2000 then raise exception 'Maksimal 2000 baris per panggilan'; end if;
  with masuk as (
    insert into public.produk as t (kode_induk, model, warna, kategori, po, lead_time_hari)
    select x.kode_induk, x.model, x.warna, x.kategori, coalesce(x.po, false), x.lead_time_hari
    from jsonb_to_recordset(p_baris) as x(kode_induk text, model text, warna text, kategori text, po boolean, lead_time_hari integer)
    on conflict (kode_induk) do update set
      model = excluded.model, warna = coalesce(excluded.warna, t.warna), kategori = coalesce(excluded.kategori, t.kategori),
      -- kolom PO yang kosong di file tidak mengubah isi lama
      po = coalesce((select (b->>'po')::boolean from jsonb_array_elements(p_baris) b where b->>'kode_induk' = t.kode_induk limit 1), t.po),
      lead_time_hari = coalesce(excluded.lead_time_hari, t.lead_time_hari),
      diubah = now(), diubah_oleh = auth.uid()
    where (t.model, t.warna, t.kategori, t.po, t.lead_time_hari) is distinct from
      (excluded.model, coalesce(excluded.warna, t.warna), coalesce(excluded.kategori, t.kategori),
       coalesce((select (b->>'po')::boolean from jsonb_array_elements(p_baris) b where b->>'kode_induk' = t.kode_induk limit 1), t.po),
       coalesce(excluded.lead_time_hari, t.lead_time_hari))
    returning (xmax = 0) as baru
  )
  select count(*) filter (where baru), count(*) filter (where not baru) into n_baru, n_ubah from masuk;
  return jsonb_build_object('baru', n_baru, 'diperbarui', n_ubah, 'tetap', n_total - n_baru - n_ubah);
end;
$$;

create or replace function public.simpan_padanan_batch(p_baris jsonb)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare n_total integer; n_baru integer; n_ubah integer; v text;
begin
  if auth.uid() is null or not public.boleh_kode_produk() then
    raise exception 'Akun ini tidak punya akses mengubah kode produk';
  end if;
  if jsonb_typeof(p_baris) is distinct from 'array' then raise exception 'Data padanan tidak valid'; end if;
  if jsonb_array_length(p_baris) > 2000 then raise exception 'Maksimal 2000 baris per panggilan'; end if;
  select string_agg(distinct k, ', ') into v from (
    select b->>'kode_induk' as k from jsonb_array_elements(p_baris) b
    where b->>'kode_induk' is not null and not exists (select 1 from public.produk p where p.kode_induk = b->>'kode_induk') limit 10) q;
  if v is not null then raise exception 'Kode induk belum terdaftar: %', v; end if;
  -- satu ejaan hanya boleh menunjuk satu produk
  select string_agg(kunci, ', ') into v from (
    select public.kunci_sku(b->>'sku', b->>'nama', b->>'varian') as kunci from jsonb_array_elements(p_baris) b
    group by 1 having count(distinct coalesce(b->>'kode_induk', '')) > 1 limit 5) q;
  if v is not null then raise exception 'Ejaan yang sama menunjuk ke dua kode induk: %', v; end if;

  select count(distinct public.kunci_sku(b->>'sku', b->>'nama', b->>'varian')) into n_total from jsonb_array_elements(p_baris) b;
  with masuk as (
    insert into public.padanan_sku as t (kunci, sku, nama_produk, varian, kode_induk, ukuran, alasan)
    select distinct on (1) public.kunci_sku(x.sku, x.nama, x.varian), nullif(btrim(x.sku), ''), nullif(btrim(x.nama), ''),
      nullif(btrim(x.varian), ''), x.kode_induk, nullif(btrim(x.ukuran), ''), nullif(btrim(x.alasan), '')
    from jsonb_to_recordset(p_baris) as x(sku text, nama text, varian text, kode_induk text, ukuran text, alasan text)
    order by 1, x.ukuran nulls last
    on conflict (kunci) do update set
      kode_induk = excluded.kode_induk, ukuran = excluded.ukuran, alasan = excluded.alasan,
      diubah = now(), diubah_oleh = auth.uid()
    where (t.kode_induk, t.ukuran, t.alasan) is distinct from (excluded.kode_induk, excluded.ukuran, excluded.alasan)
    returning (xmax = 0) as baru
  )
  select count(*) filter (where baru), count(*) filter (where not baru) into n_baru, n_ubah from masuk;
  return jsonb_build_object('baru', n_baru, 'diperbarui', n_ubah, 'tetap', n_total - n_baru - n_ubah);
end;
$$;

create or replace function public.catat_impor_gudang(p_jenis text, p_file text, p_ringkasan jsonb)
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or not (case p_jenis when 'ZAVASCAN' then public.boleh_gudang()
      when 'KODE_PRODUK' then public.boleh_kode_produk() else false end) then
    raise exception 'Akun ini tidak punya akses, atau jenis file tidak dikenal';
  end if;
  if length(coalesce(p_ringkasan, '{}'::jsonb)::text) > 4000 then raise exception 'Ringkasan unggah tidak valid'; end if;
  insert into public.gudang_import_log (jenis, nama_file, ringkasan) values (p_jenis, left(p_file, 300), p_ringkasan);
end;
$$;

revoke all on function public.boleh_gudang(), public.boleh_kode_produk(), public.kunci_sku(text, text, text),
  public.impor_resi_batch(jsonb, text), public.simpan_produk_batch(jsonb), public.simpan_padanan_batch(jsonb),
  public.catat_impor_gudang(text, text, jsonb) from public, anon;
grant execute on function public.boleh_gudang(), public.boleh_kode_produk(), public.kunci_sku(text, text, text),
  public.impor_resi_batch(jsonb, text), public.simpan_produk_batch(jsonb), public.simpan_padanan_batch(jsonb),
  public.catat_impor_gudang(text, text, jsonb) to authenticated;

-- ---------- view ----------
create or replace view public.v_resi_item with (security_invoker = true) as
select i.id, i.platform, i.no_resi, i.kunci, i.sku_asli, i.nama_produk, i.varian, i.jumlah,
  p.kode_induk, p.ukuran, p.alasan, r.status_gudang, r.waktu_scan, r.waktu_kirim
from public.resi_item i
join public.resi r using (platform, no_resi)
left join public.padanan_sku p on p.kunci = i.kunci;

create or replace view public.v_resi_status with (security_invoker = true) as
select r.platform, r.status_gudang, count(*) as resi, coalesce(sum(i.pcs), 0) as pcs, min(r.waktu_scan) as scan_terlama
from public.resi r
left join (select platform, no_resi, sum(jumlah) as pcs from public.resi_item group by 1, 2) i using (platform, no_resi)
group by 1, 2;

create or replace view public.v_sku_belum_dipetakan with (security_invoker = true) as
select i.kunci, min(i.sku_asli) as sku_asli, min(i.nama_produk) as nama_produk, min(i.varian) as varian,
  sum(i.jumlah) as pcs, count(*) as resi, max(r.waktu_scan) as terakhir_scan
from public.resi_item i
join public.resi r using (platform, no_resi)
where not exists (select 1 from public.padanan_sku p where p.kunci = i.kunci)
group by i.kunci;

create or replace view public.v_padanan_ringkas with (security_invoker = true) as
select coalesce(sum(i.jumlah), 0) as pcs, coalesce(sum(i.jumlah) filter (where p.kunci is not null), 0) as pcs_terpetakan,
  count(distinct i.kunci) as ejaan, count(distinct i.kunci) filter (where p.kunci is null) as ejaan_belum,
  (select count(*) from public.produk) as produk
from public.resi_item i left join public.padanan_sku p on p.kunci = i.kunci;

-- Pesanan yang belum berangkat menurut export marketplace dan Zavascan.
-- Nomor resi baru terisi setelah resi dicetak, jadi kolom kosong = belum dicetak.
create or replace view public.v_pesanan_belum_kirim with (security_invoker = true) as
select l.platform, l.no_pesanan, min(l.tanggal_order) as tanggal_order, max(upper(btrim(l.no_resi))) as no_resi,
  case when max(nullif(btrim(l.no_resi), '')) is null then 'belum_dicetak'
       when bool_or(coalesce(pr.po, false)) then 'menunggu_po'
       else 'belum_discan' end as keadaan,
  sum(l.qty) as pcs, min(l.tanggal_order) + make_interval(days => max(pr.lead_time_hari)) as batas_kirim
from public.sales_order_line l
left join public.padanan_sku p on p.kunci = public.kunci_sku(coalesce(nullif(btrim(l.sku), ''), l.sku_id), l.produk, l.varian)
left join public.produk pr on pr.kode_induk = p.kode_induk
where l.status = 'perlu_dikirim'
  and not exists (select 1 from public.resi r where r.platform = l.platform and r.no_resi = upper(btrim(l.no_resi)))
group by l.platform, l.no_pesanan;

create or replace view public.v_pesanan_belum_kirim_ringkas with (security_invoker = true) as
select platform, keadaan, count(*) as pesanan, sum(pcs) as pcs, min(tanggal_order) as terlama,
  count(*) filter (where batas_kirim < (now() at time zone 'Asia/Jakarta')) as lewat_batas
from public.v_pesanan_belum_kirim group by 1, 2;

-- Resi Zavascan yang tidak punya pasangan pesanan. Hanya diperiksa untuk masa yang
-- data pesanannya sudah diunggah, supaya resi lama tidak terbaca janggal.
create or replace view public.v_resi_tanpa_pesanan with (security_invoker = true) as
select r.platform, r.no_resi, r.status_gudang, r.waktu_scan
from public.resi r
join (select platform, min(tanggal_order) as dari, max(tanggal_order) as sampai from public.sales_order_line group by 1) m
  on m.platform = r.platform and coalesce(r.waktu_pesanan, r.waktu_scan) between m.dari and m.sampai
where not exists (select 1 from public.sales_order_line l where l.platform = r.platform and upper(btrim(l.no_resi)) = r.no_resi);

revoke all on public.v_resi_item, public.v_resi_status, public.v_sku_belum_dipetakan, public.v_padanan_ringkas,
  public.v_pesanan_belum_kirim, public.v_pesanan_belum_kirim_ringkas, public.v_resi_tanpa_pesanan from public, anon, authenticated;
grant select on public.v_resi_item, public.v_resi_status, public.v_sku_belum_dipetakan, public.v_padanan_ringkas,
  public.v_pesanan_belum_kirim, public.v_pesanan_belum_kirim_ringkas, public.v_resi_tanpa_pesanan to authenticated;

commit;

-- Hasil yang diharapkan: TERPASANG, 5 tabel, 7 view, 7 fungsi, semua RLS aktif.
select 'TERPASANG' as status,
  (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'
     and relname in ('produk', 'padanan_sku', 'resi', 'resi_item', 'gudang_import_log')) as tabel,
  (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'v'
     and relname in ('v_resi_item', 'v_resi_status', 'v_sku_belum_dipetakan', 'v_padanan_ringkas',
       'v_pesanan_belum_kirim', 'v_pesanan_belum_kirim_ringkas', 'v_resi_tanpa_pesanan')) as view,
  (select count(*) from pg_proc where pronamespace = 'public'::regnamespace
     and proname in ('boleh_gudang', 'boleh_kode_produk', 'kunci_sku', 'impor_resi_batch', 'simpan_produk_batch',
       'simpan_padanan_batch', 'catat_impor_gudang')) as fungsi,
  (select bool_and(relrowsecurity) from pg_class where relnamespace = 'public'::regnamespace
     and relname in ('produk', 'padanan_sku', 'resi', 'resi_item', 'gudang_import_log')) as rls_aktif;
