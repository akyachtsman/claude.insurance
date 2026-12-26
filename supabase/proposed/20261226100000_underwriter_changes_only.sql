-- An underwriter decides changes to cover, and nothing else. NOT APPLIED: needs the
-- owner's approval.
--
-- A claim or a certificate has no underwriting decision: the broker finishes it, also
-- while it is with the insurer ("underwriting"). The desk offers an underwriter no
-- button there, but er_underwriter_update did not look at the kind, so an underwriter
-- of the same brokerage could still settle or close one through the API.
-- They can still read it, and write on it.

alter policy "er_underwriter_update" on public.enhancement_requests
  using (status = 'underwriting' and kind = 'change' and private.underwriter_for(owner))
  with check (status in ('approved', 'declined') and kind = 'change' and private.underwriter_for(owner));

-- Checks: tests/underwriter_changes_only.sql, on a local copy.
--
-- ── Inverse ─────────────────────────────────────────────────────────────────
--   restore er_underwriter_update from 20261225184155_broker_desk_access.sql
