-- Migration GROUILLOS : à exécuter une fois dans Supabase > SQL Editor.
-- Admin : levi.goldschmidt@gmail.com (vérifié dans le JWT).

-- 1. Colonnes
alter table public.grouillos add column if not exists svg_code text;
alter table public.grouillos add column if not exists scale_1_width_cm double precision;
alter table public.grouillos add column if not exists scale_1_height_cm double precision;
alter table public.grouillos add column if not exists is_hidden boolean not null default false;
alter table public.grouillos alter column real_height drop not null;
alter table public.grouillos alter column approved set default true;
update public.grouillos set scale_1_height_cm = real_height * 100 where scale_1_height_cm is null and real_height is not null;

-- 2. Bucket public
insert into storage.buckets (id, name, public, allowed_mime_types, file_size_limit)
values ('grouillos-svg', 'grouillos-svg', true, array['image/svg+xml'], 500000)
on conflict (id) do update set public = true, allowed_mime_types = array['image/svg+xml'], file_size_limit = 500000;

-- 3. Fonction admin
create or replace function public.is_grouillos_admin() returns boolean
language sql stable as $$
  select lower(coalesce(auth.jwt() ->> 'email', '')) = 'levi.goldschmidt@gmail.com'
$$;

-- 4. Règles de la table (remplace les règles existantes : les règles permissives se cumulent)
alter table public.grouillos enable row level security;
do $$ declare p record; begin
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'grouillos' loop
    execute format('drop policy %I on public.grouillos', p.policyname);
  end loop;
end $$;

grant select on public.grouillos to anon, authenticated;
grant insert, update, delete on public.grouillos to authenticated;

create policy grouillos_select on public.grouillos for select to anon, authenticated
  using (is_hidden = false or public.is_grouillos_admin());
create policy grouillos_insert on public.grouillos for insert to authenticated
  with check (public.is_grouillos_admin()
    or (auth.uid() = user_id and is_hidden = false and (author is null or position('@' in author) = 0)));
create policy grouillos_update on public.grouillos for update to authenticated
  using (public.is_grouillos_admin()) with check (public.is_grouillos_admin());
create policy grouillos_delete on public.grouillos for delete to authenticated
  using (public.is_grouillos_admin());

-- 5. Règles Storage du bucket grouillos-svg
drop policy if exists grouillos_svg_read on storage.objects;
drop policy if exists grouillos_svg_insert on storage.objects;
drop policy if exists grouillos_svg_update on storage.objects;
drop policy if exists grouillos_svg_delete on storage.objects;
create policy grouillos_svg_read on storage.objects for select to anon, authenticated
  using (bucket_id = 'grouillos-svg');
create policy grouillos_svg_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'grouillos-svg' and lower(storage.extension(name)) = 'svg');
create policy grouillos_svg_update on storage.objects for update to authenticated
  using (bucket_id = 'grouillos-svg' and public.is_grouillos_admin())
  with check (bucket_id = 'grouillos-svg' and public.is_grouillos_admin());
create policy grouillos_svg_delete on storage.objects for delete to authenticated
  using (bucket_id = 'grouillos-svg' and public.is_grouillos_admin());
