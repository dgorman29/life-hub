-- The hub's own schema. Nothing here reads or changes any other app's tables.
-- Safe to share a Supabase project: only logins listed in life_hub.members can
-- use the hub, and each one sees only their own rows.

create schema if not exists life_hub;

create table life_hub.members (
  user_id uuid primary key references auth.users (id) on delete cascade
);

create table life_hub.docs (
  owner      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  collection text not null check (collection in ('tasks','dates','decisions','values','settings','checkins')),
  id         text not null check (length(id) between 1 and 200),
  data       jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 262144),
  updated_at timestamptz not null default now(),
  primary key (owner, collection, id)
);

create table life_hub.push_subscriptions (
  endpoint text primary key check (endpoint like 'https://%'),
  owner    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  p256dh   text not null,
  auth     text not null,
  timezone text not null
);

-- One reminder per person per day. Only the reminder function uses this.
create table life_hub.reminder_log (
  owner   uuid not null references auth.users (id) on delete cascade,
  sent_on date not null,
  primary key (owner, sent_on)
);

alter table life_hub.members            enable row level security;
alter table life_hub.docs               enable row level security;
alter table life_hub.push_subscriptions enable row level security;
alter table life_hub.reminder_log       enable row level security;

create function life_hub.is_member() returns boolean
  language sql stable security definer set search_path = '' as $$
  select exists (select 1 from life_hub.members where user_id = auth.uid())
$$;

create policy "own membership" on life_hub.members
  for select to authenticated using (user_id = (select auth.uid()));
create policy "own docs" on life_hub.docs
  for all to authenticated
  using (owner = (select auth.uid()) and (select life_hub.is_member()))
  with check (owner = (select auth.uid()) and (select life_hub.is_member()));
create policy "own devices" on life_hub.push_subscriptions
  for all to authenticated
  using (owner = (select auth.uid()) and (select life_hub.is_member()))
  with check (owner = (select auth.uid()) and (select life_hub.is_member()));

create function life_hub.touch() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;
create trigger touch before update on life_hub.docs for each row execute function life_hub.touch();

-- Changes some fields of a document in one step, so two devices editing different
-- fields don't undo each other. Runs with the caller's own rights.
create function life_hub.merge_doc(c text, i text, part jsonb) returns void
  language plpgsql security invoker set search_path = '' as $$
begin
  update life_hub.docs set data = data || part where owner = auth.uid() and collection = c and id = i;
  if not found then raise exception 'No such document' using errcode = '42501'; end if;
end $$;

revoke all on schema life_hub from public;
revoke execute on all functions in schema life_hub from public;
grant usage on schema life_hub to authenticated, service_role;
grant select on life_hub.members to authenticated;
grant select, insert, update, delete on life_hub.docs, life_hub.push_subscriptions to authenticated;
grant execute on function life_hub.is_member(), life_hub.merge_doc(text, text, jsonb) to authenticated;
grant select on life_hub.members, life_hub.docs to service_role;
grant select, delete on life_hub.push_subscriptions to service_role;
grant select, insert, delete on life_hub.reminder_log to service_role;
