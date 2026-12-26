import { randomBytes } from "node:crypto";
import {
  bayutClues,
  LANES,
  LEADS_PER_HOUR,
  deskFamily,
  matchDeskService,
  nextAgent,
  platformFromSource,
  type BayutEnquiry,
  type LaneId,
  type LeadAdSource,
  type LeadPlatform,
  type CapturedLead,
  type LeadFormFields,
  type LeadFormView,
  type LeadInput,
  type LeadMode,
  type RotationSeat,
} from "@nexus/shared";
import { emptyLeadTotals, jsonForDb, leadStatus, statusesFor, type LeadOrigin, type LeadReport, type LeadStatusChange, type LeadStatusKey, type LeadTotal } from "@nexus/shared";
import { getPool, withAllTenants, withTenant } from "./client.js";
import { listServices, openFile } from "./client-desk.js";
import { contactServedBy } from "./contacts.js";
import type { Actor, Viewer } from "./workflow-board.js";

/**
 * Lead capture and routing (16 Dec 2026): lead forms (a private link, a QR
 * code, a webhook), the leads they bring, and who gets each one. A lead
 * becomes a customer (contacts) with the form's source; a customer who already
 * has an agent stays with them.
 * Spec: docs/superpowers/specs/2026-12-16-lead-routing-design.md
 */

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const iso = (v: Date | string | null) => (v ? new Date(v).toISOString() : null);
const actorIds = (actor: Actor): [string | null, string | null] =>
  "employeeId" in actor ? [actor.employeeId, null] : [null, actor.adminId];

type FormRow = {
  id: string;
  token: string;
  name: string;
  source: string;
  mode: LeadMode;
  agent_ids: string[];
  pass_after_minutes: number | null;
  active: boolean;
  code: string | null;
  created_at: Date;
  leads_this_week?: string;
};

const toForm = (r: FormRow): LeadFormView => ({
  id: String(r.id),
  token: r.token,
  name: r.name,
  source: r.source,
  mode: r.mode,
  agentIds: (r.agent_ids ?? []).map(String),
  passAfterMinutes: r.pass_after_minutes,
  active: r.active,
  createdAt: iso(r.created_at)!,
  leadsThisWeek: Number(r.leads_this_week ?? 0),
  builtIn: r.code !== null,
});

const FORM_SELECT = `
  select f.id, f.token, f.name, f.source, f.mode, f.agent_ids, f.pass_after_minutes, f.active, f.code, f.created_at,
         (select count(*) from captured_leads l where l.form_id = f.id and l.created_at > now() - interval '7 days')::text as leads_this_week
    from lead_forms f`;

export async function createLeadForm(organizationId: string, actor: Actor, fields: LeadFormFields): Promise<LeadFormView> {
  return withTenant(organizationId, async () => {
    const [employeeId, adminId] = actorIds(actor);
    const token = randomBytes(32).toString("base64url");
    const { rows } = await getPool().query<{ id: string }>(
      `insert into lead_forms (organization_id, token, name, source, mode, agent_ids, pass_after_minutes, active, created_by_employee_id, created_by_admin_id)
       values ($1, $2, $3, $4, $5, $6::uuid[], $7, $8, $9, $10) returning id`,
      [organizationId, token, fields.name, fields.source, fields.mode, fields.agentIds, fields.passAfterMinutes, fields.active, employeeId, adminId]
    );
    const { rows: made } = await getPool().query<FormRow>(`${FORM_SELECT} where f.organization_id = $1 and f.id = $2`, [organizationId, rows[0].id]);
    return toForm(made[0]);
  });
}

export async function updateLeadForm(organizationId: string, formId: string, fields: LeadFormFields): Promise<LeadFormView | null> {
  if (!UUID.test(formId)) return null;
  return withTenant(organizationId, async () => {
    const { rowCount } = await getPool().query(
      `update lead_forms set name = $3, source = $4, mode = $5, agent_ids = $6::uuid[], pass_after_minutes = $7, active = $8, updated_at = now()
        where organization_id = $1 and id = $2`,
      [organizationId, formId, fields.name, fields.source, fields.mode, fields.agentIds, fields.passAfterMinutes, fields.active]
    );
    if (!rowCount) return null;
    const { rows } = await getPool().query<FormRow>(`${FORM_SELECT} where f.organization_id = $1 and f.id = $2`, [organizationId, formId]);
    return toForm(rows[0]);
  });
}

export async function leadForms(organizationId: string): Promise<LeadFormView[]> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query<FormRow>(`${FORM_SELECT} where f.organization_id = $1 order by f.created_at desc`, [organizationId]);
    return rows.map(toForm);
  });
}

type PublicForm = { organizationId: string; formId: string; businessName: string; formName: string; slug: string };

/** A working form behind a token (no sign-in), or null for every reason it does not work. */
export async function leadFormPublic(token: string): Promise<PublicForm | null> {
  if (!TOKEN.test(token)) return null;
  return withAllTenants("lead form: the token names its business", async () => {
    const { rows } = await getPool().query<{ id: string; organization_id: string; name: string; business: string; slug: string }>(
      `select f.id, f.organization_id, f.name, o.name as business, o.slug
         from lead_forms f join organizations o on o.id = f.organization_id
        where f.token = $1 and f.active and f.code is null and o.is_active`,
      [token]
    );
    const r = rows[0];
    return r ? { organizationId: String(r.organization_id), formId: String(r.id), businessName: r.business, formName: r.name, slug: r.slug } : null;
  });
}

/** The JurisPrime family (22 Dec 2026): its forms ask for consent and a service, and open desk files. */
const isJurisPrime = (slug: string) => deskFamily(slug).includes("juris-prime-legal");

export type LeadFormPage =
  | { businessName: string; formName: string }
  | { businessName: string; formName: string; desk: true; services: { id: string; name: string; lane: LaneId }[] };

/**
 * What the hosted form page shows (22 Dec 2026): the business and form names;
 * for a JurisPrime business also its active desk services, for the service
 * list. Any other business's answer is exactly as before.
 */
export async function leadFormPage(token: string): Promise<LeadFormPage | null> {
  const form = await leadFormPublic(token);
  if (!form) return null;
  const page = { businessName: form.businessName, formName: form.formName };
  if (!isJurisPrime(form.slug)) return page;
  const services = await listServices(form.organizationId, { activeOnly: true });
  return { ...page, desk: true, services: services.map((s) => ({ id: s.id, name: s.name, lane: s.lane })) };
}

/** A JurisPrime lead without contact consent (PDPL; the blueprint's four fields). */
export const NEEDS_CONSENT = "Please tick that we may contact you.";

/** The pool for a form: its ticked agents still on the staff, or every active staff member; with their load. */
async function seats(organizationId: string, agentIds: string[]): Promise<RotationSeat[]> {
  const { rows } = await getPool().query<{ id: string; full_name: string; waiting: string; last_given: Date | null }>(
    `select e.id, e.full_name,
            (select count(*) from captured_leads l where l.assigned_employee_id = e.id and l.contacted_at is null)::text as waiting,
            (select max(l.assigned_at) from captured_leads l where l.assigned_employee_id = e.id) as last_given
       from employees e
      where e.organization_id = $1 and e.is_active and (cardinality($2::uuid[]) = 0 or e.id = any($2::uuid[]))`,
    [organizationId, agentIds]
  );
  return rows.map((r) => ({ id: String(r.id), name: r.full_name, waiting: Number(r.waiting), lastGivenAt: iso(r.last_given) }));
}

export async function employeeName(organizationId: string, employeeId: string): Promise<{ id: string; name: string; firstName: string } | null> {
  const { rows } = await getPool().query<{ full_name: string }>(
    `select full_name from employees where organization_id = $1 and id = $2 and is_active`,
    [organizationId, employeeId]
  );
  return rows[0] ? { id: employeeId, name: rows[0].full_name, firstName: rows[0].full_name.split(/\s+/)[0] } : null;
}

export type Captured = {
  leadId: string;
  organizationId: string;
  assignedTo: { id: string; name: string; firstName: string } | null;
  returningCustomer: boolean;
  formName: string;
  source: string;
  /** The JurisPrime desk file the lead opened or joined (23 Dec 2026), for the AI desk manager's run. */
  fileId?: string | null;
};

/**
 * A lead through a form's link. Null when the link does not work; `limited`
 * when the form has taken its hour's share. Juris growth (22 Dec 2026): `test`
 * for Google's test lead and `already` for a lead id kept before (both
 * answered, nothing kept); `refused` for a JurisPrime lead without contact
 * consent, refused before anything is written.
 */
export async function captureLead(
  token: string,
  input: LeadInput,
  /** The listing it is about, already checked to be this business's: its own agent gets the lead (26 Dec 2026). */
  about: { unitId?: string | null } = {}
): Promise<Captured | { limited: true } | { test: true } | { already: true } | { refused: string } | null> {
  const form = await leadFormPublic(token);
  if (!form) return null;
  if (input.isTest) return { test: true };
  const { organizationId } = form;
  const jurisPrime = isJurisPrime(form.slug);
  if (jurisPrime && !input.consentContact) return { refused: NEEDS_CONSENT };
  return withTenant(organizationId, async () => {
    const { rows: fr } = await getPool().query<FormRow>(`${FORM_SELECT} where f.organization_id = $1 and f.id = $2`, [organizationId, form.formId]);
    const f = toForm(fr[0]);
    const { rows: recent } = await getPool().query<{ n: string }>(
      `select count(*)::text as n from captured_leads where form_id = $1 and created_at > now() - interval '1 hour'`,
      [f.id]
    );
    if (Number(recent[0].n) >= LEADS_PER_HOUR) return { limited: true as const };

    const { rows: units } = about.unitId
      ? await getPool().query<{ id: string; agent: string | null }>(
          `select u.id, case when ag.is_active then u.agent_employee_id end as agent
             from property_units u left join employees ag on ag.id = u.agent_employee_id
            where u.organization_id = $1 and u.id = $2`,
          [organizationId, about.unitId]
        )
      : { rows: [] };
    const kept = await recordLead(organizationId, f, input, { ...NO_EXTRA, preferred: units[0]?.agent ?? null, unitId: units[0]?.id ?? null, externalId: input.externalId ?? null, viaForm: { jurisPrime } });
    return kept ?? { already: true as const };
  });
}

export type LeadExtra = {
  /** Whose lead it is, when the lead itself says so: the listing's agent, or the agent it was sent to on Bayut. */
  preferred: string | null;
  externalId: string | null;
  unitId: string | null;
  channel: BayutEnquiry["channel"] | null;
  /** When it really came in (a Bayut enquiry's own time); null: now. */
  createdAt?: string | null;
  /** A past Bayut lead (17 Dec 2026): never rotated to someone, never passed on, never followed up. */
  fromHistory?: boolean;
  /** Who got it on Bayut, kept so they can collect it when they connect their Bayut later. */
  bayutAgentName?: string | null;
  bayutAgentEmail?: string | null;
  /**
   * A lead through a form's link (22 Dec 2026): it gets a platform (the form's
   * source when it carried none) and sets the customer's first touch; a
   * JurisPrime one may open a desk file.
   */
  viaForm?: { jurisPrime: boolean };
};
export const NO_EXTRA: LeadExtra = { preferred: null, externalId: null, unitId: null, channel: null };

/**
 * One lead into a rule (form): the customer found or made, the agent chosen —
 * `preferred` (the listing's agent) first, since a lead belongs to the one it
 * was sent to (26 Dec 2026), else a returning customer's own agent, else the
 * rule — and the lead kept. Null when `externalId` was kept already.
 * The caller runs it inside withTenant.
 */
export async function recordLead(organizationId: string, f: LeadFormView, input: LeadInput, extra: LeadExtra): Promise<Captured | null> {
    // One customer at a time (QA 16 Dec): two posts of the same lead at once found no customer and both made one.
    await getPool().query(`select pg_advisory_xact_lock(hashtext($1))`, [`lead:${organizationId}:${input.phone ?? input.email}`]);
    if (extra.externalId) {
      const { rowCount } = await getPool().query(`select 1 from captured_leads where organization_id = $1 and external_id = $2`, [organizationId, extra.externalId]);
      if (rowCount) return null;
    }
    // The customer: same phone (or, with no phone, same email) is the same person — on this business's number or one it serves.
    const { rows: found } = input.phone
      ? await getPool().query<{ id: string; owner_employee_id: string | null; owner_active: boolean | null }>(
          `select ct.id, ct.owner_employee_id, e.is_active as owner_active
             from contacts ct left join employees e on e.id = ct.owner_employee_id
            where ${contactServedBy("$1")} and ct.wa_id = $2
            order by (ct.organization_id = $1) desc, ct.created_at
            limit 1`,
          [organizationId, input.phone]
        )
      : await getPool().query<{ id: string; owner_employee_id: string | null; owner_active: boolean | null }>(
          `select ct.id, ct.owner_employee_id, e.is_active as owner_active
             from contacts ct left join employees e on e.id = ct.owner_employee_id
            where ${contactServedBy("$1")} and ct.channel = 'email' and lower(ct.external_id) = $2
            order by (ct.organization_id = $1) desc, ct.created_at
            limit 1`,
          [organizationId, input.email]
        );
    const existing = found[0] ?? null;
    const keptOwner = existing?.owner_employee_id && existing.owner_active ? String(existing.owner_employee_id) : null;
    const ownerLeft = Boolean(existing?.owner_employee_id) && !existing?.owner_active;

    let assigned: string | null = extra.preferred ?? keptOwner;
    if (!assigned && !extra.fromHistory) {
      if (f.mode === "one") assigned = (await seats(organizationId, f.agentIds))[0]?.id ?? null;
      else if (f.mode === "rotation") assigned = nextAgent(await seats(organizationId, f.agentIds), []);
    }

    let contactId: string;
    let contactIsNew = false;
    if (existing) {
      contactId = String(existing.id);
      await getPool().query(
        `update contacts ct set display_name = coalesce(display_name, $3), lead_source = coalesce(nullif(trim(lead_source), ''), $4),
                owner_employee_id = case when $6::boolean then coalesce($5, owner_employee_id) else coalesce(owner_employee_id, $5) end,
                updated_at = now()
          where ct.id = $2 and ${contactServedBy("$1")}`,
        [organizationId, contactId, input.name, f.source, assigned, ownerLeft]
      );
    } else {
      const { rows: made } = await getPool().query<{ id: string }>(
        `insert into contacts (organization_id, wa_id, channel, external_id, display_name, lead_source, owner_employee_id, notes)
         values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
        [
          organizationId,
          input.phone,
          input.phone ? "whatsapp" : "email",
          input.phone ? null : input.email,
          input.name,
          f.source,
          assigned,
          input.message ? `From ${f.name}: ${input.message}` : null,
        ]
      );
      contactId = String(made[0].id);
      contactIsNew = true;
    }

    // The ad it came from and the consent it carried (22 Dec 2026). A form lead
    // with no ad words takes its platform from the form's own source.
    const platform: LeadPlatform | null = input.platform ?? (extra.viaForm ? platformFromSource(f.source) : null);
    const jurisPrime = extra.viaForm?.jurisPrime === true;
    const consentContact = input.consentContact === true;
    const consentMarketing = input.consentMarketing === true;
    const { rows: ins } = await getPool().query<{ id: string }>(
      `insert into captured_leads (organization_id, form_id, contact_id, name, phone, email, message, source, returning_customer, contact_is_new,
                                   assigned_employee_id, assigned_at, tried_employee_ids, external_id, unit_id, channel, created_at, status_changed_at, from_history,
                                   bayut_agent_name, bayut_agent_email,
                                   platform, utm_source, utm_medium, utm_campaign, utm_content, utm_term, click_id, click_id_kind,
                                   ad_campaign_id, ad_group_id, ad_id, consent_contact_at, consent_marketing_at, is_b2b)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, case when $11::uuid is null then null else now() end,
               case when $11::uuid is null then '{}'::uuid[] else array[$11::uuid] end, $12, $13, $14,
               least(coalesce($15::timestamptz, now()), now()), least(coalesce($15::timestamptz, now()), now()), $16, $17, $18,
               $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29,
               case when $30::boolean then now() end, case when $31::boolean then now() end, $32)
       returning id`,
      [organizationId, f.id, contactId, input.name, input.phone, input.email, input.message, f.source, keptOwner !== null, contactIsNew, assigned,
       extra.externalId, extra.unitId, extra.channel, extra.createdAt ?? null, extra.fromHistory === true,
       extra.bayutAgentName ?? null, extra.bayutAgentEmail ?? null,
       platform, input.utmSource ?? null, input.utmMedium ?? null, input.utmCampaign ?? null, input.utmContent ?? null, input.utmTerm ?? null,
       input.clickId ?? null, input.clickId ? (input.clickIdKind ?? null) : null,
       input.adCampaignId ?? null, input.adGroupId ?? null, input.adId ?? null, consentContact, consentMarketing,
       jurisPrime && platform === "linkedin"]
    );
    const leadId = String(ins[0].id);

    // The customer's first touch is kept once, never overwritten; each consent keeps its earliest time.
    const firstTouch = extra.viaForm
      ? {
          platform,
          source: f.source,
          form: f.name,
          utmSource: input.utmSource ?? null,
          utmMedium: input.utmMedium ?? null,
          utmCampaign: input.utmCampaign ?? null,
          clickIdKind: input.clickId ? (input.clickIdKind ?? null) : null,
          adCampaignId: input.adCampaignId ?? null,
          adId: input.adId ?? null,
          leadId,
          at: new Date().toISOString(),
        }
      : null;
    if (firstTouch || consentContact || consentMarketing) {
      await getPool().query(
        `update contacts ct
            set first_touch = coalesce(ct.first_touch, $3::jsonb),
                consent_contact_at = case when $4::boolean then coalesce(ct.consent_contact_at, now()) else ct.consent_contact_at end,
                consent_marketing_at = case when $5::boolean then coalesce(ct.consent_marketing_at, now()) else ct.consent_marketing_at end
          where ct.id = $2 and ${contactServedBy("$1")}`,
        [organizationId, contactId, firstTouch ? jsonForDb(firstTouch) : null, consentContact, consentMarketing]
      );
    }

    // JurisPrime: a lead naming one of the desk's services opens a file at the
    // lane's first step, or links the client's file already open on that lane.
    let fileId: string | null = null;
    if (jurisPrime && input.service) {
      const services = await listServices(organizationId, { activeOnly: true });
      const serviceId = matchDeskService(services, input.service);
      const service = services.find((s) => s.id === serviceId);
      if (service) {
        const opened = await openFile(organizationId, { ai: true }, {
          contactId,
          lane: service.lane,
          serviceId: service.id,
          summary: input.message ? `From ${f.name}: ${input.message}` : `From ${f.name}`,
        });
        fileId = "file" in opened ? opened.file.id : null;
        await getPool().query(`update captured_leads set service_id = $3, file_id = $4 where organization_id = $1 and id = $2`, [
          organizationId,
          leadId,
          service.id,
          fileId,
        ]);
      }
    }

    return {
      leadId,
      organizationId,
      assignedTo: assigned ? await employeeName(organizationId, assigned) : null,
      returningCustomer: keptOwner !== null,
      formName: f.name,
      source: f.source,
      fileId,
    };
}

export type CapturedEnquiry = Captured & { name: string; unitTitle: string | null; channel: BayutEnquiry["channel"] };

/**
 * Bayut enquiries into leads (16 Dec 2026), under the business's own rule
 * "Bayut enquiries" (made on first use; no public link). An enquiry about a
 * listing goes to that listing's agent, one sent from an agent's Bayut page to
 * that agent. One Nexus can tie to nobody follows the rule, which starts as "By
 * hand": it waits for an admin. It used to start as a rotation, so every
 * enquiry went to a random member of staff (26 Dec 2026). Each enquiry once:
 * the ones kept already come back as nothing.
 */
/**
 * The member of staff a Bayut enquiry went to (17 Dec 2026): their email, then
 * the Bayut name an admin linked them by, then their own name. Active only.
 */
async function staffForBayutAgent(organizationId: string, e: Pick<BayutEnquiry, "agentName" | "agentEmail" | "agentUserId">): Promise<string | null> {
  if (!e.agentEmail && !e.agentName && !e.agentUserId) return null;
  const { rows } = await getPool().query<{ id: string }>(
    `select e.id
       from employees e left join bayut_agents ba on ba.organization_id = e.organization_id and ba.employee_id = e.id
      where e.organization_id = $1 and e.is_active
        and (($4::text is not null and ba.bayut_user_id::text = $4)
             or ($2::text is not null and lower(trim(e.email)) = $2)
             or ($3::text is not null and (lower(trim(ba.bayut_user_name)) = lower($3) or lower(trim(e.full_name)) = lower($3))))
      order by ($4::text is not null and coalesce(ba.bayut_user_id::text = $4, false)) desc,
               ($2::text is not null and coalesce(lower(trim(e.email)) = $2, false)) desc,
               ($3::text is not null and lower(trim(ba.bayut_user_name)) = lower($3)) desc
      limit 1`,
    [organizationId, e.agentEmail, e.agentName, e.agentUserId ?? null]
  );
  return rows[0] ? String(rows[0].id) : null;
}

/** The listing with this Bayut number, else this reference (its own, or the one Bayut gave it), and its agent if they still work here. */
async function unitForBayut(organizationId: string, bayutId: string | null, reference: string | null) {
  if (!bayutId && !reference) return null;
  const { rows } = await getPool().query<{ id: string; title: string | null; reference: string | null; agent: string | null }>(
    `select u.id, u.title, u.reference, case when ag.is_active then u.agent_employee_id end as agent
       from property_units u left join employees ag on ag.id = u.agent_employee_id
       cross join lateral (select ($2::text is not null and (coalesce(u.bayut_import_id = $2, false)
              or exists (select 1 from unit_portals p where p.unit_id = u.id and p.portal in ('bayut', 'dubizzle') and p.remote_ref = $2))) as by_number) m
      where u.organization_id = $1
        and (m.by_number or ($3::text is not null and (lower(u.reference) = lower($3) or lower(u.bayut_import->>'bayutReference') = lower($3))))
      order by m.by_number desc, u.closed_at is null desc, u.created_at desc
      limit 1`,
    [organizationId, bayutId, reference]
  );
  const u = rows[0];
  return u ? { id: String(u.id), title: u.title ?? u.reference, agent: u.agent ? String(u.agent) : null } : null;
}

/**
 * Bayut leads nobody has yet, tied to their agent once Nexus can tell (26 Dec
 * 2026): the listing was brought in later, or the agent linked their Bayut.
 * Never one somebody holds. How many were tied. Run after each Bayut read.
 */
export async function tieBayutLeads(organizationId: string): Promise<number> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query<{ id: string; message: string | null; unit_id: string | null; from_history: boolean; name: string | null; email: string | null }>(
      `select l.id, l.message, l.unit_id, l.from_history, l.bayut_agent_name as name, l.bayut_agent_email as email
         from captured_leads l join lead_forms f on f.id = l.form_id
        where l.organization_id = $1 and f.code = 'bayut' and l.assigned_employee_id is null and l.message is not null
        order by l.created_at desc`,
      [organizationId]
    );
    // Most name a listing long gone: only those naming one Nexus has now are looked up.
    const { rows: have } = await getPool().query<{ v: string }>(
      `select bayut_import_id as v from property_units where organization_id = $1 and bayut_import_id is not null
       union select lower(reference) from property_units where organization_id = $1
       union select lower(bayut_import->>'bayutReference') from property_units where organization_id = $1 and bayut_import->>'bayutReference' is not null
       union select remote_ref from unit_portals where organization_id = $1 and remote_ref is not null
       union select bayut_user_id::text from bayut_agents where organization_id = $1`,
      [organizationId]
    );
    const known = new Set(have.map((h) => h.v));
    // Many leads name the same listing: ask once for each.
    const seen = new Map<string, Promise<{ unit: Awaited<ReturnType<typeof unitForBayut>>; agent: string | null }>>();
    let tied = 0;
    for (const l of rows) {
      const c = bayutClues(l.message);
      if (![c.bayutId, c.reference?.toLowerCase(), c.agentUserId].some((v) => v && known.has(v))) continue;
      const key = JSON.stringify([c, l.name, l.email]);
      if (!seen.has(key)) {
        seen.set(
          key,
          (async () => ({
            unit: await unitForBayut(organizationId, c.bayutId, c.reference),
            agent: await staffForBayutAgent(organizationId, { agentName: l.name, agentEmail: l.email, agentUserId: c.agentUserId }),
          }))()
        );
      }
      const { unit, agent } = await seen.get(key)!;
      const to = l.from_history ? (agent ?? unit?.agent ?? null) : (unit?.agent ?? agent);
      if (unit && !l.unit_id) await getPool().query(`update captured_leads set unit_id = $3 where organization_id = $1 and id = $2 and unit_id is null`, [organizationId, l.id, unit.id]);
      if (!to) continue;
      const { rows: given } = await getPool().query<{ contact_id: string | null }>(
        `update captured_leads set assigned_employee_id = $3, assigned_at = now(), tried_employee_ids = array[$3::uuid]
          where organization_id = $1 and id = $2 and assigned_employee_id is null returning contact_id`,
        [organizationId, l.id, to]
      );
      if (!given[0]) continue;
      tied += 1;
      if (given[0].contact_id) {
        await getPool().query(`update contacts ct set owner_employee_id = $3, updated_at = now() where ct.id = $2 and ${contactServedBy("$1")} and ct.owner_employee_id is null`, [
          organizationId,
          given[0].contact_id,
          to,
        ]);
      }
    }
    return tied;
  });
}

export async function captureBayutEnquiries(organizationId: string, enquiries: BayutEnquiry[], opts: { history?: boolean } = {}): Promise<CapturedEnquiry[]> {
  if (enquiries.length === 0) return [];
  return withTenant(organizationId, async () => {
    await getPool().query(
      `insert into lead_forms (organization_id, token, name, source, mode, code)
       values ($1, $2, 'Bayut enquiries', 'Bayut', 'manual', 'bayut')
       on conflict (organization_id, code) where code is not null do nothing`,
      [organizationId, randomBytes(32).toString("base64url")]
    );
    const { rows: fr } = await getPool().query<FormRow>(`${FORM_SELECT} where f.organization_id = $1 and f.code = 'bayut'`, [organizationId]);
    const f = toForm(fr[0]);
    const out: CapturedEnquiry[] = [];
    for (const e of enquiries) {
      const unit = await unitForBayut(organizationId, e.bayutId, e.reference);
      const listingAgent = unit?.agent ?? null;
      // Live: the listing's agent first, as before. Past: whoever got it on Bayut first.
      const bayutAgent = opts.history || !listingAgent ? await staffForBayutAgent(organizationId, e) : null;
      const kept = await recordLead(organizationId, f, { name: e.name, phone: e.phone, email: e.email, message: e.message }, {
        preferred: opts.history ? (bayutAgent ?? listingAgent) : (listingAgent ?? bayutAgent),
        externalId: e.externalId,
        unitId: unit?.id ?? null,
        channel: e.channel,
        createdAt: e.at,
        fromHistory: opts.history === true,
        bayutAgentName: e.agentName ?? null,
        bayutAgentEmail: e.agentEmail ?? null,
      });
      if (kept) out.push({ ...kept, name: e.name, unitTitle: unit?.title ?? null, channel: e.channel });
    }
    return out;
  });
}

/** Who did it, by name, for a lead's history: the staff member, else the admin (26 Dec 2026). */
export async function actorName(organizationId: string, by: Actor): Promise<string> {
  const [employeeId, adminId] = actorIds(by);
  const { rows } = await getPool().query<{ name: string | null }>(
    `select coalesce((select full_name from employees where organization_id = $1 and id = $2::uuid),
                     (select coalesce(nullif(trim(full_name), ''), 'Admin') from admins where id = $3::uuid)) as name`,
    [organizationId, employeeId, adminId]
  );
  return rows[0]?.name ?? "Admin";
}

export type LeadNoteFields = { kind: "comment" | "status" | "given" | "added"; body?: string | null; from?: string | null; to?: string | null; sub?: string | null };

/** One line in a lead's history. The caller runs it inside withTenant, after checking the lead is theirs to change. */
export async function noteLead(organizationId: string, leadId: string, by: Actor, n: LeadNoteFields): Promise<void> {
  const [employeeId, adminId] = actorIds(by);
  await getPool().query(
    `insert into lead_notes (organization_id, lead_id, employee_id, admin_id, author, kind, body, from_status, to_status, sub_status)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [organizationId, leadId, employeeId, adminId, await actorName(organizationId, by), n.kind, n.body ?? null, n.from ?? null, n.to ?? null, n.sub ?? null]
  );
}

/** A lead's AED: what someone typed (or cleared), else its listing's price (REM polish, 17 Dec 2026). */
export const LEAD_AMOUNT = `case when l.amount_set then l.amount_aed else coalesce(l.amount_aed, u.price_aed) end`;

/** What brought a lead (26 Dec 2026): a chat or an enquiry from a portal counts as that portal. */
export const LEAD_ORIGIN = `case
    when l.source ilike 'dubizzle%' then 'dubizzle'
    when f.code = 'bayut' or l.source ilike 'bayut%' then 'bayut'
    when f.code = 'chats' then 'chat'
    when f.code = 'hand' then 'hand'
    else 'form' end`;

export const LEAD_SELECT = `
  select l.id, ${LEAD_ORIGIN} as origin, l.from_history, l.follow_up_at, ln.author as note_author, ln.body as note_body, ln.created_at as note_at,
         f.name as form_name, l.source, l.name, l.phone, l.email, l.message, l.contact_id, l.returning_customer, f.mode, f.agent_ids,
         l.channel, l.unit_id, coalesce(u.title, u.reference) as unit_title,
         l.assigned_employee_id, e.full_name as assigned_name, l.assigned_at, l.contacted_at, l.created_at,
         l.status, l.sub_status, l.temperature, ${LEAD_AMOUNT} as amount_aed, l.status_changed_at,
         l.platform, coalesce(l.utm_campaign, l.ad_campaign_id) as ad_campaign, coalesce(l.ad_id, l.utm_content) as ad_ref,
         l.consent_contact_at, l.consent_marketing_at, l.is_b2b, ds.name as service_name,
         l.file_id, cf.lane as file_lane, cf.step as file_step, cf.closed_at as file_closed_at
    from captured_leads l
    join lead_forms f on f.id = l.form_id
    left join employees e on e.id = l.assigned_employee_id
    left join property_units u on u.id = l.unit_id and u.organization_id = l.organization_id
    left join desk_services ds on ds.id = l.service_id and ds.organization_id = l.organization_id
    left join client_files cf on cf.id = l.file_id and cf.organization_id = l.organization_id
    left join lateral (select n.author, n.body, n.created_at from lead_notes n
                        where n.lead_id = l.id and n.body is not null and n.kind in ('comment', 'status') and (n.employee_id is not null or n.admin_id is not null)
                        order by n.created_at desc limit 1) ln on true`;

/** A JurisPrime lead's ad, consent and file, from a LEAD_SELECT row (22 Dec 2026). */
function adSource(r: Record<string, any>): LeadAdSource {
  const lane = r.file_lane ? LANES[r.file_lane as LaneId] : null;
  return {
    platform: r.platform ?? null,
    campaign: r.ad_campaign ?? null,
    adId: r.ad_ref ?? null,
    consentContact: r.consent_contact_at !== null,
    consentMarketing: r.consent_marketing_at !== null,
    b2b: r.is_b2b === true,
    service: r.service_name ?? null,
    file:
      r.file_id && lane
        ? { id: String(r.file_id), lane: lane.name, step: lane.steps.find((s) => s.id === r.file_step)?.name ?? String(r.file_step), closed: r.file_closed_at !== null }
        : null,
  };
}

/**
 * Which leads a viewer sees, given the parameters for sees-all, employee and
 * team: the list and the tiles agree. A staff member sees their own (and their
 * team's), and an unheld one only where the admin chose "Everyone can take it".
 * Any other lead nobody holds is the admin's to give out, as an unassigned chat
 * is: showing them all to everyone put colleagues' Bayut leads on every staff
 * account (the owner, 26 Dec 2026).
 */
export const seesLead = (all: string, emp: string, team: string) => `(${all}::boolean
               or l.assigned_employee_id = ${emp}::uuid
               or l.assigned_employee_id = any(${team}::uuid[])
               or (l.assigned_employee_id is null and f.mode = 'open' and (cardinality(f.agent_ids) = 0 or ${emp}::uuid = any(f.agent_ids))))`;

/**
 * Which leads a list shows (REM's side menu, 17 Dec 2026): Leads are the live
 * ones, Pool Leads the live ones nobody has yet, and Data Leads the past
 * enquiries brought in from each agent's Bayut history.
 */
export type LeadView = "live" | "pool" | "data";
const viewOf = (view: LeadView | undefined) =>
  view === "data" ? "l.from_history" : view === "pool" ? "not l.from_history and l.assigned_employee_id is null" : "not l.from_history";

/**
 * REM's tiles (REM polish, 17 Dec 2026): a count and an AED total per status
 * over EVERY lead the viewer sees, not only the newest 200 the list loads.
 */
export async function capturedLeadTotals(organizationId: string, viewer: Viewer, opts: { view?: LeadView } = {}): Promise<{ all: LeadTotal; byStatus: Record<LeadStatusKey, LeadTotal> }> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query(
      `select l.status, count(*)::int as n, coalesce(sum(${LEAD_AMOUNT}), 0) as amount
         from captured_leads l
         join lead_forms f on f.id = l.form_id
         left join property_units u on u.id = l.unit_id and u.organization_id = l.organization_id
        where l.organization_id = $1 and ${seesLead("$2", "$3", "$4")} and ${viewOf(opts.view)}
        group by l.status`,
      [organizationId, viewer.seesAll, viewer.employeeId, viewer.team ?? []]
    );
    const byStatus = emptyLeadTotals();
    const all = { count: 0, amountAed: 0 };
    for (const r of rows) {
      const t = byStatus[leadStatus(r.status).key];
      t.count += r.n;
      t.amountAed += Number(r.amount);
      all.count += r.n;
      all.amountAed += Number(r.amount);
    }
    return { all, byStatus };
  });
}

/** Newest first. Staff see their own leads and the open ones they may take; an admin sees all. */
export async function capturedLeads(organizationId: string, viewer: Viewer, opts: { view?: LeadView } = {}): Promise<CapturedLead[]> {
  const limit = 200;
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query(
      `${LEAD_SELECT}
        where l.organization_id = $1 and ${seesLead("$2", "$3", "$5")} and ${viewOf(opts.view)}
        order by (l.contacted_at is null) desc, l.created_at desc
        limit $4`,
      [organizationId, viewer.seesAll, viewer.employeeId, limit, viewer.team ?? []]
    );
    // Only a JurisPrime business's leads say where they came from; every other business's list is as before.
    const { rows: org } = await getPool().query<{ slug: string }>(`select slug from organizations where id = $1`, [organizationId]);
    const withAd = org[0] ? isJurisPrime(org[0].slug) : false;
    return rows.map((r) => ({ ...(withAd ? { ad: adSource(r) } : {}), ...toLead(r, viewer) }));
  });
}

/** A LEAD_SELECT row as every screen gets it. */
export function toLead(r: Record<string, any>, viewer: Viewer): CapturedLead {
  return {
    id: String(r.id),
    formName: r.form_name,
    source: r.source,
    name: r.name,
    phone: r.phone,
    email: r.email,
    message: r.message,
    contactId: r.contact_id ? String(r.contact_id) : null,
    returningCustomer: r.returning_customer,
    mode: r.mode,
    assignedTo: r.assigned_employee_id ? { id: String(r.assigned_employee_id), name: r.assigned_name } : null,
    assignedAt: iso(r.assigned_at),
    contactedAt: iso(r.contacted_at),
    createdAt: iso(r.created_at)!,
    canTake:
      r.assigned_employee_id === null &&
      viewer.employeeId !== null &&
      r.mode === "open" &&
      ((r.agent_ids ?? []).length === 0 || (r.agent_ids as string[]).map(String).includes(viewer.employeeId)),
    unit: r.unit_id ? { id: String(r.unit_id), title: r.unit_title ?? "" } : null,
    channel: r.channel ?? null,
    status: r.status,
    subStatus: r.sub_status ?? null,
    temperature: r.temperature ?? null,
    amountAed: r.amount_aed == null ? null : Number(r.amount_aed),
    statusChangedAt: iso(r.status_changed_at)!,
    origin: r.origin as LeadOrigin,
    past: r.from_history === true,
    followUpAt: iso(r.follow_up_at),
    note: r.note_body ? { author: r.note_author, body: r.note_body, at: iso(r.note_at)! } : null,
  };
}

/** Gives the lead (and a customer it brought in) to an agent. The caller runs it inside withTenant. */
async function give(organizationId: string, leadId: string, employeeId: string, onlyIfFree: boolean, fromHolder: string | null = null): Promise<boolean> {
  const { rows } = await getPool().query<{ contact_id: string | null; contact_is_new: boolean }>(
    `update captured_leads
        set assigned_employee_id = $3, assigned_at = now(),
            tried_employee_ids = case when $3::uuid = any(tried_employee_ids) then tried_employee_ids else array_append(tried_employee_ids, $3::uuid) end
      where organization_id = $1 and id = $2 and ($4::boolean = false or assigned_employee_id is null)
        and ($5::uuid is null or (assigned_employee_id = $5 and contacted_at is null))
        and exists (select 1 from employees e where e.organization_id = $1 and e.id = $3 and e.is_active)
      returning contact_id, contact_is_new`,
    [organizationId, leadId, employeeId, onlyIfFree, fromHolder]
  );
  const r = rows[0];
  if (!r) return false;
  if (r.contact_id) {
    // A customer this lead brought in follows the lead; one who was already someone's stays theirs.
    await getPool().query(
      `update contacts ct set owner_employee_id = $3, updated_at = now()
        where ct.id = $2 and ${contactServedBy("$1")} and ($4::boolean or ct.owner_employee_id is null)`,
      [organizationId, r.contact_id, employeeId, r.contact_is_new]
    );
  }
  return true;
}

/** Everyone can take it: the first in the form's pool to press wins. */
export async function takeLead(organizationId: string, viewer: Viewer, leadId: string, by?: Actor): Promise<boolean> {
  if (!viewer.employeeId || !UUID.test(leadId)) return false;
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query(
      `select 1 from captured_leads l join lead_forms f on f.id = l.form_id
        where l.organization_id = $1 and l.id = $2 and l.assigned_employee_id is null
          and f.mode = 'open' and (cardinality(f.agent_ids) = 0 or $3::uuid = any(f.agent_ids))`,
      [organizationId, leadId, viewer.employeeId]
    );
    if (!rows.length || !(await give(organizationId, leadId, viewer.employeeId!, true))) return false;
    if (by) await noteLead(organizationId, leadId, by, { kind: "given", body: "Took this lead" });
    return true;
  });
}

/** An admin gives a lead to someone on the staff. */
export async function assignLead(organizationId: string, leadId: string, employeeId: string, by?: Actor): Promise<boolean> {
  if (!UUID.test(leadId) || !UUID.test(employeeId)) return false;
  return withTenant(organizationId, async () => {
    if (!(await give(organizationId, leadId, employeeId, false))) return false;
    if (by) await noteLead(organizationId, leadId, by, { kind: "given", body: `Given to ${(await employeeName(organizationId, employeeId))?.name ?? "someone"}` });
    return true;
  });
}

/** Whether a lead is one this viewer can see as held (theirs, their team's, or any for an admin). REM rights, 16 Dec 2026. */
export async function leadVisible(organizationId: string, viewer: Viewer, leadId: string): Promise<boolean> {
  if (!UUID.test(leadId)) return false;
  return withTenant(organizationId, async () => {
    const { rowCount } = await getPool().query(
      `select 1 from captured_leads
        where organization_id = $1 and id = $2 and ($3::boolean or assigned_employee_id = $4::uuid or assigned_employee_id = any($5::uuid[]))`,
      [organizationId, leadId, viewer.seesAll, viewer.employeeId, viewer.team ?? []]
    );
    return (rowCount ?? 0) > 0;
  });
}

/** "Contacted": the one holding the lead, or an admin. */
export async function markLeadContacted(organizationId: string, viewer: Viewer, leadId: string): Promise<boolean> {
  if (!UUID.test(leadId)) return false;
  return withTenant(organizationId, async () => {
    const { rowCount } = await getPool().query(
      // REM statuses (16 Dec 2026): an un-contacted lead becomes Contacted; a
      // lead already further along keeps its status.
      `update captured_leads
          set contacted_at = coalesce(contacted_at, now()),
              status_changed_at = case when status = 'uncontacted' then now() else status_changed_at end,
              status = case when status = 'uncontacted' then 'contacted' else status end
        where organization_id = $1 and id = $2 and ($3::boolean or assigned_employee_id = $4::uuid or assigned_employee_id = any($5::uuid[]))`,
      [organizationId, leadId, viewer.seesAll, viewer.employeeId, viewer.team ?? []]
    );
    return (rowCount ?? 0) > 0;
  });
}

/**
 * Moves a lead (REM statuses, 16 Dec 2026): its holder or an admin sets the
 * status and sub-status, hot / warm / cold, the AED amount or the day to follow
 * up. Only the fields sent change. Any status but the first counts as
 * contacted, so the pass-on sweep leaves it alone; a move with no new
 * follow-up day clears the old one. With `by`, the move and its comment are
 * kept in the lead's history (26 Dec 2026).
 */
export async function setLeadStatus(organizationId: string, viewer: Viewer, leadId: string, change: LeadStatusChange, by?: Actor): Promise<boolean> {
  if (!UUID.test(leadId)) return false;
  const sets: string[] = [];
  const args: unknown[] = [organizationId, leadId, viewer.seesAll, viewer.employeeId, viewer.team ?? []];
  const arg = (v: unknown) => {
    args.push(v);
    return `$${args.length}`;
  };
  if (change.status !== undefined) {
    const p = arg(change.status);
    sets.push(
      `status_changed_at = case when l.status is distinct from ${p}::text then now() else l.status_changed_at end`,
      `status = ${p}::text`,
      `sub_status = ${arg(change.subStatus ?? null)}::text`,
      `contacted_at = case when ${p}::text <> 'uncontacted' then coalesce(l.contacted_at, now()) else l.contacted_at end`
    );
  }
  if (change.temperature !== undefined) sets.push(`temperature = ${arg(change.temperature)}::text`);
  if (change.amountAed !== undefined) sets.push(`amount_aed = ${arg(change.amountAed)}::numeric`, `amount_set = true`);
  const followUp = change.followUpAt !== undefined ? change.followUpAt : change.status !== undefined ? null : undefined;
  if (followUp !== undefined) sets.push(`follow_up_at = ${arg(followUp)}::timestamptz`, `follow_up_reminded_at = null`);
  if (!sets.length) return false;
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query<{ was: string; was_sub: string | null }>(
      `with old as (select id, status, sub_status from captured_leads
                     where organization_id = $1 and id = $2 and ($3::boolean or assigned_employee_id = $4::uuid or assigned_employee_id = any($5::uuid[]))
                       for update)
       update captured_leads l set ${sets.join(", ")} from old where l.id = old.id
       returning old.status as was, old.sub_status as was_sub`,
      args
    );
    if (!rows[0]) return false;
    const moved = change.status !== undefined && (change.status !== rows[0].was || (change.subStatus ?? null) !== rows[0].was_sub);
    if (by && (moved || change.comment)) {
      await noteLead(organizationId, leadId, by, moved
        ? { kind: "status", body: change.comment, from: rows[0].was, to: change.status, sub: change.subStatus }
        : { kind: "comment", body: change.comment });
    }
    return true;
  });
}

/**
 * REM's lead reports (16 Dec 2026): how many leads sit in each status, their
 * AED and how long they have sat there; new and closed leads by day; and, for
 * an admin, how many leads each agent received and passed on. An agent's
 * report covers only the leads they hold and names nobody else.
 */
export async function leadReport(organizationId: string, viewer: Viewer, days: number): Promise<LeadReport> {
  const span = Math.min(Math.max(Math.trunc(days) || 30, 7), 180);
  return withTenant(organizationId, async () => {
    const pool = getPool();
    // Live leads only: past Bayut leads (Data leads) are not this period's work (audit 19 Dec 2026).
    const mine = `(not l.from_history and ($2::boolean or l.assigned_employee_id = $3::uuid or l.assigned_employee_id = any($4::uuid[])))`;
    const args = [organizationId, viewer.seesAll, viewer.employeeId, viewer.team ?? []];
    const status = await pool.query(
      `select l.status, count(*)::int as leads, coalesce(sum(${LEAD_AMOUNT}), 0) as amount,
              coalesce(avg(extract(epoch from now() - l.status_changed_at) / 3600), 0) as hours
         from captured_leads l left join property_units u on u.id = l.unit_id and u.organization_id = l.organization_id
        where l.organization_id = $1 and ${mine}
        group by l.status`,
      args
    );
    const found = new Map(status.rows.map((r) => [r.status as string, r]));
    const { rows: org } = await pool.query<{ slug: string }>(`select slug from organizations where id = $1`, [organizationId]);
    const byStatus = statusesFor(org[0]?.slug).map((s) => {
      const r = found.get(s.key);
      return { status: s.key, leads: r ? r.leads : 0, amountAed: r ? Number(r.amount) : 0, avgHours: r ? Math.round(Number(r.hours) * 10) / 10 : 0 };
    });
    const series = await pool.query(
      `with o as (select coalesce(timezone, 'Asia/Dubai') as tz from organizations where id = $1),
            d as (select generate_series(((now() at time zone (select tz from o))::date - ($5::int - 1)), (now() at time zone (select tz from o))::date, interval '1 day')::date as day)
       select to_char(d.day, 'YYYY-MM-DD') as day,
              (select count(*)::int from captured_leads l where l.organization_id = $1 and ${mine}
                  and (l.created_at at time zone (select tz from o))::date = d.day) as new_leads,
              (select count(*)::int from captured_leads l where l.organization_id = $1 and ${mine} and l.status = 'sale_closed'
                  and (l.status_changed_at at time zone (select tz from o))::date = d.day) as closed
         from d order by d.day`,
      [...args, span]
    );
    // A team leader sees the figures for their own team (REM teams, 16 Dec 2026).
    const agents = viewer.seesAll || (viewer.team ?? []).length > 0
      ? (
          await pool.query(
            `select e.id, e.full_name,
                    count(l.id) filter (where e.id = any(l.tried_employee_ids) or l.assigned_employee_id = e.id)::int as received,
                    count(l.id) filter (where e.id = any(l.tried_employee_ids) and l.assigned_employee_id is distinct from e.id)::int as passed_on,
                    count(l.id) filter (where l.assigned_employee_id = e.id and l.status = 'sale_closed')::int as closed
               from employees e
               left join captured_leads l on l.organization_id = e.organization_id
                    and (e.id = any(l.tried_employee_ids) or l.assigned_employee_id = e.id)
                    and not l.from_history
              where e.organization_id = $1 and e.is_active
                and ($2::boolean or e.id = $3::uuid or e.id = any($4::uuid[]))
              group by e.id, e.full_name
              order by received desc, e.full_name`,
            [organizationId, viewer.seesAll, viewer.employeeId, viewer.team ?? []]
          )
        ).rows.map((r) => ({ id: String(r.id), name: r.full_name as string, received: r.received, passedOn: r.passed_on, closed: r.closed }))
      : [];
    return {
      byStatus,
      days: series.rows.map((r) => ({ day: r.day, newLeads: r.new_leads, closed: r.closed })),
      agents,
    };
  });
}

export type PassedLead = { organizationId: string; leadId: string; from: string; to: string; name: string; source: string };

/**
 * The pass-on sweep (every few minutes): a rotation lead nobody marked
 * contacted within its form's time goes to the next agent. Each business's
 * leads are moved in that business's own scope.
 */
/**
 * A lead is passed on at most five times (six holders), then stays with the
 * last one (QA 16 Dec: it went round the team every few minutes, all night).
 */
export const MAX_HOLDERS = 6;

export async function passOnUntouchedLeads(): Promise<PassedLead[]> {
  const due = await withAllTenants("lead pass-on: which leads are due", async () => {
    const { rows } = await getPool().query<{
      id: string;
      organization_id: string;
      assigned_employee_id: string;
      tried_employee_ids: string[];
      agent_ids: string[];
      name: string;
      source: string;
    }>(
      `select l.id, l.organization_id, l.assigned_employee_id, l.tried_employee_ids, f.agent_ids, l.name, l.source
         from captured_leads l join lead_forms f on f.id = l.form_id
        where f.mode = 'rotation' and f.pass_after_minutes is not null and f.active
          and l.contacted_at is null and l.assigned_employee_id is not null and not l.returning_customer and not l.from_history
          and l.assigned_at < now() - make_interval(mins => f.pass_after_minutes)
          and cardinality(l.tried_employee_ids) < ${MAX_HOLDERS}
        order by l.assigned_at
        limit 200`
    );
    return rows;
  });
  const passed: PassedLead[] = [];
  for (const d of due) {
    const organizationId = String(d.organization_id);
    const moved = await withTenant(organizationId, async () => {
      const holder = String(d.assigned_employee_id);
      const to = nextAgent(await seats(organizationId, (d.agent_ids ?? []).map(String)), (d.tried_employee_ids ?? []).map(String), holder);
      if (!to || to === holder) {
        // Nobody else to give it to: start its clock again so it is not read every sweep.
        await getPool().query(`update captured_leads set assigned_at = now() where organization_id = $1 and id = $2`, [organizationId, d.id]);
        return null;
      }
      // Only if it is still the holder's and still untouched: a lead marked Contacted or given by hand meanwhile stays put.
      return (await give(organizationId, String(d.id), to, false, holder)) ? to : null;
    });
    if (moved) passed.push({ organizationId, leadId: String(d.id), from: String(d.assigned_employee_id), to: moved, name: d.name, source: d.source });
  }
  return passed;
}
