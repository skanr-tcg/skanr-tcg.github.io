-- SkanR — numéros de suivi des commandes Cardmarket, scannés dans l'appli (page Commandes).
-- À appliquer dans Supabase › SQL Editor. Peut être relancé sans risque ; ne touche à aucune autre table.
-- Une ligne par commande (numéro de commande Cardmarket). L'extension BetterCardMarket les lira via le site pour
-- remplir le champ « Numéro de suivi » de la commande (jamais « marquer comme envoyée ») puis notera sent_at.

create table if not exists public.suivis (
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  order_id    text not null,                              -- numéro de commande Cardmarket
  tracking    text not null,                              -- numéro de suivi, sans espaces
  carrier     text not null default '',                   -- laposte, colissimo, mondialrelay, autre
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  sent_at     timestamptz,                                -- saisi sur Cardmarket par l'extension (null = en attente)
  primary key (user_id, order_id)
);

alter table public.suivis enable row level security;
drop policy if exists "own suivis: read"   on public.suivis;
drop policy if exists "own suivis: insert" on public.suivis;
drop policy if exists "own suivis: update" on public.suivis;
drop policy if exists "own suivis: delete" on public.suivis;
create policy "own suivis: read"   on public.suivis for select using (auth.uid() = user_id);
create policy "own suivis: insert" on public.suivis for insert with check (auth.uid() = user_id);
create policy "own suivis: update" on public.suivis for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own suivis: delete" on public.suivis for delete using (auth.uid() = user_id);

-- seuls les comptes connectés y ont accès
grant select, insert, update, delete on public.suivis to authenticated;
revoke all on public.suivis from anon;
