-- Demo seed: earlier terms of the sample client's policies, and one renewal filed early.
-- Run after demo_florida_policies.sql and migrations/20261229055816_policy_history.sql,
-- once the app that reads `renews` is live. Everything here is made up. Only the sample
-- client's rows (user@example.com) are touched, and running it again changes nothing.
--
-- Each new row copies the policy on file and says only what was different in that term. The
-- existing rows keep every value; they gain only `renews`.

begin;

create temp table history on commit drop as
select (md5('history:' || p.id || ':' || h.n))::uuid as id, p.id as policy, h.n, h.said
from (values
  ('Homeowners (HO-3)', -1, '{"effective_date": "2025-07-04", "renewal_date": "2026-07-04", "premium_amount": 2980,
    "coverages": [{"tag": "A", "label": "Dwelling", "limit": "$880,000"}, {"tag": "B", "label": "Other structures", "limit": "$88,000"},
      {"tag": "C", "label": "Personal property", "limit": "$440,000"}, {"tag": "D", "label": "Loss of use", "limit": "$176,000"},
      {"tag": "E", "label": "Personal liability", "limit": "$300,000"}, {"tag": "F", "label": "Medical payments", "limit": "$5,000"}],
    "deductibles": [["All-peril", "$2,500"], ["Flood", "Separate NFIP policy"]],
    "endorsements": ["Water backup $10K", "Ordinance/law 25%", "Identity theft $15K", "Windstorm or hail excluded"]}'::jsonb),
  ('Homeowners (HO-3)', -2, '{"effective_date": "2024-07-04", "renewal_date": "2025-07-04", "premium_amount": 2640,
    "coverages": [{"tag": "A", "label": "Dwelling", "limit": "$850,000"}, {"tag": "B", "label": "Other structures", "limit": "$85,000"},
      {"tag": "C", "label": "Personal property", "limit": "$425,000"}, {"tag": "D", "label": "Loss of use", "limit": "$170,000"},
      {"tag": "E", "label": "Personal liability", "limit": "$300,000"}, {"tag": "F", "label": "Medical payments", "limit": "$5,000"}],
    "deductibles": [["All-peril", "$2,500"], ["Flood", "Separate NFIP policy"]],
    "endorsements": ["Water backup $10K", "Ordinance/law 25%", "Identity theft $15K", "Windstorm or hail excluded"]}'),
  ('Personal auto', -1, '{"effective_date": "2025-03-08", "renewal_date": "2026-03-08", "premium_amount": 1690,
    "coverages": [{"tag": "—", "label": "Bodily injury liability", "limit": "$250K / $500K"}, {"tag": "—", "label": "Property damage liability", "limit": "$50,000"},
      {"tag": "—", "label": "Personal injury protection (PIP)", "limit": "$10,000"}, {"tag": "—", "label": "Collision", "limit": "ACV"},
      {"tag": "—", "label": "Comprehensive", "limit": "ACV"}, {"tag": "—", "label": "Uninsured motorist (non-stacked)", "limit": "$250K / $500K"},
      {"tag": "—", "label": "Medical payments", "limit": "$5,000"}]}'),
  ('Scheduled personal property', -1, '{"effective_date": "2025-05-07", "renewal_date": "2026-05-07", "premium_amount": 395,
    "coverages": [{"tag": "—", "label": "Diamond ring", "limit": "$22,000"}, {"tag": "—", "label": "Watch", "limit": "$14,000"}, {"tag": "—", "label": "Necklace", "limit": "$11,000"}]}'),
  -- The van's renewal, filed early.
  ('Commercial auto', 1, '{"effective_date": "2027-02-11", "renewal_date": "2028-02-11", "premium_amount": 2460, "deductibles": [["Collision", "$1,000"], ["Comprehensive", "$1,000"]]}')
) h (line, n, said)
join public.policies p on p.line = h.line
join public.assets a on a.id = p.asset_id
join public.entities e on e.id = a.entity_id
join auth.users u on u.id = e.owner and u.email = 'user@example.com'
where p.renews is null and not exists (select 1 from public.policies n where n.renews = p.id);

insert into public.policies
select (jsonb_populate_record(p, h.said || jsonb_build_object('id', h.id, 'renews', null, 'terms', '{}'::jsonb, 'terms_checked_at', null, 'documents', '[]'::jsonb,
  'billing_status', null, 'created_at', p.created_at))).*
from history h join public.policies p on p.id = h.policy;

-- Each term follows the one before it: -2, -1, the policy on file, 1.
update public.policies p set renews = prev.id
from (select id, policy, n from history union all select distinct policy, policy, 0 from history) t
join (select id, policy, n from history union all select distinct policy, policy, 0 from history) prev on prev.policy = t.policy and prev.n = t.n - 1
where p.id = t.id;

commit;

-- Undo: delete the rows whose ids are (their links go with them, and no other row changes)
--   md5('history:' || <policy id> || ':' || <n>)::uuid for the four policies above.
