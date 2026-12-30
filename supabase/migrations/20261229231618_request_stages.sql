-- A broker records the underwriter's answer on a change to cover.
--
-- APPLIED 2026-12-29 with the owner's approval. Checks: supabase/proposed/tests/request_stages.sql on a local copy.
--
-- Until now only a person signed in as an underwriter could approve or decline a request at
-- "underwriting". A brokerage has no such login unless one is made for it, so there every request
-- sent to underwriters stayed there. The underwriter's own policy does not change.

alter policy "er_broker_update" on public.enhancement_requests
  using (status in ('requested', 'broker_review', 'underwriting') and private.broker_for(owner))
  with check (status in ('broker_review', 'underwriting', 'approved', 'declined') and private.broker_for(owner));

-- A policy sees the new stage and never the old one beside it, so the order is kept here: a change
-- is approved only from "underwriting", and leaves "underwriting" only with an answer.
create function private.keep_request_order() returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user = 'authenticated' and old.kind = 'change'
     and (case when old.status = 'underwriting' then new.status not in ('approved', 'declined')
              else new.status = 'approved' end) then
    raise exception 'not a step from here' using errcode = '42501';
  end if;
  return new;
end $$;
revoke all on function private.keep_request_order() from public, anon, authenticated;

create trigger keep_request_order before update on public.enhancement_requests for each row execute function private.keep_request_order();

-- ── Read back after applying ────────────────────────────────────────────────
--   A probe as signed-in brokers, rolled back: from underwriting, approved and declined change one row
--   and broker_review is refused; approved from broker_review is refused; another brokerage's broker
--   changes nothing.
--   get_advisors (security): nothing new.
--
-- ── Inverse ─────────────────────────────────────────────────────────────────
--   drop trigger keep_request_order on public.enhancement_requests;
--   drop function private.keep_request_order();
--   restore er_broker_update from 20261225184249_request_conversations.sql
