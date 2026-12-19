-- SkanR — historique des actions sur la collection (core/historique.js), annulables depuis l'appli et le site.
-- À appliquer dans Supabase › SQL Editor. Peut être relancé sans risque ; ne touche à aucune autre table.
-- Une ligne par action : ops = [{ t: 'maj', ids, avant, apres } | { t: 'ajout', ids } | { t: 'suppr', ids, on }].
-- Lisible et modifiable seulement par son propriétaire. Les lignes de plus de 90 jours sont supprimées à l'écriture.

create table if not exists public.historique (
  id         text primary key,
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  at         timestamptz not null default now(),
  source     text not null default '',          -- appli, site
  label      text not null default '',
  ops        jsonb not null default '[]'::jsonb,
  annule_at  timestamptz
);
create index if not exists historique_user_at on public.historique (user_id, at desc);

alter table public.historique enable row level security;
drop policy if exists "own historique: all" on public.historique;
create policy "own historique: all" on public.historique for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant select, insert, update, delete on public.historique to authenticated;
revoke all on public.historique from anon;

-- ménage : à chaque ajout, les actions de plus de 90 jours du même compte disparaissent
create or replace function public.historique_menage() returns trigger language plpgsql security invoker as $$
begin
  delete from public.historique where user_id = new.user_id and at < now() - interval '90 days';
  return new;
end $$;
drop trigger if exists historique_menage on public.historique;
create trigger historique_menage after insert on public.historique for each row execute function public.historique_menage();
