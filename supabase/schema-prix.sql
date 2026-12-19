-- SkanR — encart de prix : offres Cardmarket relevées et règles de prix.
-- À appliquer dans Supabase › SQL Editor. Peut être relancé sans risque ; ne touche à aucune autre table.
--
-- prix_releves : la dernière lecture d'une fiche Cardmarket (une ligne par carte × langue × édition × foil), faite par
--   l'extension quand un compte ouvre la fiche carte sur le site. Partagée entre tous les comptes connectés : le
--   téléphone affiche le prix d'une carte dès qu'un compte l'a relevée. Chiffres seulement (prix, état, langue,
--   quantité, pays, pro oui/non), AUCUN pseudo de vendeur. Remplacée à chaque nouvelle lecture.
-- prix_regles : les règles de l'Auto-Pricing du compte (copiées depuis l'extension par le site) et les réglages de
--   l'encart, pour que le téléphone calcule le même prix. Lisibles seulement par leur propriétaire.

create table if not exists public.prix_releves (
  game      text not null,                     -- ygo, pk, pj, op, rb, mg
  cm_id     integer not null,                  -- idProduct Cardmarket
  lang      text not null,                     -- English, French…
  first_ed  text not null default '',          -- 'Y', 'N' ou '' (jeux sans 1re édition)
  foil      boolean not null default false,
  at        timestamptz not null default now(),
  offres    jsonb not null default '[]'::jsonb, -- [{ p: centimes, e: 'NM', l: 'French', q, c: pays, pro: 'pro'|'powerseller'|'', fe }]
  user_id   uuid default auth.uid() references auth.users (id) on delete set null,
  primary key (game, cm_id, lang, first_ed, foil)
);

alter table public.prix_releves enable row level security;
drop policy if exists "prix releves: read"   on public.prix_releves;
drop policy if exists "prix releves: insert" on public.prix_releves;
drop policy if exists "prix releves: update" on public.prix_releves;
create policy "prix releves: read"   on public.prix_releves for select to authenticated using (true);
create policy "prix releves: insert" on public.prix_releves for insert to authenticated with check (user_id = auth.uid());
create policy "prix releves: update" on public.prix_releves for update to authenticated using (true) with check (user_id = auth.uid());
grant select, insert, update on public.prix_releves to authenticated;
revoke all on public.prix_releves from anon;

create table if not exists public.prix_regles (
  user_id     uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  regles      jsonb not null default '{}'::jsonb,   -- règles de l'Auto-Pricing (extension, cmAutoPrix)
  opts        jsonb not null default '{}'::jsonb,   -- réglages de l'encart : { anglais, proSeul, sousPro }
  updated_at  timestamptz not null default now()
);

alter table public.prix_regles enable row level security;
drop policy if exists "own prix regles: all" on public.prix_regles;
create policy "own prix regles: all" on public.prix_regles for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant select, insert, update, delete on public.prix_regles to authenticated;
revoke all on public.prix_regles from anon;
