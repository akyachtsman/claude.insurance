-- An email for the client at each step of a request. APPLIED 2026-12-27 (UTC) as version
-- 20261227003809, with the owner's approval. Read back afterwards: the function's text is
-- the same as this file's, its access list names postgres and service_role only, and no
-- row changed.
--
-- `claim_notification` stays the one gate before an email, and now knows more events:
--   a stage    `broker_review`, `underwriting`, `declined`, beside `requested` and
--              `approved`. It is claimed only while the request is at that stage, and
--              only once.
--   `message`  the newest message staff wrote on the request, stored as
--              `message:<its id>`. One email for each message at most. Two messages sent
--              together can share one email, which always goes out after both.
--
-- `requested` and `approved` are unchanged, so the Edge Function from before this
-- keeps working with it. EXECUTE stays with `service_role` only.

alter table public.enhancement_notifications drop constraint enhancement_notifications_event_check;
alter table public.enhancement_notifications add constraint enhancement_notifications_event_check
  check (event in ('requested', 'broker_review', 'underwriting', 'approved', 'declined')
         or event ~ '^message:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$');

-- One statement on purpose. `for update` waits for a stage change that has not finished,
-- then reads the stage again, so a request declined a moment ago is never announced as
-- approved.
create or replace function public.claim_notification(p_request uuid, p_event text)
returns timestamptz
language sql
security definer
set search_path = ''
as $$
  insert into public.enhancement_notifications (request_id, event)
  select r.id,
         case when p_event = 'message' then 'message:' || (
           select m.id from public.request_messages m
            where m.request_id = r.id and m.author_role in ('broker', 'underwriter')
            order by m.created_at desc, m.id desc limit 1)
         else p_event end
    from public.enhancement_requests r
   where r.id = p_request
     and (
       (p_event = 'requested'     and r.status = 'requested') or
       (p_event = 'broker_review' and r.status = 'broker_review') or
       (p_event = 'underwriting'  and r.status = 'underwriting') or
       (p_event = 'approved'      and r.status = 'approved') or
       (p_event = 'declined'      and r.status = 'declined') or
       (p_event = 'message' and exists (
         select 1 from public.request_messages m
          where m.request_id = r.id and m.author_role in ('broker', 'underwriter')))
     )
     for update of r
  on conflict (request_id, event) do nothing
  returning claimed_at;
$$;
revoke execute on function public.claim_notification(uuid, text) from public, anon, authenticated;
grant  execute on function public.claim_notification(uuid, text) to service_role;

comment on function public.claim_notification(uuid, text) is
  'Takes the claim for one email about a request: a stage, only while the request is at it, or the newest staff message. service_role only. Returns the claim time, or NULL when it is already taken or no longer true.';

-- ── POST-APPLY PROBE ─────────────────────────────────────────────────────────
-- As a real client session (`set local role authenticated` and their claims), inside
-- `begin; … rollback;`.
--
-- 1. The claim function is closed to a client. Expect 42501:
--      select public.claim_notification('00000000-0000-0000-0000-000000000000', 'message');
--
-- 2. And its access list names service_role and the owner only:
--      select proacl from pg_proc where proname = 'claim_notification';
--
-- Inverse: the function as in 20261014195128, and the check with its two events (after
-- removing the rows that hold the new ones).
