-- SkanR — tables du site sur ordinateur (phase 0) : la collection et les emplacements.
-- À appliquer dans Supabase › SQL Editor. Peut être relancé sans risque.
-- N'efface ni ne modifie rien d'existant : la table scan_sessions de l'appli reste telle quelle.
-- Même principe que les sessions : identifiants créés par l'appareil, dates fixées par l'appareil (synchronisation),
-- suppression « douce » (deleted = true) pour que la suppression se propage entre appareils.

-- ---------- emplacements (boîtes, classeurs, racks) ----------
create table if not exists public.locations (
  id          text primary key,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name        text not null default '',                 -- « Classeur A », « Boîte 3 »
  kind        text not null default 'boite' check (kind in ('boite', 'classeur', 'rack')),
  comment     text not null default '',                 -- commentaire Cardmarket par défaut (ex. CM12)
  position    integer not null default 0,               -- ordre de préparation des commandes
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted     boolean not null default false
);
create index if not exists locations_user_idx on public.locations (user_id, updated_at desc);

-- ---------- collection : une ligne = un exemplaire (ou un lot identique, avec sa quantité) ----------
create table if not exists public.collection_items (
  id          text primary key,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  game        text not null default 'ygo' check (game in ('ygo', 'op', 'pk', 'pj', 'rb', 'nm', 'mg')),
  card_key    text not null,                            -- code du set sans la langue (MP24-001)
  code        text not null default '',                 -- code imprimé sur la carte (MP24-FR001)
  cm_id       bigint,                                   -- produit Cardmarket (version exacte)
  name        text not null default '',                 -- nom affiché, pour chercher sans charger la base du jeu
  set_name    text not null default '',
  rarity      text not null default '',
  lang        text not null default 'French',
  condition   text check (condition in ('MT', 'NM', 'EX', 'GD', 'LP', 'PL', 'PO')),   -- vide = pas encore choisi
  first_ed    boolean not null default false,
  signed      boolean not null default false,
  foil        boolean not null default false,
  qty         integer not null default 1 check (qty >= 0),
  price       numeric(10, 2),                           -- mon prix de vente
  buy_price   numeric(10, 2),                           -- prix d'achat (plus-value)
  status      text not null default 'collection' check (status in ('collection', 'avendre', 'cm', 'ebay', 'vinted', 'vendu')),
  location_id text references public.locations (id) on delete set null,
  comment     text not null default '',                 -- commentaire Cardmarket (ex. CM12-04)
  tags        text[] not null default '{}',
  source      text not null default '',                 -- « session:<id> », « import:<id> », « manuel »
  sold_price  numeric(10, 2),
  sold_at     timestamptz,
  extra       jsonb not null default '{}'::jsonb,       -- champs propres à un jeu, sans changer la table
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted     boolean not null default false
);
-- Magic (mg) et Pokémon JP (pj) ajoutés après la création de la table : la règle des jeux acceptés est remplacée (sans rien effacer)
alter table public.collection_items drop constraint if exists collection_items_game_check;
alter table public.collection_items add constraint collection_items_game_check check (game in ('ygo', 'op', 'pk', 'pj', 'rb', 'nm', 'mg'));
create index if not exists collection_items_user_idx   on public.collection_items (user_id, updated_at desc);
create index if not exists collection_items_status_idx on public.collection_items (user_id, game, status);

-- ---------- chaque compte ne voit et ne modifie que ses propres lignes ----------
alter table public.locations        enable row level security;
alter table public.collection_items enable row level security;

drop policy if exists "own locations: read"   on public.locations;
drop policy if exists "own locations: insert" on public.locations;
drop policy if exists "own locations: update" on public.locations;
drop policy if exists "own locations: delete" on public.locations;
create policy "own locations: read"   on public.locations for select using (auth.uid() = user_id);
create policy "own locations: insert" on public.locations for insert with check (auth.uid() = user_id);
create policy "own locations: update" on public.locations for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own locations: delete" on public.locations for delete using (auth.uid() = user_id);

drop policy if exists "own items: read"   on public.collection_items;
drop policy if exists "own items: insert" on public.collection_items;
drop policy if exists "own items: update" on public.collection_items;
drop policy if exists "own items: delete" on public.collection_items;
create policy "own items: read"   on public.collection_items for select using (auth.uid() = user_id);
create policy "own items: insert" on public.collection_items for insert with check (auth.uid() = user_id);
create policy "own items: update" on public.collection_items for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own items: delete" on public.collection_items for delete using (auth.uid() = user_id);

-- seuls les comptes connectés y ont accès (comme scan_sessions)
grant select, insert, update, delete on public.locations, public.collection_items to authenticated;
revoke all on public.locations, public.collection_items from anon;
