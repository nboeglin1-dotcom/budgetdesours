-- Solde des Ours : notifications des promos sur l'iPhone (Web Push).
-- À coller une seule fois dans Supabase : SQL Editor → New query → Run.

create table if not exists public.push_abonnements (
  user_id uuid primary key default auth.uid() references auth.users on delete cascade,
  foyer_id uuid not null references public.foyers on delete cascade,
  abonnement jsonb not null,
  appareil text,
  promos boolean not null default true,
  modifie_le timestamptz not null default now()
);
alter table public.push_abonnements enable row level security;
drop policy if exists "mon abonnement" on public.push_abonnements;
create policy "mon abonnement" on public.push_abonnements for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and foyer_id in (select foyer_id from public.membres where user_id = auth.uid()));
grant select, insert, update, delete on public.push_abonnements to authenticated;

-- Lecture des abonnements par l'envoi automatique (action GitHub « Notifier les promos ») :
-- seulement avec le secret d'envoi (la base n'en garde que l'empreinte).
create extension if not exists pgcrypto with schema extensions;
create or replace function public.abonnements_promos(secret text)
returns table (user_id uuid, abonnement jsonb)
language plpgsql security definer set search_path = public, extensions as $$
begin
  if encode(extensions.digest(secret, 'sha256'), 'hex') <> '29fdeeb981cb8a6abbabe931b0e89d458341bac3c5cd81817a05144f159a6e23' then raise exception 'refusé'; end if;
  return query select a.user_id, a.abonnement from push_abonnements a where a.promos;
end $$;
create or replace function public.oublier_abonnement(secret text, qui uuid)
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if encode(extensions.digest(secret, 'sha256'), 'hex') <> '29fdeeb981cb8a6abbabe931b0e89d458341bac3c5cd81817a05144f159a6e23' then raise exception 'refusé'; end if;
  delete from push_abonnements where user_id = qui;
end $$;
revoke all on function public.abonnements_promos(text) from public;
revoke all on function public.oublier_abonnement(text, uuid) from public;
grant execute on function public.abonnements_promos(text) to anon, authenticated;
grant execute on function public.oublier_abonnement(text, uuid) to anon, authenticated;
