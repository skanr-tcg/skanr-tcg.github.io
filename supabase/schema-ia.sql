-- SkanR — connecteur IA (Claude, ChatGPT…) : ce qu'une IA reliée au compte peut lire et modifier.
-- À appliquer dans Supabase › SQL Editor AVANT d'activer « OAuth Server ». Peut être relancé sans risque.
-- À relancer aussi après la création d'une nouvelle table (la boucle plus bas la ferme aux IA).
--
-- Un jeton donné à une IA par Supabase ouvre les mêmes tables que l'utilisateur ; il porte seulement en plus un « client_id ».
-- Ces règles (« restrictive » : elles s'ajoutent aux règles existantes) limitent donc le jeton DANS LA BASE, même s'il est
-- utilisé sans passer par le connecteur (supabase/functions/skanr) :
--   - sans ligne dans ia_acces : rien du tout ;
--   - mode « lecture » : collection, emplacements, listes, sessions de scan, historique, en lecture ;
--   - mode « modif »   : en plus, écrire dans collection, emplacements, listes et historique ;
--   - tout le reste (commandes et adresses, suivis, photos, prix, partages, eBay…) : jamais.
-- Le site et l'appli (jetons sans client_id) ne sont pas concernés.

create table if not exists public.ia_acces (
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  client_id   text not null,                            -- identifiant de l'IA (client OAuth)
  nom         text not null default '' check (length(nom) <= 120),
  mode        text not null default 'lecture' check (mode in ('lecture', 'modif')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (user_id, client_id)
);
alter table public.ia_acces enable row level security;
drop policy if exists "ia_acces: read"  on public.ia_acces;
drop policy if exists "ia_acces: write" on public.ia_acces;
-- l'IA peut lire son propre mode ; seul l'utilisateur, connecté au site, peut le donner ou le changer
create policy "ia_acces: read"  on public.ia_acces for select to authenticated
  using (auth.uid() = user_id and coalesce(auth.jwt() ->> 'client_id', client_id) = client_id);
create policy "ia_acces: write" on public.ia_acces for all to authenticated
  using (auth.uid() = user_id and (auth.jwt() ->> 'client_id') is null)
  with check (auth.uid() = user_id and (auth.jwt() ->> 'client_id') is null);
grant select, insert, update, delete on public.ia_acces to authenticated;
revoke all on public.ia_acces from anon;

-- vrai pour le site et l'appli ; pour une IA, selon le mode choisi par l'utilisateur
create or replace function public.ia_ok(ecrire boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select (auth.jwt() ->> 'client_id') is null or exists (
    select 1 from public.ia_acces a
    where a.user_id = auth.uid() and a.client_id = auth.jwt() ->> 'client_id' and (a.mode = 'modif' or not ecrire))
$$;
revoke all on function public.ia_ok(boolean) from public;
grant execute on function public.ia_ok(boolean) to authenticated;

do $$
declare t text;
  lisibles text[] := array['collection_items', 'locations', 'lists', 'historique', 'scan_sessions'];
  modifiables text[] := array['collection_items', 'locations', 'lists', 'historique'];
begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relrowsecurity and c.relname <> 'ia_acces' loop
    execute format('drop policy if exists "ia: lecture" on public.%I', t);
    execute format('drop policy if exists "ia: ajout" on public.%I', t);
    execute format('drop policy if exists "ia: modif" on public.%I', t);
    execute format('drop policy if exists "ia: suppr" on public.%I', t);
    execute format('drop policy if exists "ia: interdit" on public.%I', t);
    if t = any (lisibles) then
      execute format('create policy "ia: lecture" on public.%I as restrictive for select to authenticated using ((select public.ia_ok(false)))', t);
      if t = any (modifiables) then
        execute format('create policy "ia: ajout" on public.%I as restrictive for insert to authenticated with check ((select public.ia_ok(true)))', t);
        execute format('create policy "ia: modif" on public.%I as restrictive for update to authenticated using ((select public.ia_ok(true))) with check ((select public.ia_ok(true)))', t);
      else
        execute format('create policy "ia: ajout" on public.%I as restrictive for insert to authenticated with check ((select auth.jwt() ->> ''client_id'') is null)', t);
        execute format('create policy "ia: modif" on public.%I as restrictive for update to authenticated using ((select auth.jwt() ->> ''client_id'') is null)', t);
      end if;
      -- jamais d'effacement définitif par une IA (la suppression de SkanR est « douce » : deleted = true, annulable) ;
      -- exception : le ménage automatique des actions de plus de 90 jours (déclencheur de la table historique)
      if t = 'historique' then
        execute format('create policy "ia: suppr" on public.%I as restrictive for delete to authenticated using ((select auth.jwt() ->> ''client_id'') is null or at < now() - interval ''90 days'')', t);
      else
        execute format('create policy "ia: suppr" on public.%I as restrictive for delete to authenticated using ((select auth.jwt() ->> ''client_id'') is null)', t);
      end if;
    else
      execute format('create policy "ia: interdit" on public.%I as restrictive for all to authenticated using ((select auth.jwt() ->> ''client_id'') is null) with check ((select auth.jwt() ->> ''client_id'') is null)', t);
    end if;
  end loop;
end $$;

-- fichiers (photos de cartes) : jamais pour une IA
drop policy if exists "ia: interdit" on storage.objects;
create policy "ia: interdit" on storage.objects as restrictive for all to authenticated
  using ((select auth.jwt() ->> 'client_id') is null) with check ((select auth.jwt() ->> 'client_id') is null);
