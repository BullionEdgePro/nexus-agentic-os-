import { BAYUT_IMPORT_VERSION, bayutImportPortals, type BayutEditValues, type BayutImportCard, type BayutImportView, type BayutPortal as BayutPortalName } from "@nexus/shared";
import { getPool, withTenant } from "./client.js";
import { unitsWhere, type Viewer } from "./workflow-board.js";
import type { BoardUnit } from "@nexus/shared";

/**
 * Bayut listings brought onto the board (5 Dec 2026): the business's switch,
 * and each listing Bayut lists for its account saved as a unit card — added
 * when new, its box refreshed every cycle, its listing fields copied again when
 * Bayut's own last change moves, and marked gone when Bayut's whole list no
 * longer has it. The Bayut id is kept on property_units.bayut_import_id, never on
 * unit_portals, so the Bayut sync never creates or publishes it; a change a person makes is sent by itself (28 Dec 2026).
 * A listing whose id is a ref Nexus holds is one Nexus made: never brought in.
 * Spec: docs/superpowers/specs/2026-12-05-bayut-listings-come-in-design.md §2, §3, §4, §5
 */

export type BayutImportSummary = { on: boolean; ranAt: string | null; cards: number };
export type BayutImportResult = { added: number; updated: number; gone: number; closed: number; reopened: number };

/** The stored box: what the card shows, with the Bayut user it was last given. */
type Stored = BayutImportView & { bayutUserId: number | null };

/** How long a card put back on Bayut stays open while Bayut has not shown it yet. */
const PUT_BACK_GRACE_MS = 30 * 60 * 1000;

/** How long a take-off is waited for before a closed card still on Bayut is asked again. */
const TAKE_OFF_AGAIN = "interval '30 minutes'";

/**
 * What a closed card's box keeps when Bayut's list is saved over it (28 Dec
 * 2026). Read from the row itself, not from what the run read before: a card
 * closed or taken off while the run was going keeps its mark.
 */
const KEPT_WHEN_CLOSED = `jsonb_strip_nulls(jsonb_build_object(
  'closeTakesOff', bayut_import->'closeTakesOff', 'takenOffAt', bayut_import->'takenOffAt', 'takeOffProblem', bayut_import->'takeOffProblem'))`;

/**
 * An edit made in Nexus and not on Bayut yet (28 Dec 2026) stays on the card
 * while Bayut's list is saved over it, and so does Bayut's copy from before it.
 */
const KEPT_EDITS = `jsonb_strip_nulls(jsonb_build_object('edits', bayut_import->'edits', 'editProblem', bayut_import->'editProblem')) ||
  case when bayut_import ? 'beforeEdit' then jsonb_build_object('beforeEdit', bayut_import->'beforeEdit') else '{}'::jsonb end`;
const unlessEdited = (field: string, column: string, value: string) =>
  `case when coalesce(bayut_import->'edits'->'fields', '[]'::jsonb) ? '${field}' then ${column} else ${value} end`;

const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);

/** "10 Dec 2026", for the lines Nexus adds to a card's notes. */
const day = (d: Date) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Dubai" }).format(d);

export async function bayutImportOn(organizationId: string): Promise<boolean> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query<{ on: boolean }>(
      `select bayut_import_on as on from portal_settings where organization_id = $1`,
      [organizationId]
    );
    return rows[0]?.on === true;
  });
}

export async function setBayutImport(organizationId: string, on: boolean): Promise<void> {
  return withTenant(organizationId, async () => {
    await getPool().query(
      `insert into portal_settings (organization_id, bayut_import_on) values ($1, $2)
       on conflict (organization_id) do update set bayut_import_on = excluded.bayut_import_on`,
      [organizationId, on]
    );
  });
}

export async function bayutImportSummary(organizationId: string): Promise<BayutImportSummary> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query<{ on: boolean | null; ran_at: Date | null; cards: string }>(
      `select (select bayut_import_on from portal_settings where organization_id = $1) as on,
              (select bayut_import_ran_at from portal_settings where organization_id = $1) as ran_at,
              (select count(*) from property_units where organization_id = $1 and bayut_import_id is not null and closed_at is null) as cards`,
      [organizationId]
    );
    const r = rows[0];
    return { on: r?.on === true, ranAt: iso(r?.ran_at ?? null), cards: Number(r?.cards ?? 0) };
  });
}

/** live_on with bayut and dubizzle as Bayut says; the other chips left as they are. */
function liveOn(current: string[], live: string[]): string[] {
  return [...current.filter((p) => p !== "bayut" && p !== "dubizzle"), ...live];
}

/**
 * Saves what one sync run read from Bayut's list for the account `agencyId`.
 * Writes nothing (returns null) when the business is no longer on that account
 * or the switch is off. `wholeList`: the run read every page, so a brought-in
 * listing missing from it has left Bayut.
 */
export async function saveBayutImports(
  organizationId: string,
  agencyId: number,
  cards: BayutImportCard[],
  { wholeList, seenAt }: { wholeList: boolean; seenAt: Date }
): Promise<BayutImportResult | null> {
  return withTenant(organizationId, async () => {
    const pool = getPool();
    const settings = await pool.query<{ ok: boolean }>(
      `select (bayut_agency_id = $2 and bayut_import_on) as ok from portal_settings where organization_id = $1 for share`,
      [organizationId, agencyId]
    );
    if (settings.rows[0]?.ok !== true) return null;

    const held = await pool.query<{ ref: string }>(
      `select distinct remote_ref as ref from unit_portals
        where organization_id = $1 and portal in ('bayut', 'dubizzle') and remote_ref is not null`,
      [organizationId]
    );
    const nexusMade = new Set(held.rows.map((r) => String(r.ref)));
    const mine = cards.filter((c) => !nexusMade.has(c.bayutId));

    const existing = await pool.query<{
      id: string; bayut_import_id: string; bayut_import: Stored; live_on: string[]; agent_employee_id: string | null;
      step: string; closed_at: Date | null;
    }>(
      `select id, bayut_import_id, bayut_import, live_on, agent_employee_id, step, closed_at from property_units
        where organization_id = $1 and bayut_import_id is not null`,
      [organizationId]
    );
    const byBayutId = new Map(existing.rows.map((r) => [String(r.bayut_import_id), r]));

    const links = await pool.query<{ employee_id: string; bayut_user_id: number }>(
      `select employee_id, bayut_user_id from bayut_agents where organization_id = $1`,
      [organizationId]
    );
    const agentOf = new Map(links.rows.map((l) => [Number(l.bayut_user_id), String(l.employee_id)]));
    const agent = (userId: number | null) => (userId === null ? null : (agentOf.get(userId) ?? null));

    const result: BayutImportResult = { added: 0, updated: 0, gone: 0, closed: 0, reopened: 0 };
    const seen = new Set<string>();
    for (const card of mine) {
      if (seen.has(card.bayutId)) continue;
      seen.add(card.bayutId);
      const f = card.fields;
      const box: Stored = { ...card.box, seenAt: seenAt.toISOString(), gone: false, bayutUserId: card.bayutUserId };
      const live = bayutImportPortals(card.box.portals);
      const before = byBayutId.get(card.bayutId);

      if (!before) {
        await pool.query(
          `insert into property_units (
             organization_id, step, reference, purpose, price_aed, title, description, bedrooms, bathrooms, size_sqft,
             furnishing, property_type, permit_number, city, community, sub_community, building,
             bayut_location_id, bayut_location_name, agent_employee_id, live_on,
             bayut_import_id, bayut_import, bayut_imported_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24)`,
          [
            organizationId, f.purpose === "rent" ? "S6" : "S7", f.reference, f.purpose, f.priceAed, f.title, f.description,
            f.bedrooms, f.bathrooms, f.sizeSqft, f.furnishing, f.propertyType, f.permitNumber, f.city, f.community,
            f.subCommunity, f.building, f.bayutLocationId, f.bayutLocationName, agent(card.bayutUserId), live,
            card.bayutId, JSON.stringify(box), seenAt,
          ]
        );
        result.added += 1;
        continue;
      }

      const old = before.bayut_import;
      // A card a person closed keeps when it was taken off Bayut, so the take-off is asked once (10 Dec 2026).
      if (before.closed_at && old.takenOffAt) box.takenOffAt = old.takenOffAt;
      const listingChanged = old.updatedAt !== card.box.updatedAt || old.gone;
      if (before.closed_at && old.gone && old.closedByNexus) {
        // Back on Bayut after it had left: back on the board (10 Dec 2026), when Nexus had closed it.
        // A card a person closed (let, sold, withdrawn) stays closed (review, 10 Dec 2026).
        await pool.query(
          `update property_units
              set closed_at = null, closed_reason = null, in_step_since = now(), updated_at = now(),
                  notes = concat_ws(E'\n', notes, $3::text)
            where organization_id = $1 and id = $2`,
          [organizationId, before.id, `Back on Bayut ${day(seenAt)}: opened again by Nexus.`]
        );
        result.reopened += 1;
      }
      const userChanged = (old.bayutUserId ?? null) !== card.bayutUserId;
      // Read by an older version (before 6 Dec 2026 descriptions were Profolio's raw HTML): copy the
      // description again once, unless a person has already rewritten it as plain text.
      const olderRead = !listingChanged && (old.v ?? 1) < BAYUT_IMPORT_VERSION;
      // An agent linked to this Bayut user after the card came in becomes its agent; one a person chose stays.
      const linkedLater = !userChanged && before.agent_employee_id === null && agent(card.bayutUserId) !== null;
      const setAgent = userChanged || linkedLater;
      const chips = liveOn(before.live_on ?? [], live);
      const chipsChanged = chips.join(",") !== (before.live_on ?? []).join(",");
      if (listingChanged) {
        // The fields Bayut owns; stage, notes, owner, documents, dates and cheques stay Nexus's own.
        await pool.query(
          `update property_units
              set reference = $3, price_aed = ${unlessEdited("priceAed", "price_aed", "$4")}, title = ${unlessEdited("title", "title", "$5")},
                  description = ${unlessEdited("description", "description", "$6")}, bedrooms = ${unlessEdited("bedrooms", "bedrooms", "$7")},
                  bathrooms = ${unlessEdited("bathrooms", "bathrooms", "$8")}, size_sqft = ${unlessEdited("sizeSqft", "size_sqft", "$9")},
                  furnishing = ${unlessEdited("furnishing", "furnishing", "$10")}, property_type = ${unlessEdited("propertyType", "property_type", "$11")},
                  permit_number = ${unlessEdited("permitNumber", "permit_number", "$12")}, city = $13,
                  community = $14, sub_community = $15, building = $16, bayut_location_id = ${unlessEdited("bayutLocationId", "bayut_location_id", "$17::integer")},
                  bayut_location_name = ${unlessEdited("bayutLocationId", "bayut_location_name", "$18")},
                  updated_at = now()
            where organization_id = $1 and id = $2`,
          [
            organizationId, before.id, f.reference, f.priceAed, f.title, f.description, f.bedrooms, f.bathrooms,
            f.sizeSqft, f.furnishing, f.propertyType, f.permitNumber, f.city, f.community, f.subCommunity, f.building,
            f.bayutLocationId, f.bayutLocationName,
          ]
        );
      } else if (olderRead) {
        await pool.query(
          `update property_units set description = $3, updated_at = now()
            where organization_id = $1 and id = $2 and description ~* '<[a-z!/][^>]*>|&(#[0-9]+|#x[0-9a-f]+|[a-z]+);'`,
          [organizationId, before.id, f.description]
        );
      }
      await pool.query(
        `update property_units
            set bayut_import = $3::jsonb || ${KEPT_EDITS} || case when closed_at is not null then ${KEPT_WHEN_CLOSED} else '{}'::jsonb end, live_on = $4,
                agent_employee_id = case when $5::boolean and not (coalesce(bayut_import->'edits'->'fields', '[]'::jsonb) ? 'agentEmployeeId') then $6::uuid else agent_employee_id end,
                updated_at = case when $7::boolean then now() else updated_at end
          where organization_id = $1 and id = $2`,
        [organizationId, before.id, JSON.stringify(box), chips, setAgent, agent(card.bayutUserId), chipsChanged || setAgent]
      );
      if (listingChanged || olderRead || setAgent || chipsChanged) result.updated += 1;
    }

    if (wholeList) {
      for (const row of existing.rows) {
        const id = String(row.bayut_import_id);
        const open = row.closed_at === null;
        if (seen.has(id) || (row.bayut_import.gone && !open)) continue;
        // Just put back on Bayut: Bayut checks it before it shows, so it is given time (review, 10 Dec 2026).
        const putBack = row.bayut_import.putBackAt ? Date.parse(row.bayut_import.putBackAt) : NaN;
        if (open && seenAt.getTime() - putBack < PUT_BACK_GRACE_MS) continue;
        // Gone from Bayut: off every portal (deleted or unpublished in Profolio), or no longer listed at all.
        // An open card leaves the board, closed as withdrawn, and says why (10 Dec 2026).
        const { closeTakesOff: _done, takeOffProblem: _problem, ...kept } = row.bayut_import;
        const box: Stored = { ...kept, gone: true, portals: { bayut: null, dubizzle: null }, ...(open ? { closedByNexus: true } : {}) };
        await pool.query(
          `update property_units set bayut_import = $3, live_on = $4, updated_at = now() where organization_id = $1 and id = $2`,
          [organizationId, row.id, JSON.stringify(box), liveOn(row.live_on ?? [], [])]
        );
        if (!row.bayut_import.gone) result.gone += 1;
        if (!open) continue;
        const closed = await pool.query(
          `update property_units
              set closed_at = now(), closed_reason = 'withdrawn', updated_at = now(),
                  notes = concat_ws(E'\n', notes, $3::text)
            where organization_id = $1 and id = $2 and closed_at is null
            returning id`,
          [
            organizationId,
            row.id,
            `Off Bayut and dubizzle since ${day(seenAt)} (deleted or unpublished on Bayut): closed by Nexus. It comes back by itself if it goes live on Bayut again.`,
          ]
        );
        // Closed by a person while this cycle ran: no second move (review, 10 Dec 2026).
        if (closed.rowCount === 0) continue;
        await pool.query(
          `insert into workflow_moves (organization_id, unit_id, kind, from_step, to_step, closed_reason) values ($1, $2, 'closed', $3, null, 'withdrawn')`,
          [organizationId, row.id, row.step]
        );
        result.closed += 1;
      }
    }

    await pool.query(`update portal_settings set bayut_import_ran_at = $2 where organization_id = $1`, [organizationId, seenAt]);
    return result;
  });
}

/**
 * Cards brought in from Bayut that a person closed since 28 Dec 2026 and that
 * are still on Bayut: the sync takes them off, the longest closed first. Asked
 * again half an hour after a take-off Bayut has not shown, or one it refused.
 * Cards closed before that day carry no mark and are left alone: closing left
 * them on Bayut then, on purpose.
 */
export async function closedStillOnBayut(organizationId: string, now: Date, limit: number, onlyUnit: string | null = null): Promise<string[]> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query<{ id: string }>(
      `select id from property_units
        where organization_id = $1 and bayut_import_id is not null and closed_at is not null
          and bayut_import->'closeTakesOff' = 'true'::jsonb
          and coalesce((bayut_import->>'gone')::boolean, false) = false
          and (bayut_import->'portals'->>'bayut' in ('active', 'draft', 'pending')
               or bayut_import->'portals'->>'dubizzle' in ('active', 'draft', 'pending'))
          and coalesce((bayut_import->>'takenOffAt')::timestamptz, '-infinity') < $2::timestamptz - ${TAKE_OFF_AGAIN}
          and coalesce((bayut_import->'takeOffProblem'->>'at')::timestamptz, '-infinity') < $2::timestamptz - ${TAKE_OFF_AGAIN}
          and ($4::uuid is null or id = $4::uuid)
        order by closed_at
        limit $3`,
      [organizationId, now, limit, onlyUnit]
    );
    return rows.map((r) => String(r.id));
  });
}

/** Bayut refused to take a closed card's listing off: its words, for the card, and when. */
export async function recordBayutTakeOffProblem(organizationId: string, unitId: string, bayutId: string, message: string, at: Date): Promise<void> {
  return withTenant(organizationId, async () => {
    await getPool().query(
      `update property_units set bayut_import = bayut_import || jsonb_build_object('takeOffProblem', $4::jsonb), updated_at = now()
        where organization_id = $1 and id = $2 and bayut_import_id = $3 and bayut_import->'closeTakesOff' = 'true'::jsonb`,
      [organizationId, unitId, bayutId, JSON.stringify({ message: message.slice(0, 300), at: at.toISOString() })]
    );
  });
}

export type BayutEditWaiting = { unitId: string; bayutId: string; fields: string[]; at: string; values: BayutEditValues };

/**
 * Open cards brought in from Bayut with a change Bayut does not have yet, the
 * longest waiting first. One Bayut refused waits for the next edit.
 */
export async function bayutEditsWaiting(organizationId: string, limit: number, onlyUnit: string | null = null): Promise<BayutEditWaiting[]> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query<Record<string, unknown> & { edits: { fields: string[]; at: string } }>(
      `select u.id, u.bayut_import_id, u.bayut_import->'edits' as edits, u.title, u.description, u.title_ar, u.description_ar, u.price_aed, u.bedrooms, u.bathrooms, u.size_sqft,
              u.furnishing, u.permit_number, u.bayut_location_id, a.bayut_user_id
         from property_units u left join bayut_agents a on a.organization_id = u.organization_id and a.employee_id = u.agent_employee_id
        where u.organization_id = $1 and u.bayut_import_id is not null and u.closed_at is null
          and jsonb_typeof(u.bayut_import->'edits'->'fields') = 'array' and not (u.bayut_import ? 'editProblem')
          and coalesce((u.bayut_import->>'gone')::boolean, false) = false
          and (u.bayut_import->'portals'->>'bayut' in ('active', 'draft', 'pending') or u.bayut_import->'portals'->>'dubizzle' in ('active', 'draft', 'pending'))
          and ($3::uuid is null or u.id = $3::uuid)
        order by u.bayut_import->'edits'->>'at', u.id
        limit $2`,
      [organizationId, limit, onlyUnit]
    );
    const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
    const s = (v: unknown) => (v as string | null) ?? null;
    return rows.map((r) => ({
      unitId: String(r.id),
      bayutId: String(r.bayut_import_id),
      fields: r.edits.fields,
      at: r.edits.at,
      values: {
        title: s(r.title), description: s(r.description), titleAr: s(r.title_ar), descriptionAr: s(r.description_ar), priceAed: n(r.price_aed), bedrooms: n(r.bedrooms), bathrooms: n(r.bathrooms),
        sizeSqft: n(r.size_sqft), furnishing: s(r.furnishing) as BayutEditValues["furnishing"], permitNumber: s(r.permit_number), bayutLocationId: n(r.bayut_location_id), bayutUserId: n(r.bayut_user_id),
      },
    }));
  });
}

/** Bayut's whole copy, kept just before an edit is sent: what to go back to if it goes wrong. */
export async function recordBeforeBayutEdit(organizationId: string, unitId: string, raw: unknown): Promise<void> {
  return withTenant(organizationId, async () => {
    await getPool().query(`update property_units set bayut_import = bayut_import || jsonb_build_object('beforeEdit', $3::jsonb) where organization_id = $1 and id = $2`, [
      organizationId, unitId, JSON.stringify(raw),
    ]);
  });
}

/** The edit made at `at` is on Bayut (problem null), or is not and why. One made meanwhile still waits. */
export async function recordBayutEdit(organizationId: string, unitId: string, at: string, problem: string | null, now: Date): Promise<void> {
  return withTenant(organizationId, async () => {
    await getPool().query(
      `update property_units
          set bayut_import = case when $4::text is null then bayut_import - 'edits' - 'editProblem'
                                  else bayut_import || jsonb_build_object('editProblem', jsonb_build_object('message', left($4::text, 300), 'at', $5::text)) end
        where organization_id = $1 and id = $2 and bayut_import->'edits'->>'at' = $3`,
      [organizationId, unitId, at, problem, now.toISOString()]
    );
  });
}

/** A brought-in card's Bayut id and where Bayut last said it is; null for any other card. */
export async function bayutImportOf(
  organizationId: string,
  unitId: string
): Promise<{ bayutId: string; portals: BayutImportView["portals"]; gone: boolean; permit: string | null } | null> {
  return withTenant(organizationId, async () => {
    const { rows } = await getPool().query<{ bayut_import_id: string | null; bayut_import: Stored | null; permit_number: string | null }>(
      `select bayut_import_id, bayut_import, permit_number from property_units where organization_id = $1 and id = $2`,
      [organizationId, unitId]
    );
    const r = rows[0];
    if (!r?.bayut_import_id || !r.bayut_import) return null;
    return { bayutId: String(r.bayut_import_id), portals: r.bayut_import.portals, gone: r.bayut_import.gone === true, permit: r.permit_number };
  });
}

/**
 * A person took the listing off Bayut from Nexus (Bayut's soft delete): those
 * portals inactive, their chips off, and when. Only while the card still holds
 * that Bayut id.
 */
export async function recordBayutTakeOff(
  organizationId: string,
  unitId: string,
  bayutId: string,
  portals: BayutPortalName[],
  at: Date
): Promise<void> {
  return withTenant(organizationId, async () => {
    const pool = getPool();
    const { rows } = await pool.query<{ bayut_import: Stored; live_on: string[] }>(
      `select bayut_import, live_on from property_units where organization_id = $1 and id = $2 and bayut_import_id = $3 for update`,
      [organizationId, unitId, bayutId]
    );
    const row = rows[0];
    if (!row) return;
    const states = { ...row.bayut_import.portals };
    for (const p of portals) states[p] = "inactive";
    const { takeOffProblem: _problem, ...rest } = row.bayut_import;
    const box: Stored = { ...rest, portals: states, takenOffAt: at.toISOString() };
    const chips = (row.live_on ?? []).filter((c) => !(portals as string[]).includes(c));
    await pool.query(
      `update property_units set bayut_import = $3, live_on = $4, updated_at = now() where organization_id = $1 and id = $2`,
      [organizationId, unitId, JSON.stringify(box), chips]
    );
  });
}

/**
 * Put back on Bayut (10 Dec 2026): Bayut took the publish, so the portals asked
 * are pending until Bayut's list shows them live, the take-off is forgotten, and
 * a closed card is open again, with a note of who put it back and when.
 */
export async function recordBayutPutBack(
  organizationId: string,
  unitId: string,
  bayutId: string,
  portals: BayutPortalName[],
  at: Date
): Promise<void> {
  return withTenant(organizationId, async () => {
    const pool = getPool();
    const { rows } = await pool.query<{ bayut_import: Stored }>(
      `select bayut_import from property_units where organization_id = $1 and id = $2 and bayut_import_id = $3 for update`,
      [organizationId, unitId, bayutId]
    );
    const row = rows[0];
    if (!row) return;
    const states = { ...row.bayut_import.portals };
    for (const p of portals) states[p] = "pending";
    const { takenOffAt: _off, closeTakesOff: _close, takeOffProblem: _problem, ...rest } = row.bayut_import;
    const box: Stored = { ...rest, portals: states, gone: false, putBackAt: at.toISOString() };
    await pool.query(
      `update property_units
          set bayut_import = $3, updated_at = now(),
              in_step_since = case when closed_at is null then in_step_since else now() end,
              closed_at = null, closed_reason = null,
              notes = concat_ws(E'\n', notes, $4::text)
        where organization_id = $1 and id = $2`,
      [organizationId, unitId, JSON.stringify(box), `Put back on Bayut ${day(at)} from Nexus.`]
    );
  });
}

/** The card as this viewer sees it, or null when they may not see it. */
export async function bayutImportCard(organizationId: string, viewer: Viewer, unitId: string): Promise<BoardUnit | null> {
  return withTenant(organizationId, async () => {
    const [card] = await unitsWhere(organizationId, viewer, "u.id = $4", [unitId]);
    if (!card) return null;
    const { closed: _closed, ...unit } = card;
    return unit;
  });
}
