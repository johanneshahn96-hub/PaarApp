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


-- ===== Kostenplan (13.12.2026) =====
create table if not exists public.settlements (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  settled_at timestamptz not null default now(),
  settled_by uuid default auth.uid(),
  total numeric(10,2) not null default 0,
  transfer_amount numeric(10,2) not null default 0,
  from_user uuid references auth.users(id) on delete set null,
  to_user uuid references auth.users(id) on delete set null
);
create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  title text not null,
  amount numeric(10,2) not null check (amount > 0),
  paid_by uuid not null references auth.users(id) on delete cascade,
  spent_on date not null default current_date,
  settlement_id uuid references public.settlements(id) on delete set null,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists expenses_household_idx on public.expenses(household_id);
create index if not exists settlements_household_idx on public.settlements(household_id);
alter table public.expenses enable row level security;
alter table public.settlements enable row level security;
drop policy if exists expenses_all on public.expenses;
create policy expenses_all on public.expenses for all to authenticated
  using (public.is_member(household_id)) with check (public.is_member(household_id));
drop policy if exists settlements_all on public.settlements;
create policy settlements_all on public.settlements for all to authenticated
  using (public.is_member(household_id)) with check (public.is_member(household_id));
grant select, insert, update, delete on public.expenses to authenticated;
grant select, insert, update, delete on public.settlements to authenticated;

create or replace function public.settle_expenses(p_household uuid)
returns uuid
language plpgsql security invoker set search_path = public
as $$
declare
  sid uuid; v_total numeric := 0; a uuid; b uuid; sa numeric := 0; sb numeric := 0; diff numeric;
begin
  if not public.is_member(p_household) then raise exception 'Kein Zugriff'; end if;
  select coalesce(sum(amount),0) into v_total from public.expenses where household_id = p_household and settlement_id is null;
  if v_total = 0 then raise exception 'Keine offenen Ausgaben'; end if;
  select user_id into a from public.household_members where household_id = p_household order by joined_at limit 1;
  select user_id into b from public.household_members where household_id = p_household order by joined_at offset 1 limit 1;
  select coalesce(sum(amount),0) into sa from public.expenses where household_id = p_household and settlement_id is null and paid_by = a;
  select coalesce(sum(amount),0) into sb from public.expenses where household_id = p_household and settlement_id is null and paid_by = b;
  diff := round((sa - sb) / 2, 2);
  insert into public.settlements(household_id, total, transfer_amount, from_user, to_user)
    values (p_household, v_total, abs(diff),
            case when diff > 0 then b when diff < 0 then a end,
            case when diff > 0 then a when diff < 0 then b end)
    returning id into sid;
  update public.expenses set settlement_id = sid where household_id = p_household and settlement_id is null;
  return sid;
end;
$$;
revoke all on function public.settle_expenses(uuid) from public, anon;
grant execute on function public.settle_expenses(uuid) to authenticated;

do $$
begin
  begin alter publication supabase_realtime add table public.expenses; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.settlements; exception when duplicate_object then null; end;
end $$;

-- ===== Gemeinsamer Kalender (13.12.2026) =====
-- Tabelle app_config (ohne API-Zugriff) speichert den geheimen Kalender-Link je Haushalt.
-- Funktion get_shared_cal_url() liefert ihn nur an Mitglieder; genutzt von der Edge Function "kalender".
create table if not exists public.app_config (
  household_id uuid not null references public.households(id) on delete cascade,
  key text not null,
  value text not null,
  primary key (household_id, key)
);
alter table public.app_config enable row level security;
revoke all on public.app_config from anon, authenticated;
create or replace function public.get_shared_cal_url()
returns text language sql stable security definer set search_path = public as $$
  select c.value from public.app_config c
  join public.household_members m on m.household_id = c.household_id
  where m.user_id = auth.uid() and c.key = 'shared_cal_url' limit 1;
$$;
revoke all on function public.get_shared_cal_url() from public, anon;
grant execute on function public.get_shared_cal_url() to authenticated;
-- Link selbst wird NICHT im Repo gespeichert (öffentlich!).

-- ===== Haushaltsplan (13.12.2026) =====
-- chores: wiederkehrende Aufgaben (interval_days, mode: fixed/rotate/anyone, next_due)
-- chore_log: Verlauf; complete_chore(p_chore) setzt next_due = heute + Rhythmus und wechselt bei "rotate" die Person.
create table if not exists public.chores (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  title text not null,
  interval_days int not null default 7 check (interval_days between 1 and 366),
  mode text not null default 'anyone' check (mode in ('fixed','rotate','anyone')),
  assigned_to uuid references auth.users(id) on delete set null,
  next_due date not null default current_date,
  last_done_at timestamptz,
  last_done_by uuid references auth.users(id) on delete set null,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create table if not exists public.chore_log (
  id uuid primary key default gen_random_uuid(),
  chore_id uuid not null references public.chores(id) on delete cascade,
  household_id uuid not null references public.households(id) on delete cascade,
  done_by uuid default auth.uid(),
  done_at timestamptz not null default now()
);
alter table public.chores enable row level security;
alter table public.chore_log enable row level security;
drop policy if exists chores_all on public.chores;
create policy chores_all on public.chores for all to authenticated
  using (public.is_member(household_id)) with check (public.is_member(household_id));
drop policy if exists chore_log_all on public.chore_log;
create policy chore_log_all on public.chore_log for all to authenticated
  using (public.is_member(household_id)) with check (public.is_member(household_id));
grant select, insert, update, delete on public.chores to authenticated;
grant select, insert, update, delete on public.chore_log to authenticated;
create or replace function public.complete_chore(p_chore uuid)
returns void language plpgsql security invoker set search_path = public as $$
declare c public.chores; other uuid;
begin
  select * into c from public.chores where id = p_chore;
  if c.id is null then raise exception 'Aufgabe nicht gefunden'; end if;
  if c.mode = 'rotate' then
    select user_id into other from public.household_members
      where household_id = c.household_id and user_id <> auth.uid() order by joined_at limit 1;
  end if;
  update public.chores set last_done_at = now(), last_done_by = auth.uid(),
    next_due = current_date + c.interval_days,
    assigned_to = case when c.mode = 'rotate' then coalesce(other, auth.uid()) else c.assigned_to end
  where id = p_chore;
  insert into public.chore_log(chore_id, household_id, done_by) values (c.id, c.household_id, auth.uid());
end; $$;
revoke all on function public.complete_chore(uuid) from public, anon;
grant execute on function public.complete_chore(uuid) to authenticated;

-- ===== complete_chore: Wochentag beibehalten (13.12.2026) =====
-- Rhythmen in ganzen Wochen bleiben am geplanten Wochentag; Datum nach deutscher Zeit.
create or replace function public.complete_chore(p_chore uuid)
returns void language plpgsql security invoker set search_path = public as $$
declare c public.chores; other uuid; today date := (now() at time zone 'Europe/Berlin')::date; nxt date;
begin
  select * into c from public.chores where id = p_chore;
  if c.id is null then raise exception 'Aufgabe nicht gefunden'; end if;
  if c.mode = 'rotate' then
    select user_id into other from public.household_members
      where household_id = c.household_id and user_id <> auth.uid() order by joined_at limit 1;
  end if;
  if c.interval_days % 7 = 0 then
    nxt := c.next_due + c.interval_days;
    while nxt <= today loop nxt := nxt + c.interval_days; end loop;
  else
    nxt := today + c.interval_days;
  end if;
  update public.chores set last_done_at = now(), last_done_by = auth.uid(), next_due = nxt,
    assigned_to = case when c.mode = 'rotate' then coalesce(other, auth.uid()) else c.assigned_to end
  where id = p_chore;
  insert into public.chore_log(chore_id, household_id, done_by) values (c.id, c.household_id, auth.uid());
end; $$;

-- ===== Mehrere Kalender (13.12.2026) =====
-- Links als app_config-Schlüssel shared_cal_url, shared_cal_url_2, ... (nicht im Repo!)
create or replace function public.get_shared_cal_urls()
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(c.value order by c.key), '{}') from public.app_config c
  join public.household_members m on m.household_id = c.household_id
  where m.user_id = auth.uid() and c.key like 'shared_cal_url%';
$$;
revoke all on function public.get_shared_cal_urls() from public, anon;
grant execute on function public.get_shared_cal_urls() to authenticated;

-- ===== Kosten-Aufteilung (13.12.2026) =====
-- expenses.split: 'half' (50/50) oder 'other' (komplett für die andere Person).
-- settle_expenses: Guthaben je Person = Σ (half → Betrag/2, other → Betrag); Ausgleich = Differenz.
alter table public.expenses add column if not exists split text not null default 'half' check (split in ('half','other'));

-- ===== Listen-Modul (13.12.2026) =====
-- lists(kind: normal/template/trip, is_private) + list_items(note, url, price, done)
-- Private Listen sieht nur, wer sie angelegt hat. create_trip_from_template(p_template, p_title) kopiert eine Vorlage.
-- Vollständige Definition: Supabase-Migration "listen_modul" (Tabellen, RLS, Funktion, Startlisten + Vorlagen Urlaub/Wochenendtrip/Camping).

-- ===== Piet + Abfall in der Datenbank (14.12.2026) =====
-- pets(name, food_name), pet_weights(measured_on, kg; unique je Tag), pet_health(kind, done_on, next_due, note) – RLS für Mitglieder.
-- waste_events(household_id, uid, event_date, title, description) – Upload der AWG-ICS in der App (upsert über uid).
-- get_waste_feed(p_household) + Edge Function "abfall": öffentlicher ICS-Feed mit Erinnerung am Vorabend
--   und automatischem Hinweis 30 Tage vor dem letzten Termin.
-- Vollständige Definition: Supabase-Migrationen "hund_und_abfall" und "abfall_feed_funktion".

-- ===== KI-Angebotssuche (14.12.2026) =====
-- offer_requests(scope shopping|item, list_item_id, status pending|done|error, message)
-- offers(shopping_item_id|list_item_id, store, product, price, old_price, valid_until, url, note)
-- View offer_work (nur für Server/KI-Aufgabe): offene Anfragen inkl. Artikel als JSON.
-- Eine geplante Claude-Aufgabe sucht täglich 06:47 automatisch (mode ki). Knopf: Edge Function angebote-start (mode sofort, alle Märkte über kaufDA + Prospekte Kaufland/Aldi Süd, ohne KI).
-- Migrationen "angebotssuche_sofortstart", "angebotssuche_sofort_ohne_schluessel": claimed_at, mode, claim_offer_work().
-- Vollständige Definition: Supabase-Migration "ki_angebotssuche".

-- ===== Wochentage, Piet-Vorrat, Test-Ausgleiche (14.12.2026) =====
-- chores.weekdays int[] (ISO 1=Mo..7=So); next_weekday_after(); complete_chore berücksichtigt Wochentage.
-- pet_supplies(kind Futter/Supplement/Snack/Kauartikel/Pflege/Sonstiges, name, note).
-- settlements.is_test (2 Test-Ausgleiche vom 13.12.2026 markiert).
-- Vollständige Definition: Supabase-Migration "wochentage_vorrat_testausgleich".

-- ===== Haushalt: „Zusammen“ (14.12.2026) =====
alter table public.chores drop constraint if exists chores_mode_check;
alter table public.chores add constraint chores_mode_check check (mode in ('fixed','rotate','anyone','together'));

-- ===== Piets Einkaufsliste (14.12.2026) =====
-- lists.purpose (eindeutig je Haushalt); Liste „Piet – Einkauf“ mit purpose = 'pet_shopping'.
alter table public.lists add column if not exists purpose text;
create unique index if not exists lists_purpose_uniq on public.lists(household_id, purpose) where purpose is not null;
