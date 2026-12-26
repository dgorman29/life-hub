-- Runs against an empty local Postgres (see tests/run-database.sh). Any failure stops it.
\set ON_ERROR_STOP on
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth; grant usage on schema auth to authenticated, anon, service_role;
create table auth.users (id uuid primary key, email text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.uid', true), '')::uuid $$;
insert into auth.users values ('00000000-0000-0000-0000-00000000000a','a@x'),('00000000-0000-0000-0000-00000000000b','b@x'),('00000000-0000-0000-0000-00000000000c','c@x');
\ir ../supabase/migrations/20261226000000_life_hub.sql
insert into life_hub.members values ('00000000-0000-0000-0000-00000000000a'),('00000000-0000-0000-0000-00000000000b');
create function pg_temp.t(ok boolean, what text) returns void language plpgsql as $$ begin if ok is not true then raise exception 'FAILED: %', what; end if; raise notice 'ok: %', what; end $$;
create function pg_temp.refused(q text, what text) returns void language plpgsql as $$ begin begin execute q; exception when insufficient_privilege or check_violation then raise notice 'ok: %', what; return; end; raise exception 'FAILED: %', what; end $$;

set role authenticated; set request.uid = '00000000-0000-0000-0000-00000000000a';
insert into life_hub.docs (collection,id,data) values ('tasks','1','{"title":"x","done":false}');
select life_hub.merge_doc('tasks','1','{"done":true}');
select pg_temp.t((select data = '{"title":"x","done":true}' from life_hub.docs), 'member saves and merges');
select pg_temp.refused($$select life_hub.merge_doc('tasks','none','{}')$$, 'merge needs an existing document');
select pg_temp.refused($$insert into life_hub.docs (owner,collection,id,data) values ('00000000-0000-0000-0000-00000000000b','tasks','2','{}')$$, 'cannot write as someone else');
select pg_temp.refused($$insert into life_hub.members values ('00000000-0000-0000-0000-00000000000c')$$, 'cannot add members');
select pg_temp.refused($$select * from life_hub.reminder_log$$, 'reminder log is closed');
set request.uid = '00000000-0000-0000-0000-00000000000b';
select pg_temp.t((select count(*) = 0 from life_hub.docs), 'another member sees nothing');
with d as (delete from life_hub.docs returning 1) select pg_temp.t((select count(*) = 0 from d), 'another member deletes nothing');
set request.uid = '00000000-0000-0000-0000-00000000000c';
select pg_temp.t((select count(*) = 0 from life_hub.docs) and not life_hub.is_member(), 'a login that is not a member sees nothing');
select pg_temp.refused($$insert into life_hub.docs (collection,id,data) values ('tasks','3','{}')$$, 'a login that is not a member cannot save');
set role anon; set request.uid = '';
select pg_temp.refused($$select * from life_hub.docs$$, 'signed-out visitors are refused');
select pg_temp.refused($$select life_hub.merge_doc('tasks','1','{}')$$, 'signed-out visitors cannot call functions');
set role service_role;
select pg_temp.t((select count(*) = 1 from life_hub.docs), 'the reminder function can read');
insert into life_hub.reminder_log values ('00000000-0000-0000-0000-00000000000a','2027-01-04');
