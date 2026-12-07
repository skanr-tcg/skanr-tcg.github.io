-- SkanR — dernière relève des commandes Cardmarket, copiée par le site pour la page Commandes de l'appli.
-- À appliquer dans Supabase › SQL Editor. Peut être relancé sans risque ; ne touche à aucune autre table.
-- Une seule ligne par compte, remplacée à chaque nouvelle relève (la table ne grossit pas) ; lisible seulement
-- par son propriétaire. data = la relève telle que la donne le programme local : { at, jeux: { <jeu>: <export CSV> }, erreur, erreur_at }.

create table if not exists public.releves (
  user_id     uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  at          bigint not null default 0,                -- date de la relève (millisecondes)
  data        jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);

alter table public.releves enable row level security;
drop policy if exists "own releve: read"   on public.releves;
drop policy if exists "own releve: insert" on public.releves;
drop policy if exists "own releve: update" on public.releves;
drop policy if exists "own releve: delete" on public.releves;
create policy "own releve: read"   on public.releves for select using (auth.uid() = user_id);
create policy "own releve: insert" on public.releves for insert with check (auth.uid() = user_id);
create policy "own releve: update" on public.releves for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own releve: delete" on public.releves for delete using (auth.uid() = user_id);

-- seuls les comptes connectés y ont accès
grant select, insert, update, delete on public.releves to authenticated;
revoke all on public.releves from anon;
