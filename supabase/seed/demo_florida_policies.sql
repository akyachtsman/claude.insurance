-- Demo seed (NOT a migration): the sample client's policies follow Florida's rules.
-- Data only, demo rows only, each matched by id and policy number. Safe to run twice.
-- Applied to the live demo account on 2026-12-28 with the owner's approval.
-- KEEP IN SYNC with js/keep/fixtures/sample.mjs.
begin;

-- Invented insurer names only, checked against a web search.
update public.policies set carrier = 'Sandpiper Mutual'
 where id in ('a5de944b-7a06-4bc5-923b-7e8176229553', 'c28131ee-2f04-484b-8190-7eb543665096') and number in ('HO-4471892', 'SPP-3321');
update public.policies set carrier = 'Palmshore Wind'
 where id = 'eb991f09-7c05-45a6-8357-0a4d1b797dff' and number = 'WS-7781';

-- Home: wind is on its own policy, so this one leaves it out; Florida's usual amount for
-- rebuilding to code is 25%; the jewelry is on its own policy.
update public.policies set
  endorsements = '["Water backup $10K", "Ordinance/law 25%", "Windstorm or hail excluded"]'::jsonb,
  deductibles = '[["All-peril", "$5,000"], ["Flood", "Separate NFIP policy"]]'::jsonb,
  claims = '1 claim — burst pipe, Sep 2022, paid $8,400'
 where id = 'a5de944b-7a06-4bc5-923b-7e8176229553' and number = 'HO-4471892';

-- Car: PIP is required, and Florida policies say stacked or non-stacked.
update public.policies set coverages = '[
  {"tag": "—", "label": "Bodily injury liability", "limit": "$250K / $500K"},
  {"tag": "—", "label": "Property damage liability", "limit": "$100,000"},
  {"tag": "—", "label": "Personal injury protection (PIP)", "limit": "$10,000"},
  {"tag": "—", "label": "Collision", "limit": "ACV"},
  {"tag": "—", "label": "Comprehensive", "limit": "ACV"},
  {"tag": "—", "label": "Uninsured motorist (non-stacked)", "limit": "$250K / $500K"},
  {"tag": "—", "label": "Medical payments", "limit": "$5,000"}]'::jsonb
 where id = '9b3290b3-3f77-465b-b21c-0548029141a5' and number = 'AU-90233';

-- Van: PIP is required here too.
update public.policies set coverages = '[
  {"tag": "—", "label": "Liability (CSL)", "limit": "$1,000,000"},
  {"tag": "—", "label": "Personal injury protection (PIP)", "limit": "$10,000"},
  {"tag": "—", "label": "Collision", "limit": "ACV"},
  {"tag": "—", "label": "Comprehensive", "limit": "ACV"}]'::jsonb
 where id = '1814c623-92b7-424b-8fd0-48a61b4d9660' and number = 'CA-77410';

-- The car, the van and the cafe's space are in Naples with the home.
update public.assets set attrs = jsonb_set(coalesce(attrs, '{}'::jsonb), '{uw}', coalesce(attrs -> 'uw', '{}'::jsonb) || '{"state": "FL"}'::jsonb)
 where id in ('a2222222-2222-4222-8222-222222222222', 'a5555555-5555-4555-8555-555555555555', 'a6666666-6666-4666-8666-666666666666')
   and name in ('2023 Tesla Model Y', '312 Harbor Dr (leased)', 'Delivery van');

commit;
