-- À exécuter dans le SQL Editor après sauvegarde et inspection des règles existantes.
begin;

create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  sort_order integer not null default 0
);
insert into public.categories (name, slug, sort_order) values
  ('Personnages', 'personnages', 1), ('Arbres', 'arbres', 2),
  ('Nature', 'nature', 3), ('Feuilles', 'feuilles', 4),
  ('Mobilier', 'mobilier', 5), ('Divers', 'divers', 6)
on conflict (slug) do nothing;

create table if not exists public.grouillos (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text not null,
  svg_url text not null,
  created_at timestamptz not null default now()
);
alter table public.grouillos add column if not exists svg_code text;
alter table public.grouillos add column if not exists tags text[] not null default '{}';
alter table public.grouillos add column if not exists scale_1_width_cm double precision;
alter table public.grouillos add column if not exists scale_1_height_cm double precision;
alter table public.grouillos add column if not exists is_hidden boolean not null default false;
alter table public.grouillos add column if not exists author text;
alter table public.grouillos add column if not exists user_id uuid default auth.uid();
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'grouillos' and column_name = 'real_height') then
    execute 'alter table public.grouillos alter column real_height drop not null';
    execute 'update public.grouillos set scale_1_height_cm = real_height * 100 where scale_1_height_cm is null and real_height is not null';
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'grouillos' and column_name = 'approved') then
    execute 'alter table public.grouillos alter column approved set default true';
  end if;
end $$;
insert into public.categories (name, slug, sort_order)
select distinct category, category, 100 from public.grouillos where category is not null and category <> 'tous'
on conflict (slug) do nothing;
do $$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.grouillos'::regclass and conname = 'grouillos_category_fkey') then
    alter table public.grouillos add constraint grouillos_category_fkey
      foreign key (category) references public.categories(slug) on update cascade on delete restrict;
  end if;
end $$;

insert into storage.buckets (id, name, public, allowed_mime_types, file_size_limit)
values ('grouillos-svg', 'grouillos-svg', true, array['image/svg+xml'], 500000)
on conflict (id) do update set public = true, allowed_mime_types = array['image/svg+xml'], file_size_limit = 500000;

create or replace function public.is_grouillos_admin() returns boolean
language sql stable as $$
  select auth.role() = 'authenticated' and coalesce(auth.jwt() ->> 'email', '') = 'levi.goldschmidt@gmail.com'
$$;

-- Les politiques permissives se cumulent. Inspecter et adapter les politiques Storage
-- existantes avant de continuer ; ne pas supprimer automatiquement celles d'autres buckets.
do $$ begin
  if exists (
    select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
    and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
    and policyname not in ('grouillos_svg_insert', 'grouillos_svg_update', 'grouillos_svg_delete', 'grouillos_legacy_svg_delete')
  ) then
    raise exception 'Inspectez les autres politiques Storage : elles pourraient autoriser des écritures dans grouillos-svg. Adaptez-les avant la migration.';
  end if;
end $$;

alter table public.grouillos enable row level security;
alter table public.categories enable row level security;
do $$ declare p record; begin
  for p in select tablename, policyname from pg_policies
    where schemaname = 'public' and tablename in ('grouillos', 'categories') loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;
grant select on public.grouillos, public.categories to anon, authenticated;
grant insert, update, delete on public.grouillos, public.categories to authenticated;
create policy grouillos_read on public.grouillos for select to anon, authenticated
  using (not is_hidden or public.is_grouillos_admin());
create policy grouillos_write on public.grouillos for all to authenticated
  using (public.is_grouillos_admin()) with check (public.is_grouillos_admin());
create policy categories_read on public.categories for select to anon, authenticated using (true);
create policy categories_write on public.categories for all to authenticated
  using (public.is_grouillos_admin()) with check (public.is_grouillos_admin());

drop policy if exists grouillos_svg_read on storage.objects;
drop policy if exists grouillos_svg_insert on storage.objects;
drop policy if exists grouillos_svg_update on storage.objects;
drop policy if exists grouillos_svg_delete on storage.objects;
create policy grouillos_svg_read on storage.objects for select to anon, authenticated using (bucket_id = 'grouillos-svg');
create policy grouillos_svg_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'grouillos-svg' and lower(storage.extension(name)) = 'svg' and public.is_grouillos_admin());
create policy grouillos_svg_update on storage.objects for update to authenticated
  using (bucket_id = 'grouillos-svg' and public.is_grouillos_admin())
  with check (bucket_id = 'grouillos-svg' and public.is_grouillos_admin());
create policy grouillos_svg_delete on storage.objects for delete to authenticated
  using (bucket_id = 'grouillos-svg' and public.is_grouillos_admin());
drop policy if exists grouillos_legacy_svg_delete on storage.objects;
create policy grouillos_legacy_svg_delete on storage.objects for delete to authenticated
  using (bucket_id = 'svg-files' and public.is_grouillos_admin());
commit;
