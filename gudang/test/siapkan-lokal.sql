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

-- Hak akses profiles seperti di portal
create function public.my_role() returns text language sql stable security definer set search_path = public as
  $$ select role from public.profiles where id = auth.uid() $$;
create table public.akses_awal (email text primary key, role text, moduls text[]);
grant all on public.profiles, public.akses_awal to anon, authenticated;
alter table public.profiles enable row level security;
alter table public.akses_awal enable row level security;
create policy "profil baca" on public.profiles for select using (id = auth.uid() or my_role() = 'owner');
create policy "profil owner ubah" on public.profiles for update using (my_role() = 'owner') with check (my_role() = 'owner');
