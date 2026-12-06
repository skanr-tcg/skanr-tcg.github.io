-- SkanR — liens de partage en lecture seule (classeur, vue de la collection, liste, deck), ouverts sans compte.
-- À appliquer dans Supabase › SQL Editor. Peut être relancé sans risque ; ne touche à aucune autre table.
-- Le lien contient un identifiant long et aléatoire. Personne ne peut lister les partages : la page publique ne lit
-- qu'un partage dont elle connaît l'identifiant, par la fonction get_share (pas de lecture directe de la table).
-- Le contenu est une copie figée au moment du partage (noms, codes, raretés, quantités, images, prix si choisi) :
-- rien d'autre de la collection, ni le compte, ni l'e-mail.

create table if not exists public.shares (
  id          text primary key check (id ~ '^[A-Za-z0-9_-]{20,40}$'),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind        text not null default 'vue' check (kind in ('vue', 'classeur', 'set', 'deck')),
  title       text not null default '' check (length(title) <= 120),
  data        jsonb not null default '{}'::jsonb check (pg_column_size(data) < 3000000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists shares_user_idx on public.shares (user_id, updated_at desc);

alter table public.shares enable row level security;
drop policy if exists "own shares: read"   on public.shares;
drop policy if exists "own shares: insert" on public.shares;
drop policy if exists "own shares: update" on public.shares;
drop policy if exists "own shares: delete" on public.shares;
create policy "own shares: read"   on public.shares for select using (auth.uid() = user_id);
create policy "own shares: insert" on public.shares for insert with check (auth.uid() = user_id);
create policy "own shares: update" on public.shares for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own shares: delete" on public.shares for delete using (auth.uid() = user_id);
grant select, insert, update, delete on public.shares to authenticated;
revoke all on public.shares from anon;

-- lecture publique d'UN partage, par son identifiant
create or replace function public.get_share(p_id text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('kind', kind, 'title', title, 'data', data, 'updated_at', updated_at)
  from public.shares where id = p_id
$$;
revoke all on function public.get_share(text) from public;
grant execute on function public.get_share(text) to anon, authenticated;
