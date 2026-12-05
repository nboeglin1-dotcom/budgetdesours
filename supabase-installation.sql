-- Solde des Ours : tables et règles d'accès de la synchronisation.
-- À coller une seule fois dans Supabase : SQL Editor → New query → Run.
-- Les données envoyées sont chiffrées sur les téléphones : la base ne stocke que du texte illisible.

-- 1. Tables
create table if not exists public.foyers (
  id uuid primary key default gen_random_uuid(),
  cree_le timestamptz not null default now()
);

create table if not exists public.membres (
  user_id uuid primary key references auth.users on delete cascade,
  foyer_id uuid not null references public.foyers on delete cascade,
  rejoint_le timestamptz not null default now()
);

create table if not exists public.elements (
  foyer_id uuid not null references public.foyers on delete cascade,
  id text not null,
  contenu text not null,
  supprime boolean not null default false,
  modifie_le timestamptz not null default clock_timestamp(),
  modifie_par uuid default auth.uid(),
  primary key (foyer_id, id)
);
create index if not exists elements_foyer_modifie on public.elements (foyer_id, modifie_le);

-- 2. Heure du serveur à chaque écriture (pas celle des téléphones)
create or replace function public.elements_horodatage() returns trigger
language plpgsql as $$
begin
  new.modifie_le := clock_timestamp();
  new.modifie_par := auth.uid();
  return new;
end $$;
drop trigger if exists elements_horodatage on public.elements;
create trigger elements_horodatage before insert or update on public.elements
  for each row execute function public.elements_horodatage();

-- 3. Règles d'accès : chacun ne voit que les données de son foyer
alter table public.foyers enable row level security;
alter table public.membres enable row level security;
alter table public.elements enable row level security;

drop policy if exists "mon foyer" on public.foyers;
create policy "mon foyer" on public.foyers for select to authenticated
  using (id in (select foyer_id from public.membres where user_id = auth.uid()));

drop policy if exists "moi" on public.membres;
create policy "moi" on public.membres for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "elements du foyer" on public.elements;
create policy "elements du foyer" on public.elements for all to authenticated
  using (foyer_id in (select foyer_id from public.membres where user_id = auth.uid()))
  with check (foyer_id in (select foyer_id from public.membres where user_id = auth.uid()));

grant select on public.foyers, public.membres to authenticated;
grant select, insert, update on public.elements to authenticated;

-- 4. Créer le foyer (téléphone principal) et le rejoindre (téléphone de Julie, avec le code)
create or replace function public.creer_foyer() returns uuid
language plpgsql security definer set search_path = public as $$
declare f uuid;
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  select foyer_id into f from membres where user_id = auth.uid();
  if f is not null then return f; end if;
  insert into foyers default values returning id into f;
  insert into membres (user_id, foyer_id) values (auth.uid(), f);
  return f;
end $$;

create or replace function public.rejoindre_foyer(code uuid) returns uuid
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  if not exists (select 1 from foyers where id = code) then raise exception 'Code du foyer inconnu'; end if;
  if exists (select 1 from membres where user_id = auth.uid() and foyer_id = code) then return code; end if;
  if (select count(*) from membres where foyer_id = code) >= 2 then raise exception 'Ce foyer a déjà ses deux téléphones'; end if;
  insert into membres (user_id, foyer_id) values (auth.uid(), code)
    on conflict (user_id) do update set foyer_id = excluded.foyer_id;
  return code;
end $$;

revoke all on function public.creer_foyer() from public, anon;
revoke all on function public.rejoindre_foyer(uuid) from public, anon;
grant execute on function public.creer_foyer() to authenticated;
grant execute on function public.rejoindre_foyer(uuid) to authenticated;
