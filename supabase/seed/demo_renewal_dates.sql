-- Demo seed (NOT a migration): the sample client's flood policy, a year on.
-- Data only, one demo row, matched by id, policy number and old value. Safe to run twice.
-- Applied to the live demo account on 2026-12-29 with the owner's approval. Windstorm (WS-7781)
-- stays past its date on purpose, so the demo shows the lapsed-cover warning (owner, same day).
update public.policies set effective_date = '2026-10-26', renewal_date = '2027-10-26'
 where id = 'c9bb1a1a-45e9-4ffc-bbe4-60a5fbd96999' and number = 'FLD-22119' and renewal_date = '2026-10-26';

-- Undo: Flood back to 2025-10-26 and 2026-10-26.
