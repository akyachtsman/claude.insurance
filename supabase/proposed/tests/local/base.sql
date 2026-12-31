-- A stand-in for what Supabase provides, enough to run this repo's migrations.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create role supabase_admin nologin; create role authenticator nologin; create role supabase_auth_admin nologin;
  end if;
end $$;
create schema auth; create schema storage; create schema extensions;
create table auth.users (
  id uuid primary key default gen_random_uuid(), email text unique, encrypted_password text,
  email_confirmed_at timestamptz default now(), confirmation_token text default '', recovery_token text default '',
  email_change_token_new text default '', email_change text default '', raw_user_meta_data jsonb, raw_app_meta_data jsonb,
  invited_at timestamptz, last_sign_in_at timestamptz, banned_until timestamptz, deleted_at timestamptz, created_at timestamptz default now(), updated_at timestamptz);
create table auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id) on delete cascade, status text);
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select auth.jwt() ->> 'role' $$;
grant usage on schema auth to anon, authenticated, service_role;
create table storage.buckets (id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, owner uuid, owner_id text, created_at timestamptz default now());
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
create function storage.operation() returns text language sql stable as $$ select current_setting('storage.operation', true) $$;
create function storage.allow_only_operation(expected_operation text) returns boolean language sql stable as $$ select coalesce(regexp_replace(storage.operation(), '^storage\.', '') = regexp_replace(expected_operation, '^storage\.', ''), false) and expected_operation <> '' $$;
grant usage on schema storage to anon, authenticated, service_role;
grant all on storage.objects, storage.buckets to anon, authenticated, service_role;
set client_min_messages = error; create publication supabase_realtime; reset client_min_messages;
-- Realtime's own: a message sent from the database is a row, and joining a private channel is
-- being able to read it. `realtime.topic()` is the channel being joined.
create schema if not exists realtime;
create table realtime.messages (id bigint generated always as identity, topic text not null, extension text not null, payload jsonb, event text, private boolean);
alter table realtime.messages enable row level security;
create function realtime.topic() returns text language sql stable as $$ select nullif(current_setting('realtime.topic', true), '') $$;
create function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void language sql as $$ insert into realtime.messages (payload, event, topic, private, extension) values ($1, $2, $3, $4, 'broadcast') $$;
grant usage on schema realtime to anon, authenticated, service_role;
grant select, insert on realtime.messages to anon, authenticated, service_role;
grant usage on schema public to anon, authenticated, service_role;
-- Supabase's own event trigger function; the first migration only revokes it.
create function public.rls_auto_enable() returns void language sql as 'select';
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
