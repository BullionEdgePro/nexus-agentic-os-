import { Hono } from "hono";
import type { Context } from "hono";
import { toCsv, csvFilename } from "@nexus/shared";
import type { CustomerFilter } from "@nexus/db";
import {
  CUSTOMER_FILTERS,
  assignContactOwnerIfUnowned,
  confirmCustomer,
  colleagueHasContact,
  customerVisibleTo,
  listCustomers,
  markNotACustomer,
  contactBelongsToBusiness,
  ensureContactForServingBusiness,
  findEmployeeById,
  exportContacts,
  exportContactRecord,
  exportMessages,
  findOrganizationBySlug,
  forgetContact,
  getContact,
  getContactMemory,
  listContacts,
  withServingTenant,
} from "@nexus/db";
import { logger } from "../lib/logger.js";
import { seesWholeBusiness, type SessionScope } from "../lib/session.js";
import { rowFailure } from "../lib/row-failure.js";

/**
 * Customers.
 *
 * ============================================================
 * WHY THIS IS MOUNTED PER ORGANIZATION
 * ============================================================
 *
 * Every row here is a real person: their name, their phone number, what they
 * asked about, and what this platform has remembered about them. That is the
 * most sensitive read in the product, more so than the inbox, because it
 * assembles into one place what was previously spread across five tables.
 *
 * So it carries a :slug and sits behind `requireTenantScope`, which pins an
 * employee to their own business before anything below runs. The alternative --
 * a bare /api/contacts scoped in the handler, as tasks and automations are --
 * would work, and would put the only thing standing between two law firms
 * sharing a phone number in a check somebody has to remember to write.
 */
export const contactsRoute = new Hono();

/**
 * A CSV the browser saves rather than renders.
 *
 * text/csv with an explicit charset, because the file carries a UTF-8 BOM
 * and Arabic names, and a browser that guesses the encoding gets both wrong.
 */
function csvResponse(c: Context, csv: string, filename: string): Response {
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
      // An export is a snapshot of a moving record. Cached, it is a snapshot
      // of an older one wearing today's filename.
      "cache-control": "no-store",
    },
  });
}

/**
 * A staff member's own book, or null for the admin (22 Oct 2026). Customers are
 * private like conversations: a staff member sees the clients that are theirs.
 */
function ownedBy(c: Context): string | null {
  const scope = c.get("scope") as SessionScope | undefined;
  // The admin, or the business's own admin (migration 119): the whole book.
  if (seesWholeBusiness(scope)) return null;
  return scope?.employeeId ?? "00000000-0000-0000-0000-000000000000";
}

contactsRoute.get("/:slug/contacts", async (c) => {
  const organization = await findOrganizationBySlug(c.req.param("slug"));
  if (!organization) return c.json({ error: "Organization not found" }, 404);

  const search = c.req.query("q") ?? "";
  return c.json({
    contacts: await listContacts(organization.id, { search, ownedBy: ownedBy(c) }),
  });
});

/**
 * THE CUSTOMERS TAB (7 Dec 2026): real outside customers only, by where they
 * came from, paged. The viewer is the signed-in person (ownedBy), never a
 * request parameter: a staff member sees their book and their own chats.
 */
contactsRoute.get("/:slug/customers", async (c) => {
  const organization = await findOrganizationBySlug(c.req.param("slug"));
  if (!organization) return c.json({ error: "Organization not found" }, 404);

  const viewer = ownedBy(c);
  const filter = (c.req.query("filter") ?? "all") as CustomerFilter;
  if (!CUSTOMER_FILTERS.includes(filter)) return c.json({ error: "Unknown filter" }, 400);
  // "Nobody's yet" is the admin's list of customers no one holds.
  if (filter === "nobodys" && viewer) return c.json({ error: "Unknown filter" }, 400);
  const offset = Number.parseInt(c.req.query("offset") ?? "0", 10);

  return c.json(
    await listCustomers(organization.id, {
      viewer: ownedBy(c),
      filter,
      search: c.req.query("q") ?? "",
      offset: Number.isFinite(offset) && offset > 0 ? offset : 0,
    })
  );
});

/** "Customer": a chat on the viewer's own number that was waiting is a customer. */
contactsRoute.post("/:slug/customers/:contactId/confirm", async (c) => {
  const organization = await findOrganizationBySlug(c.req.param("slug"));
  if (!organization) return c.json({ error: "Organization not found" }, 404);

  const confirmed = await confirmCustomer(organization.id, c.req.param("contactId"), ownedBy(c));
  if (confirmed === 0) return c.json({ error: "Not found" }, 404);
  return c.json({ confirmed });
});

/** "Not a customer", from the Customers tab: only for someone the viewer may see. */
contactsRoute.post("/:slug/customers/:contactId/not-a-customer", async (c) => {
  const organization = await findOrganizationBySlug(c.req.param("slug"));
  if (!organization) return c.json({ error: "Organization not found" }, 404);

  const contactId = c.req.param("contactId");
  const viewer = ownedBy(c);
  if (!(await customerVisibleTo(organization.id, contactId, viewer))) return c.json({ error: "Not found" }, 404);

  const who = viewer ? await findEmployeeById(viewer).catch(() => null) : null;
  await markNotACustomer(contactId, "marked", who?.fullName ?? "an admin");
  return c.json({ ok: true });
});

/**
 * Adding a customer nobody has messaged yet.
 *
 * Built for the diary: an appointment needs somebody to meet, and a person who
 * phoned or walked in has no WhatsApp conversation to be found from. Before
 * this the console could read customers and never create one, so the booking
 * form could only serve people who had already sent a message.
 *
 * The row does NOT land under this business — see `ensureContactForServingBusiness`.
 * It lands under the owner of the shared number, exactly where the webhook
 * would put it, and this business sees them through a routed conversation.
 */
contactsRoute.post("/:slug/contacts", async (c) => {
  const organization = await findOrganizationBySlug(c.req.param("slug"));
  if (!organization) return c.json({ error: "Organization not found" }, 404);

  const body = await c.req.json<{ waId?: string; displayName?: string }>().catch(() => null);
  if (!body?.waId) {
    return c.json({ error: "A WhatsApp number is required." }, 400);
  }

  try {
    const result = await ensureContactForServingBusiness({
      servingOrganizationId: organization.id,
      waId: body.waId,
      displayName: body.displayName ?? null,
    });
    // A colleague's customer (26 Dec 2026): said plainly, with no id to act on them by.
    const scope = c.get("scope") as SessionScope | undefined;
    if (scope && !seesWholeBusiness(scope) && scope.employeeId && (await colleagueHasContact(organization.id, result.contactId, scope.employeeId))) {
      return c.json({ error: "That customer is already with a colleague. Ask them, or an admin, to share the chat with you." }, 409);
    }
    // 200 rather than 201 when they were already known, and `created` says
    // which. Somebody typing in a customer who turns out to be on file already
    // has not made a mistake, and should not be told they have -- but the
    // screen still needs to be able to say "this person was already here".
    return c.json(result, result.created ? 201 : 200);
  } catch (err) {
    // The sentences thrown from there are written for a form.
    const message = err instanceof Error ? err.message : "Could not add that customer.";
    logger.warn({ slug: organization.slug, err }, "Manual contact creation refused");
    return c.json({ error: message }, 400);
  }
});

/**
 * Import a customer list.
 *
 * ============================================================
 * WHAT AN IMPORT MUST NOT DO
 * ============================================================
 *
 * Report a number. "Imported 40" is the failure mode here: a file with seven
 * unusable rows imports thirty-three and says nothing, and the seven are found
 * weeks later by somebody wondering why a customer was never contacted.
 *
 * So every row comes back with its own outcome and, when refused, the reason
 * in the sentence the identity check itself wrote. The caller renders them.
 *
 * SAFE TO RUN TWICE. Each row goes through `ensureContactForServingBusiness`,
 * which upserts on (owner, wa_id) -- so re-importing the same file updates
 * nothing and duplicates nobody. That matters more than it sounds: the first
 * thing anyone does with a failed import is fix two rows and run it again.
 */
contactsRoute.post("/:slug/contacts/import", async (c) => {
  const organization = await findOrganizationBySlug(c.req.param("slug"));
  if (!organization) return c.json({ error: "Organization not found" }, 404);

  const body = await c.req
    .json<{ rows?: Array<{ waId?: string; displayName?: string; line?: number }>; assignTo?: string }>()
    .catch(() => null);
  const rows = Array.isArray(body?.rows) ? body.rows : null;

  // INTO WHOSE BOOK (22 Oct 2026). A staff campaign reaches only the people in
  // that person's book, and an import used to land in nobody's. Checked before
  // a single row is written: a wrong name must refuse the file, not half of it.
  // The owner may fill anybody's book; a staff member, only their own.
  const assignTo = typeof body?.assignTo === "string" && body.assignTo.trim() ? body.assignTo.trim() : null;
  let assignee: { id: string; fullName: string } | null = null;
  if (assignTo) {
    const scope = c.get("scope") as SessionScope | undefined;
    // The business's own admin (migration 119) may fill any colleague's book;
    // the check below still holds it to this business.
    if (!seesWholeBusiness(scope) && scope?.employeeId !== assignTo) {
      // 400, not 403: this route never answers 403 (a distinguishable refusal
      // is how a shared number leaks who exists), even where nothing would leak.
      return c.json({ error: "You can only import into your own book." }, 400);
    }
    const employee = await findEmployeeById(assignTo).catch(() => null);
    if (!employee || employee.organizationId !== organization.id) {
      return c.json({ error: "That person is not in this business." }, 400);
    }
    assignee = { id: employee.id, fullName: employee.fullName };
  }
  if (!rows || rows.length === 0) {
    return c.json({ error: "There were no rows to import." }, 400);
  }
  // Bounded. A file with a hundred thousand rows would hold a connection for
  // minutes and time out having done an unknown fraction of the work, which is
  // the worst possible outcome for an import.
  if (rows.length > 2000) {
    return c.json({ error: "Import up to 2000 customers at a time." }, 400);
  }

  const results: Array<{
    line: number | null;
    waId: string;
    outcome: "added" | "already-known" | "refused";
    reason?: string;
  }> = [];

  // Sequential on purpose. These share one upsert key and a parallel run of the
  // same number twice would race on the same row for no gain -- the work is one
  // insert per customer, not something worth pipelining.
  for (const row of rows) {
    const waId = String(row?.waId ?? "").trim();
    const line = typeof row?.line === "number" ? row.line : null;
    try {
      const result = await ensureContactForServingBusiness({
        servingOrganizationId: organization.id,
        waId,
        displayName: row?.displayName ?? null,
      });
      let reason: string | undefined;
      // Not guarded on result.ownerOrganizationId: that is whichever business
      // OWNS the number (Zipicka for the shared line), so the guard skipped
      // every SFS row while reporting "added" (review, 22 Oct 2026). A staff
      // book needs the contact SERVED by this business, which the call above
      // guarantees by opening this business's conversation for them.
      if (assignee) {
        const placed = await assignContactOwnerIfUnowned(result.contactId, assignee.id);
        if (!placed.assigned && placed.currentOwnerName) {
          reason = `already in ${placed.currentOwnerName}'s book`;
        }
      }
      results.push({
        line,
        waId,
        outcome: result.created ? "added" : "already-known",
        ...(reason ? { reason } : {}),
      });
    } catch (err) {
      // A database error aborted this request's one transaction: every row
      // before it is rolled back at the end, so saying "added" for them would
      // be false (30 Oct 2026). Stop and say nothing was imported.
      const failure = rowFailure(err);
      if (failure.stop) {
        logger.error({ slug: organization.slug, line, err }, "Customer import hit a database error; nothing was saved");
        return c.json(
          { error: `Nothing was imported: the database refused the number on line ${line ?? "?"}. Try again in a minute.` },
          500
        );
      }
      results.push({ line, waId, outcome: "refused", reason: failure.reason });
    }
  }

  return c.json({
    results,
    added: results.filter((r) => r.outcome === "added").length,
    alreadyKnown: results.filter((r) => r.outcome === "already-known").length,
    refused: results.filter((r) => r.outcome === "refused").length,
  });
});

contactsRoute.get("/:slug/contacts/:contactId", async (c) => {
  const organization = await findOrganizationBySlug(c.req.param("slug"));
  if (!organization) return c.json({ error: "Organization not found" }, 404);

  const viewer = ownedBy(c);
  const contact = await getContact(organization.id, c.req.param("contactId"), viewer);
  // Same 404 for "no such contact" and "not one of yours". Telling one firm
  // that a person exists elsewhere on this number is an answer it has no reason
  // to have -- and on a shared number it is a question two competitors could
  // ask about each other's clients.
  if (!contact) return c.json({ error: "Customer not found" }, 404);

  // Scores and the remembered summary are an admin's (spec, 7 Dec 2026). The
  // page already hid them from staff; the answer no longer carries them.
  if (viewer) {
    return c.json({
      contact: { ...contact, leadScore: null, leadPriority: null, leadCategory: null, leadHistory: [] },
      memory: null,
    });
  }

  // `getContactMemory` widens to the serving business itself -- it is one of
  // the reads that learned to, after four of five businesses spent weeks
  // getting empty answers. Called here rather than folded into getContact so
  // that the widening stays where its comment is.
  const memory = await getContactMemory(organization.id, contact.id);

  return c.json({
    contact,
    // What this platform holds about them, in the words it holds it in. Shown
    // rather than summarised: a person asking "what do you know about me"
    // deserves the actual text, and a person deciding whether to erase it
    // cannot decide without reading it.
    memory: memory
      ? {
          summary: memory.summary,
          sourceMessages: memory.sourceMessages,
          lastSeenAt: memory.lastSeenAt,
          updatedAt: memory.updatedAt,
        }
      : null,
  });
});

/**
 * Forget what is held about one customer.
 *
 * `forgetContact` has existed since episodic memory shipped, and its own
 * comment says why: "delete what you hold about me" is a request a customer can
 * make, and an answer of "we would have to write some code" is not one. Until
 * this route existed the only caller was a verification script, so the honest
 * answer was still "we would have to run something".
 *
 * It removes the MEMORY, not the person. The conversations stay, because they
 * are the business's own record of what was said and are not this platform's to
 * erase on one operator's click; the remembered summary is the part this
 * platform inferred and holds on its own account.
 */
contactsRoute.delete("/:slug/contacts/:contactId/memory", async (c) => {
  const organization = await findOrganizationBySlug(c.req.param("slug"));
  if (!organization) return c.json({ error: "Organization not found" }, 404);
  // Erasing is an admin's act, like the exports: staff are told "Not found".
  if ((c.get("scope") as { role?: string } | undefined)?.role !== "operator") {
    return c.json({ error: "Not found" }, 404);
  }

  const contactId = c.req.param("contactId");
  const entitled = await contactBelongsToBusiness(organization.id, contactId);
  if (!entitled) return c.json({ error: "Customer not found" }, 404);

  const forgotten = await withServingTenant(organization.id, () =>
    forgetContact(organization.id, contactId)
  );

  // Logged as an act, because it is one and it is irreversible. The contact id
  // only -- the summary being erased is the sensitive part and putting it in a
  // log would defeat the request that prompted this.
  logger.info(
    { organizationId: organization.id, contactId, hadMemory: forgotten },
    "A customer's remembered summary was erased"
  );

  // `false` means there was nothing held, which is not a failure and must not
  // read as one: "we hold nothing about them" is the state the caller asked
  // for, however it was reached.
  return c.json({ ok: true, hadMemory: forgotten });
});

/**
 * Getting the business's own data out.
 *
 * ============================================================
 * WHY THIS EXISTS AT ALL
 * ============================================================
 *
 * There was no export anywhere in this product. The only download it offered
 * was a QR code. A business could ask this platform to FORGET a customer --
 * as of today -- and could not obtain a single row of its own records.
 *
 * That is table stakes for a CRM, and it is also the sibling of the erase
 * button: "delete what you hold about me" and "give me what you hold about
 * me" are one request asked two ways, and this platform could answer the
 * first from a screen and the second not at all.
 *
 * ============================================================
 * WHAT AN EXPORT MUST NOT CONTAIN
 * ============================================================
 *
 * Another firm's customers. Two competing law firms answer on this number, so
 * every query here is scoped through the same predicate the screens use --
 * the egress policy is the architecture, not a setting.
 */
contactsRoute.get("/:slug/export/customers.csv", async (c) => {
  // The whole customer base leaves with an export: the admin's to take. 404,
  // not 403 — this route never answers 403 (see the import's note).
  if ((c.get("scope") as { role?: string } | undefined)?.role !== "operator") {
    return c.json({ error: "Not found" }, 404);
  }
  const organization = await findOrganizationBySlug(c.req.param("slug"));
  if (!organization) return c.json({ error: "Organization not found" }, 404);

  const rows = await exportContacts(organization.id);
  const headers = rows[0] ? Object.keys(rows[0]) : ["phone", "name"];
  const csv = toCsv(headers, rows.map((row) => headers.map((h) => row[h])));

  logger.info(
    { organizationId: organization.id, rows: rows.length },
    "A business exported its customer list"
  );
  return csvResponse(c, csv, csvFilename(organization.slug, "customers", new Date()));
});

contactsRoute.get("/:slug/export/messages.csv", async (c) => {
  // The whole customer base leaves with an export: the admin's to take. 404,
  // not 403 — this route never answers 403 (see the import's note).
  if ((c.get("scope") as { role?: string } | undefined)?.role !== "operator") {
    return c.json({ error: "Not found" }, 404);
  }
  const organization = await findOrganizationBySlug(c.req.param("slug"));
  if (!organization) return c.json({ error: "Organization not found" }, 404);

  const { rows, truncated } = await exportMessages(organization.id);
  const headers = ["conversation_id", "phone", "name", "sent_at", "direction", "sender_type", "body"];
  const csv = toCsv(headers, rows.map((row) => headers.map((h) => row[h])));

  // SAID IN A HEADER, not swallowed. A truncated record that looks complete
  // is worse than no record: somebody would reconcile against it and find a
  // gap they could not explain.
  const response = csvResponse(c, csv, csvFilename(organization.slug, "messages", new Date()));
  if (truncated) response.headers.set("x-export-truncated", "true");
  return response;
});

/**
 * Everything held about ONE person, as JSON.
 *
 * The answer to a subject access request, and the reason it is JSON rather
 * than CSV: it is a nested record -- a person, their assessments, their
 * conversations and every message in them -- and flattening that into a grid
 * would lose the shape somebody asked to see.
 *
 * Unlike the bulk export this DOES carry the remembered summary, because the
 * subject of that summary is the one person entitled to read it.
 */
contactsRoute.get("/:slug/contacts/:contactId/export.json", async (c) => {
  // The whole customer base leaves with an export: the admin's to take. 404,
  // not 403 — this route never answers 403 (see the import's note).
  if ((c.get("scope") as { role?: string } | undefined)?.role !== "operator") {
    return c.json({ error: "Not found" }, 404);
  }
  const organization = await findOrganizationBySlug(c.req.param("slug"));
  if (!organization) return c.json({ error: "Organization not found" }, 404);

  const contactId = c.req.param("contactId");
  const record = await exportContactRecord(organization.id, contactId);
  if (!record) return c.json({ error: "Customer not found" }, 404);

  const memory = await getContactMemory(organization.id, contactId);
  const body = {
    ...record,
    remembered: memory ? { summary: memory.summary, updatedAt: memory.updatedAt } : null,
    exportedAt: new Date().toISOString(),
    exportedBy: organization.slug,
  };

  logger.info(
    { organizationId: organization.id, contactId },
    "A customer's full record was exported"
  );

  c.header("content-type", "application/json; charset=utf-8");
  c.header(
    "content-disposition",
    `attachment; filename="${organization.slug}-customer-${contactId.slice(0, 8)}.json"`
  );
  return c.body(JSON.stringify(body, null, 2));
});
