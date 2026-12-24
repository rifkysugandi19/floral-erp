-- Floral.id · Rapikan hak akses view v_sales_harian
--
-- Migration 20261223120000 sudah dijalankan di produksi (24 Des 2026).
-- Pemeriksaan sesudahnya menunjukkan view v_sales_harian masih membawa
-- hak bawaan Supabase untuk anon dan authenticated (insert, update, delete,
-- truncate, dll). Risikonya kecil karena view ini security_invoker dan
-- berisi GROUP BY (tidak bisa ditulisi), dan anon tidak punya hak baca di
-- tabel dasarnya. File ini menyamakannya dengan tabel sales lain:
-- hanya authenticated yang boleh SELECT.
--
-- Aman dijalankan ulang. Tidak mengubah data.

begin;

revoke all on public.v_sales_harian from public, anon, authenticated;
grant select on public.v_sales_harian to authenticated;

commit;
