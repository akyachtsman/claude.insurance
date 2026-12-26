-- Requests become conversations. APPLIED 2026-12-25 as version 20261225184249, with the
-- owner's approval, after 20261225184155_broker_desk_access.sql, whose
-- private.broker_for it uses. Applied with some comments left out, every statement as here.
--
-- 1. A request has a kind: a change to cover, a claim, or a certificate.
-- 2. The client and the staff who can already read a request can write to each
--    other on it (`request_messages`), and attach a file.
-- 3. The files live in a private bucket. Its first folder is the request's id, and
--    whoever can read the request can read them.
-- 4. Both tables are published for live updates, which apply the same policies.
--
-- Nobody is given a request they could not read before: every new policy asks
-- "can you see this request?" by reading `enhancement_requests` as the caller, so
-- its own policies answer.

-- ── 1. Kinds ────────────────────────────────────────────────────────────────
alter table public.enhancement_requests
  add column kind text not null default 'change' check (kind in ('change', 'claim', 'certificate'));
-- INSERT only. Nobody can change the kind of a request once it is sent.
grant insert (owner, subject, message, policy_id, asset_id, entity_id, context, kind)
  on public.enhancement_requests to authenticated;

-- A change to cover still needs the underwriter's approval. A claim or a
-- certificate has no underwriting decision, so the broker can finish it, also
-- while it is with the insurer ("underwriting").
alter policy "er_broker_update" on public.enhancement_requests
  using ((status in ('requested', 'broker_review') or (status = 'underwriting' and kind <> 'change'))
         and private.broker_for(owner))
  with check ((status in ('broker_review', 'underwriting', 'declined')
               or (status = 'approved' and kind <> 'change'))
              and private.broker_for(owner));

-- ── 2. Messages ─────────────────────────────────────────────────────────────
create table public.request_messages (
  id          uuid primary key default gen_random_uuid(),
  request_id  uuid not null references public.enhancement_requests(id) on delete cascade,
  author      uuid default auth.uid() references auth.users(id) on delete set null,
  author_role text not null check (author_role in ('client', 'broker', 'underwriter')),
  body        text not null default '' check (char_length(body) <= 4000),
  file_path   text,
  file_name   text check (char_length(file_name) between 1 and 200),
  created_at  timestamptz not null default now(),
  check (btrim(body) <> '' or file_path is not null),
  check ((file_path is null) = (file_name is null)),
  check (file_path is null or file_path like request_id::text || '/%')
);
create index request_messages_request_idx on public.request_messages (request_id, created_at);
alter table public.request_messages enable row level security;

revoke all on public.request_messages from anon, authenticated;
grant select on public.request_messages to authenticated;
-- The author, their role and the time are set by the database, never sent.
-- There is no UPDATE or DELETE: a message stays as it was sent.
grant insert (request_id, body, file_path, file_name) on public.request_messages to authenticated;

create function public.stamp_message_author() returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  new.author := auth.uid();
  new.author_role := (select p.role from public.profiles p where p.id = auth.uid());
  return new;
end $$;
revoke execute on function public.stamp_message_author() from public, anon, authenticated;
create trigger stamp_message_author before insert on public.request_messages
  for each row execute function public.stamp_message_author();

create policy "rm_select" on public.request_messages for select to authenticated
  using (exists (select 1 from public.enhancement_requests r where r.id = request_id));
create policy "rm_insert" on public.request_messages for insert to authenticated
  with check (author = auth.uid()
              and exists (select 1 from public.enhancement_requests r where r.id = request_id));

-- The email function reads a message to say who wrote it.
grant select on public.request_messages to service_role;

-- ── 3. Files ────────────────────────────────────────────────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('request-files', 'request-files', false, 10485760,
        array['application/pdf', 'image/jpeg', 'image/png', 'image/heic', 'image/webp']);
-- No UPDATE or DELETE policy: a file that was sent stays on the request.
create policy "request_files_select" on storage.objects for select to authenticated
  using (bucket_id = 'request-files' and exists (
    select 1 from public.enhancement_requests r where r.id::text = (storage.foldername(objects.name))[1]));
create policy "request_files_insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'request-files' and exists (
    select 1 from public.enhancement_requests r where r.id::text = (storage.foldername(objects.name))[1]));

-- ── 4. Live updates ─────────────────────────────────────────────────────────
alter publication supabase_realtime add table public.enhancement_requests, public.request_messages;

-- ── Checked ─────────────────────────────────────────────────────────────────
-- supabase/proposed/tests/request_conversations.sql passed on a local copy of the
-- schema before this was applied. On the live database, after: the grants, column
-- grants, policies, constraints, bucket and publication read back as written; the demo
-- client and broker read the one request, the underwriter does not, and a visitor
-- is refused (42501). Nothing was written live, so writing a message was checked
-- on the local copy only. The security advisors show nothing new.
--
-- ── Inverse ─────────────────────────────────────────────────────────────────
--   alter publication supabase_realtime drop table public.enhancement_requests, public.request_messages;
--   drop policy "request_files_select" on storage.objects; drop policy "request_files_insert" on storage.objects;
--   drop table public.request_messages; drop function public.stamp_message_author();
--   restore er_broker_update from 20261225184155_broker_desk_access.sql
--   alter table public.enhancement_requests drop column kind;
-- The bucket is removed in the dashboard once it is empty.
