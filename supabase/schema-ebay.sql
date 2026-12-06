-- SkanR — comptes eBay reliés au site (fonction supabase/functions/ebay).
-- À appliquer dans Supabase › SQL Editor. Peut être relancé sans risque ; ne touche à aucune autre table.
-- Les jetons eBay ne sortent jamais vers le navigateur : aucune règle d'accès n'est donnée aux comptes du site,
-- seule la fonction (clé de service) lit et écrit cette table.

create table if not exists public.ebay_accounts (
  user_id            uuid not null references auth.users (id) on delete cascade,
  env                text not null default 'sandbox' check (env in ('sandbox', 'production')),
  ebay_user_id       text,                     -- identifiant eBay (sert aux avis de suppression de compte)
  ebay_username      text,
  access_token       text,
  access_expires_at  timestamptz,
  refresh_token      text not null,
  refresh_expires_at timestamptz,
  scopes             text not null default '',
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  primary key (user_id, env)
);
create index if not exists ebay_accounts_ebay_user_idx on public.ebay_accounts (ebay_user_id);

alter table public.ebay_accounts enable row level security;
revoke all on public.ebay_accounts from anon, authenticated;
grant select, insert, update, delete on public.ebay_accounts to service_role;   -- plus donné d'office aux nouvelles tables
