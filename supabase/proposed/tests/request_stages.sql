-- Every move a person can try on a request: three kinds, five stages, five people. Run on a LOCAL copy of
-- the schema only: it writes rows. Every line of output must start with "ok".
-- `allowed` below is the whole rule; js/desk/logic/pipeline.test.mjs reads it, so no button offers a move
-- the database refuses.
insert into auth.users (id, email) select ('00000000-0000-0000-0000-00000000000' || w)::uuid, w || '@example.com' from unnest(array['a', 'c', 'd', 'e', 'f']) w;
insert into public.brokerages (id, name) values
  ('20000000-0000-0000-0000-000000000001', 'Ours'), ('20000000-0000-0000-0000-000000000002', 'Elsewhere');
insert into public.profiles (id, full_name, role, brokerage_id) values
  ('00000000-0000-0000-0000-00000000000a', 'A', 'client', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000c', 'C', 'broker', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000d', 'D', 'underwriter', '20000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000e', 'E', 'broker', '20000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-00000000000f', 'F', 'underwriter', '20000000-0000-0000-0000-000000000002');
insert into public.enhancement_requests (id, owner, subject, message, kind)
  select ('10000000-0000-0000-0000-00000000000' || n)::uuid, '00000000-0000-0000-0000-00000000000a', 's', 'm', k
  from (values (1, 'change'), (2, 'claim'), (3, 'certificate')) v(n, k);

create temp table allowed (who text, kind text, from_stage text, to_stages text[]);
insert into allowed values
  -- allowed: begin
  ('broker',      'change',      'requested',     '{broker_review,declined,underwriting}'),
  ('broker',      'change',      'broker_review', '{broker_review,declined,underwriting}'),
  ('broker',      'change',      'underwriting',  '{approved,declined}'),
  ('underwriter', 'change',      'underwriting',  '{approved,declined}'),
  ('broker',      'claim',       'requested',     '{approved,broker_review,declined,underwriting}'),
  ('broker',      'claim',       'broker_review', '{approved,broker_review,declined,underwriting}'),
  ('broker',      'claim',       'underwriting',  '{approved,broker_review,declined,underwriting}'),
  ('broker',      'certificate', 'requested',     '{approved,broker_review,declined,underwriting}'),
  ('broker',      'certificate', 'broker_review', '{approved,broker_review,declined,underwriting}'),
  ('broker',      'certificate', 'underwriting',  '{approved,broker_review,declined,underwriting}');
  -- allowed: end

-- The stages `who` can move this kind of request to from `from_stage`, by trying each.
create function pg_temp.reachable(who text, a_kind text, from_stage text) returns text[] language plpgsql as $$
declare t text; n int; got text[] := '{}';
begin
  foreach t in array array['approved', 'broker_review', 'declined', 'requested', 'underwriting'] loop
    update public.enhancement_requests set status = from_stage where kind = a_kind;
    perform set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000000' || who, 'aal', 'aal1')::text, true);
    set local role authenticated;
    begin
      update public.enhancement_requests set status = t where kind = a_kind; get diagnostics n = row_count;
    exception when insufficient_privilege then n := 0;
    end;
    reset role;
    if n = 1 then got := got || t; end if;
  end loop;
  return got;
end $$;

\t on
select case when got = coalesce(a.to_stages, '{}') then 'ok   ' else 'FAIL ' end || p.label || ', ' || k || ' at ' || s || ': ' || got::text
from (values ('a', 'client', 'the client'), ('c', 'broker', 'the broker'), ('d', 'underwriter', 'the underwriter'),
             ('e', 'nobody', 'another brokerage''s broker'), ('f', 'nobody', 'another brokerage''s underwriter')) p(id, who, label)
cross join unnest(array['change', 'claim', 'certificate']) k
cross join unnest(array['requested', 'broker_review', 'underwriting', 'approved', 'declined']) s
left join allowed a on a.who = p.who and a.kind = k and a.from_stage = s
cross join lateral pg_temp.reachable(p.id, k, s) got;
