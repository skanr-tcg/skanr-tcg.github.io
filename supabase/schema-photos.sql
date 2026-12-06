-- SkanR — photos de cartes envoyées depuis l'appli (« Envoyer au site »), affichées sur le site sur ordinateur.
-- À appliquer dans Supabase › SQL Editor. Peut être relancé sans risque ; ne touche à aucune autre table.
-- Images : espace de stockage privé « card-photos », un dossier par compte (<user_id>/<photo>.jpg et <photo>-t.jpg).
-- Fiches : table card_photos, reliée à la carte par item_id (= identifiant de la ligne de scan = collection_items.id).

create table if not exists public.card_photos (
  id           text primary key,                 -- identifiant de la photo dans l'appli
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  item_id      text not null default '',         -- ligne de scan / carte de la collection
  session_id   text not null default '',
  game         text not null default 'ygo',
  card_key     text not null default '',
  code         text not null default '',
  name         text not null default '',
  w            integer not null default 0,
  h            integer not null default 0,
  bytes        integer not null default 0,
  path         text not null,                    -- image (1600 px au plus)
  thumb_path   text not null,                    -- vignette (360 px)
  taken_at     timestamptz not null default now(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted      boolean not null default false
);
create index if not exists card_photos_user_idx on public.card_photos (user_id, taken_at desc);
create index if not exists card_photos_item_idx on public.card_photos (user_id, item_id);

alter table public.card_photos enable row level security;
drop policy if exists "own photos: read"   on public.card_photos;
drop policy if exists "own photos: insert" on public.card_photos;
drop policy if exists "own photos: update" on public.card_photos;
drop policy if exists "own photos: delete" on public.card_photos;
create policy "own photos: read"   on public.card_photos for select using (auth.uid() = user_id);
create policy "own photos: insert" on public.card_photos for insert with check (auth.uid() = user_id);
create policy "own photos: update" on public.card_photos for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own photos: delete" on public.card_photos for delete using (auth.uid() = user_id);
grant select, insert, update, delete on public.card_photos to authenticated;
revoke all on public.card_photos from anon;

-- limite : 200 photos par compte (renvoyer une photo déjà sur le site reste permis)
create or replace function public.card_photos_limit() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.card_photos where id = new.id)
     and (select count(*) from public.card_photos where user_id = new.user_id and not deleted) >= 200 then
    raise exception 'Limite de 200 photos par compte atteinte' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists card_photos_limit on public.card_photos;
create trigger card_photos_limit before insert on public.card_photos for each row execute function public.card_photos_limit();

-- même limite pour les fichiers : un nouveau fichier n'est accepté que si sa photo est déjà sur le site ou s'il reste de la place
create or replace function public.card_photo_slot(obj_name text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.card_photos where user_id = auth.uid() and id = regexp_replace(split_part(obj_name, '/', 2), '(-t)?\.jpg$', ''))
      or (select count(*) from public.card_photos where user_id = auth.uid() and not deleted) < 200
$$;
grant execute on function public.card_photo_slot(text) to authenticated;

-- espace de stockage privé : JPEG seulement, 3 Mo au plus par fichier
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('card-photos', 'card-photos', false, 3145728, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 3145728, allowed_mime_types = array['image/jpeg'];

-- chacun ne voit et ne modifie que son dossier (<user_id>/…)
drop policy if exists "card photos: read own"   on storage.objects;
drop policy if exists "card photos: insert own" on storage.objects;
drop policy if exists "card photos: update own" on storage.objects;
drop policy if exists "card photos: delete own" on storage.objects;
create policy "card photos: read own"   on storage.objects for select to authenticated using (bucket_id = 'card-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "card photos: insert own" on storage.objects for insert to authenticated with check (bucket_id = 'card-photos' and (storage.foldername(name))[1] = auth.uid()::text and public.card_photo_slot(name));
create policy "card photos: update own" on storage.objects for update to authenticated using (bucket_id = 'card-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "card photos: delete own" on storage.objects for delete to authenticated using (bucket_id = 'card-photos' and (storage.foldername(name))[1] = auth.uid()::text);
