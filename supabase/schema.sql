-- Paar-App: Grundgerüst (Haushalt, Mitglieder, Einkaufsliste, To-dos)
-- Einmal komplett im Supabase SQL Editor ausführen.

-- ===== Tabellen =====
create table if not exists public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  invite_code text not null unique default upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6)),
  created_at timestamptz not null default now()
);

create table if not exists public.household_members (
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null,
  joined_at timestamptz not null default now(),
  primary key (household_id, user_id)
);

create table if not exists public.shopping_items (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name text not null,
  quantity text,
  category text not null default 'Sonstiges',
  done boolean not null default false,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  done_at timestamptz
);

create table if not exists public.todos (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  title text not null,
  notes text,
  due_date date,
  assigned_to uuid references auth.users(id) on delete set null,
  is_private boolean not null default false,
  done boolean not null default false,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  done_at timestamptz
);

create index if not exists shopping_items_household_idx on public.shopping_items(household_id);
create index if not exists todos_household_idx on public.todos(household_id);

-- ===== Hilfsfunktion: Ist der angemeldete Nutzer Mitglied? =====
create or replace function public.is_member(hid uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.household_members
    where household_id = hid and user_id = auth.uid()
  );
$$;

-- ===== Zugriffsschutz (RLS) =====
alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.shopping_items enable row level security;
alter table public.todos enable row level security;

drop policy if exists households_select on public.households;
create policy households_select on public.households
  for select to authenticated using (public.is_member(id));

drop policy if exists households_update on public.households;
create policy households_update on public.households
  for update to authenticated using (public.is_member(id)) with check (public.is_member(id));

drop policy if exists members_select on public.household_members;
create policy members_select on public.household_members
  for select to authenticated using (public.is_member(household_id));

drop policy if exists members_update_self on public.household_members;
create policy members_update_self on public.household_members
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists members_delete_self on public.household_members;
create policy members_delete_self on public.household_members
  for delete to authenticated using (user_id = auth.uid());

drop policy if exists shopping_all on public.shopping_items;
create policy shopping_all on public.shopping_items
  for all to authenticated
  using (public.is_member(household_id))
  with check (public.is_member(household_id));

drop policy if exists todos_select on public.todos;
create policy todos_select on public.todos
  for select to authenticated
  using (public.is_member(household_id) and (not is_private or created_by = auth.uid()));

drop policy if exists todos_insert on public.todos;
create policy todos_insert on public.todos
  for insert to authenticated
  with check (public.is_member(household_id) and created_by = auth.uid());

drop policy if exists todos_update on public.todos;
create policy todos_update on public.todos
  for update to authenticated
  using (public.is_member(household_id) and (not is_private or created_by = auth.uid()))
  with check (public.is_member(household_id) and (not is_private or created_by = auth.uid()));

drop policy if exists todos_delete on public.todos;
create policy todos_delete on public.todos
  for delete to authenticated
  using (public.is_member(household_id) and (not is_private or created_by = auth.uid()));

-- ===== Funktionen: Haushalt anlegen / beitreten =====
create or replace function public.create_household(p_name text, p_display_name text)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare hid uuid;
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  insert into public.households(name) values (coalesce(nullif(trim(p_name), ''), 'Unser Zuhause'))
    returning id into hid;
  insert into public.household_members(household_id, user_id, display_name)
    values (hid, auth.uid(), coalesce(nullif(trim(p_display_name), ''), 'Ich'));
  return hid;
end;
$$;

create or replace function public.join_household(p_code text, p_display_name text)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare hid uuid;
begin
  if auth.uid() is null then raise exception 'Nicht angemeldet'; end if;
  select id into hid from public.households where invite_code = upper(trim(p_code));
  if hid is null then raise exception 'Code nicht gefunden'; end if;
  if (select count(*) from public.household_members where household_id = hid) >= 6 then
    raise exception 'Haushalt ist voll';
  end if;
  insert into public.household_members(household_id, user_id, display_name)
    values (hid, auth.uid(), coalesce(nullif(trim(p_display_name), ''), 'Ich'))
    on conflict (household_id, user_id) do update set display_name = excluded.display_name;
  return hid;
end;
$$;

revoke all on function public.create_household(text, text) from public, anon;
revoke all on function public.join_household(text, text) from public, anon;
grant execute on function public.create_household(text, text) to authenticated;
grant execute on function public.join_household(text, text) to authenticated;
revoke all on function public.is_member(uuid) from public, anon;
grant execute on function public.is_member(uuid) to authenticated;

grant select, update on public.households to authenticated;
grant select, update, delete on public.household_members to authenticated;
grant select, insert, update, delete on public.shopping_items to authenticated;
grant select, insert, update, delete on public.todos to authenticated;

-- ===== Echtzeit-Sync =====
do $$
begin
  begin alter publication supabase_realtime add table public.shopping_items; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.todos; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.household_members; exception when duplicate_object then null; end;
end $$;

-- ===== Kostenplan (Migration "kostenplan", 13.12.2026) =====
-- Tabellen expenses + settlements, RLS für Mitglieder, Funktion settle_expenses(p_household)
-- (50/50-Ausgleich zwischen zwei Personen), Echtzeit für beide Tabellen.
-- Vollständige Definition wurde direkt per Supabase-Migration eingespielt.
