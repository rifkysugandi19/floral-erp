-- Tiruan minimal bagian Supabase yang dipakai migration, untuk uji di Postgres lokal.
create role anon; create role authenticated;
create schema auth;
create table public.profiles (id uuid primary key, role text, moduls text[]);
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('uji.uid', true), '')::uuid $$;
grant usage on schema auth, public to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on sequences to anon, authenticated;
insert into public.profiles values
  ('00000000-0000-0000-0000-000000000001', 'owner', '{}'),
  ('00000000-0000-0000-0000-000000000002', 'staf', '{gudang}'),
  ('00000000-0000-0000-0000-000000000003', 'staf', '{hr}');
