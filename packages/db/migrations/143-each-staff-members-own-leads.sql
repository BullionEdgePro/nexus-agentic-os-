-- ============================================================
-- 143 — Each staff member's own leads (26 Dec 2026)
-- ============================================================
--
-- The owner: "my staff they are not getting leads from their own account, they
-- are getting leads from other staff". Bayut's WhatsApp enquiries name their
-- listing only inside the message, so Nexus knew no agent and its "Bayut
-- enquiries" rule, made as a fair rotation, handed each one to a random member
-- of staff and made them the customer's owner.
--
-- 1. That rule waits for an admin ("By hand") for an enquiry nobody can be tied
--    to. An admin can still choose another way on the Leads page.
-- 2. The live Bayut leads the rotation gave out, and nobody has touched since,
--    are let go. The next Bayut read (within ten minutes) gives each to the
--    agent its message names (tieBayutLeads); one that names nobody waits for an
--    admin. Left as they are: a lead already contacted, tried or moved to a status,
--    marked hot, warm or cold or given an amount, one passed on or handed over by an admin, one tied to a listing or a Bayut
--    agent, and every past lead.
-- 3. The customers those leads brought in are let go with them, unless that
--    member of staff already has a chat with the customer.
--
-- Deletes nothing.

begin;
set local lock_timeout = '5s';

update lead_forms set mode = 'manual', updated_at = now() where code = 'bayut' and mode = 'rotation';

with wrong as (
  select l.id, l.organization_id, l.contact_id, l.assigned_employee_id as holder
    from captured_leads l join lead_forms f on f.id = l.form_id
   where f.code = 'bayut' and not l.from_history
     and l.assigned_employee_id is not null and l.contacted_at is null and l.status = 'uncontacted'
     and l.unit_id is null and l.bayut_agent_name is null and l.bayut_agent_email is null
     and cardinality(l.tried_employee_ids) <= 1
     -- tried and not answered, marked hot or given an amount: somebody is working on it
     and l.sub_status is null and l.temperature is null and not l.amount_set
), freed as (
  update contacts ct set owner_employee_id = null, updated_at = now()
    from wrong w
   where ct.id = w.contact_id and ct.owner_employee_id = w.holder
     -- brought in by one of these leads, not a customer they already had
     and exists (select 1 from captured_leads b join wrong w2 on w2.id = b.id where b.contact_id = ct.id and b.contact_is_new)
     and not exists (select 1 from conversations c where c.contact_id = ct.id and c.employee_id = w.holder)
  returning ct.id
)
update captured_leads l set assigned_employee_id = null, assigned_at = null, tried_employee_ids = '{}'
  from wrong w where l.id = w.id;

commit;
