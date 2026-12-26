-- An underwriter decides changes to cover, and nothing else. APPLIED 2026-12-26 (UTC)
-- as version 20261226011739, with the owner's approval.
--
-- A claim or a certificate has no underwriting decision: the broker finishes it, also
-- while it is with the insurer ("underwriting"). The desk offers an underwriter no
-- button there, but er_underwriter_update did not look at the kind, so an underwriter
-- of the same brokerage could still settle or close one through the API.
-- They can still read it, and write on it.

alter policy "er_underwriter_update" on public.enhancement_requests
  using (status = 'underwriting' and kind = 'change' and private.underwriter_for(owner))
  with check (status in ('approved', 'declined') and kind = 'change' and private.underwriter_for(owner));

-- supabase/proposed/tests/underwriter_changes_only.sql passed on a local copy before this
-- was applied. On the live database, the policy reads back as written.
--
-- ── Inverse ─────────────────────────────────────────────────────────────────
--   restore er_underwriter_update from 20261225184155_broker_desk_access.sql
