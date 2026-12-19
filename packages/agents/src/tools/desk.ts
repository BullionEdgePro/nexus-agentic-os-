import {
  fileStatusForContact,
  findOrganizationById,
  listServices,
  openFile,
  organizationIdsForSlugs,
  withServingTenant,
} from "@nexus/db";
import {
  businessForLane,
  deskFamily,
  formatFee,
  isLawyerLane,
  LANES,
  type ClientFileStatus,
  type DeskService,
  type LaneId,
} from "@nexus/shared";
import type { ToolDefinition } from "../types.js";
import { defaultToolRegistry } from "./registry.js";
import { QUOTE_EXACTLY } from "./knowledge.js";

/**
 * The client desk's AI tools (1 Dec 2026), for the two JurisPrime businesses:
 * quote a service from the services list, open a client's file on the lane
 * they need, and tell a client where their own file is.
 *
 * WHAT THE AI MAY DO. Open a file, at the lane's first step, and read what a
 * client may be told. It never moves a file, never sees `other_party` or
 * `notes` back, and never gives a figure for a legal fee: the data layer
 * (`fileStatusForContact`) already leaves a legal file's quote out, and
 * nothing here adds one back.
 *
 * FAILS SOFT, as the booking tools do: a broken read returns a structured
 * "could not check" the model can act on honestly, never a thrown string.
 *
 * Spec: docs/superpowers/specs/2026-12-01-jurisprime-client-desk-design.md
 */

/**
 * The tools whose output a reply may be grounded in. The reply checker
 * (apps/api/src/queue/processor.ts) shows the judge what these returned, so a
 * fee read from the services list is not scored as one the agent made up.
 * Retrieval health (`retrievalOutcome`) stays search_knowledge's alone.
 */
export const GROUNDING_TOOLS: readonly string[] = ["search_knowledge", "look_up_service", "my_file_status"];

const MAX_SERVICES = 5;
const LANE_IDS = Object.keys(LANES) as LaneId[];
const STOP_WORDS = new Set(["the", "and", "for", "with", "from", "what", "how", "much", "does", "your", "you"]);

const LAWYER_SETS = "A lawyer sets this fee after reviewing the matter. Never give a figure.";
const STAFF_CONFIRMS = "A colleague confirms this fee. Never give a figure.";

function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w))
    // A plural asks for the same thing: "visas" finds "Visa".
    .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w));
}

function laneOf(value: unknown): LaneId | null {
  return typeof value === "string" && (LANE_IDS as string[]).includes(value) ? (value as LaneId) : null;
}

function feeNote(service: DeskService): string | null {
  if (isLawyerLane(service.lane) || service.feeKind === "lawyer_sets") return LAWYER_SETS;
  if (service.feeKind === "staff_confirms") return STAFF_CONFIRMS;
  return null;
}

export const lookUpServiceTool: ToolDefinition = {
  name: "look_up_service",
  description:
    "Look up this business's services: the listed fee, the documents needed and the usual turnaround. " +
    "Quote only what is returned. For legal matters never give a fee, opinion or outcome.",
  inputSchema: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description: "The service the customer is asking about, in English (the services list is in English), even when they wrote in another language.",
      },
      lane: {
        type: "string",
        enum: LANE_IDS,
        description: "Optional: only services on this lane (legal, setup, visa or attestation).",
      },
    },
    required: ["query"],
  },
  handler: async (input, ctx) => {
    const wanted = new Set(words(String(input.query ?? "")));
    const lane = laneOf(input.lane);
    try {
      const all = await withServingTenant(ctx.organizationId, () =>
        listServices(ctx.organizationId, { activeOnly: true })
      );
      const matches = all
        .filter((service) => !lane || service.lane === lane)
        .map((service, index) => ({
          service,
          index,
          score: new Set(words(service.name).filter((w) => wanted.has(w))).size,
        }))
        .filter((m) => m.score > 0)
        // Most words in common first; the business's own order breaks a tie.
        .sort((a, b) => b.score - a.score || a.index - b.index)
        .slice(0, MAX_SERVICES)
        .map(({ service }) => ({
          name: service.name,
          lane: service.lane,
          // Defence in depth: a legal fee is never a figure, whatever the row says.
          fee: isLawyerLane(service.lane) ? null : formatFee(service),
          feeNote: feeNote(service),
          documents: service.documents,
          turnaroundDays: service.turnaroundDays,
        }));
      return { found: matches.length > 0, services: matches, constraints: QUOTE_EXACTLY };
    } catch (err) {
      console.error(
        `look_up_service failed for organization ${ctx.organizationId}:`,
        err instanceof Error ? err.message : String(err)
      );
      return {
        found: false,
        services: [],
        note: "The services list could not be checked just now. Give no fee or document list; a colleague can confirm.",
      };
    }
  },
};

/** The name a business goes by, for a handover note; its slug when it cannot be read. */
async function businessName(organizationId: string | null, slug: string): Promise<string> {
  if (!organizationId) return slug;
  const organization = await findOrganizationById(organizationId).catch(() => null);
  return organization?.name || slug;
}

export const openClientFileTool: ToolDefinition = {
  name: "open_client_file",
  description:
    "Open a client file once you know which service lane the customer needs. Call it once; it returns " +
    "the existing file if one is open. For legal enquiries pass the other party's name for the conflict " +
    "check. Never tell the customer about internal steps.",
  inputSchema: {
    type: "object",
    properties: {
      lane: {
        type: "string",
        enum: LANE_IDS,
        description: "legal, setup, visa or attestation.",
      },
      summary: { type: "string", description: "What the customer needs, in a sentence, for the staff who pick it up." },
      other_party: {
        type: "string",
        description: "Legal enquiries only: the name of the person or company on the other side.",
      },
    },
    required: ["lane", "summary"],
  },
  handler: async (input, ctx) => {
    if (!ctx.contactId) return { opened: false, note: "No customer on this conversation." };
    const lane = laneOf(input.lane);
    const target = lane ? businessForLane(ctx.businessSlug, lane) : null;
    if (!lane || !target) return { opened: false, note: "This business does not handle that." };

    const sister = target !== ctx.businessSlug;
    let targetId: string | null = sister ? null : ctx.organizationId;
    // Rule 1 (1 Dec 2026): the sister business opens a file only for a client it
    // already serves. Otherwise a person takes it over; the AI never makes the
    // sister business serve anyone.
    const handOver = async () => ({
      opened: false,
      note: `Hand this to a colleague: the client needs ${LANES[lane].name}, which ${await businessName(targetId, target)} handles.`,
    });

    try {
      if (sister) {
        targetId = (await organizationIdsForSlugs([target]))[0]?.id ?? null;
        if (!targetId) return await handOver();
      }
      const orgId = targetId!;
      const result = await withServingTenant(orgId, () =>
        openFile(
          orgId,
          { ai: true },
          {
            contactId: ctx.contactId!,
            lane,
            summary: typeof input.summary === "string" ? input.summary : null,
            otherParty: typeof input.other_party === "string" ? input.other_party : null,
          }
        )
      );
      if ("refused" in result) {
        if (sister) return await handOver();
        return {
          opened: false,
          note: "The file could not be opened just now. Do not tell the customer a file is open; a colleague can follow up.",
        };
      }
      // Only what the agent needs: never the file itself, which carries the
      // other party and the staff's notes.
      return {
        opened: true,
        existing: result.existing,
        step: LANES[lane].steps.find((s) => s.id === result.file.step)?.name ?? LANES[lane].steps[0].name,
      };
    } catch (err) {
      console.error(
        `open_client_file failed for organization ${targetId ?? target}:`,
        err instanceof Error ? err.message : String(err)
      );
      if (sister) return await handOver();
      return {
        opened: false,
        note: "The file could not be opened just now. Do not tell the customer a file is open; a colleague can follow up.",
      };
    }
  },
};

export const myFileStatusTool: ToolDefinition = {
  name: "my_file_status",
  description:
    "Check this customer's own open files: the step in plain words, documents still missing, and a sent " +
    "quote with its payment link. Use it when they ask about their file, documents or payment.",
  inputSchema: { type: "object", properties: {}, required: [] },
  handler: async (_input, ctx) => {
    if (!ctx.contactId) return { files: [], note: "No customer on this conversation." };
    const contactId = ctx.contactId;

    let files: ClientFileStatus[];
    try {
      const ids = (await organizationIdsForSlugs(deskFamily(ctx.businessSlug))).map((row) => row.id);
      files = await fileStatusForContact(ids, contactId);
    } catch (familyErr) {
      // Rule 2 (1 Dec 2026): the family read switches scope per business, and
      // that switch throws for a business not on this number. The reply must
      // not break over it: this business's own files are still worth telling.
      console.error(
        `my_file_status: the family read failed for organization ${ctx.organizationId}:`,
        familyErr instanceof Error ? familyErr.message : String(familyErr)
      );
      try {
        files = await fileStatusForContact([ctx.organizationId], contactId);
      } catch {
        return { files: [], note: "Could not check the file just now." };
      }
    }
    if (files.length === 0) return { files: [], note: "No open file for this customer." };
    return { files };
  },
};

defaultToolRegistry.register(lookUpServiceTool);
defaultToolRegistry.register(openClientFileTool);
defaultToolRegistry.register(myFileStatusTool);
