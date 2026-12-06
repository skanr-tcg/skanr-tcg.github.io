-- SkanR — listes du site sur ordinateur : extensions à compléter et decks.
-- À appliquer dans Supabase › SQL Editor. Peut être relancé sans risque ; ne touche à aucune autre table.
-- Même principe que la collection : identifiants créés par l'appareil, suppression « douce » (deleted = true).

create table if not exists public.lists (
  id          text primary key,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind        text not null check (kind in ('set', 'deck', 'wish', 'list')),
  name        text not null default '',
  game        text not null default 'ygo',
  data        jsonb not null default '{}'::jsonb,         -- set : { prefix, byVersion } ; deck : { main: [[carte, n]], extra, side, source }
  position    integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted     boolean not null default false
);
create index if not exists lists_user_idx on public.lists (user_id, updated_at desc);

alter table public.lists enable row level security;
drop policy if exists "own lists: read"   on public.lists;
drop policy if exists "own lists: insert" on public.lists;
drop policy if exists "own lists: update" on public.lists;
drop policy if exists "own lists: delete" on public.lists;
create policy "own lists: read"   on public.lists for select using (auth.uid() = user_id);
create policy "own lists: insert" on public.lists for insert with check (auth.uid() = user_id);
create policy "own lists: update" on public.lists for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own lists: delete" on public.lists for delete using (auth.uid() = user_id);

-- seuls les comptes connectés y ont accès
grant select, insert, update, delete on public.lists to authenticated;
revoke all on public.lists from anon;
