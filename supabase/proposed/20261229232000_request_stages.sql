-- A broker records the underwriter's answer on a change to cover. WRITTEN, NOT APPLIED.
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

-- supabase/proposed/tests/request_stages.sql tries every move by every person.
--
-- ── Inverse ─────────────────────────────────────────────────────────────────
--   drop trigger keep_request_order on public.enhancement_requests;
--   drop function private.keep_request_order();
--   restore er_broker_update from 20261225184249_request_conversations.sql
