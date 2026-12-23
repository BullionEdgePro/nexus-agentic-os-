export type LaneId = "legal" | "setup" | "visa" | "attestation" | "litigation";
export type FeeKind = "fixed" | "range" | "lawyer_sets" | "staff_confirms";

export type DeskStep = { id: string; name: string; plain: string };

export type DeskLane = {
  id: LaneId;
  name: string;
  steps: DeskStep[];
  closes: { id: string; name: string }[];
  quoteStep: string | null;
  paidStep: string | null;
  /**
   * A lane a lawyer runs (legal; litigation, 20 Dec 2026): the fee is the
   * lawyer's, never a figure or a quote told to a client, and a file needs its
   * conflict check before `conflictFrom` and the signed engagement and payment
   * before `engagedFrom`. Null on every other lane.
   */
  lawyer: { conflictFrom: string; engagedFrom: string } | null;
};

export type Desk = { slug: string; lanes: DeskLane[] };

export type DeskService = {
  id: string;
  lane: LaneId;
  name: string;
  feeKind: FeeKind;
  feeFromAed: number | null;
  feeToAed: number | null;
  documents: string[];
  turnaroundDays: number | null;
  nextServiceId: string | null;
  active: boolean;
  sort: number;
};

export type DeskFile = {
  id: string;
  contact: { id: string; name: string | null };
  lane: LaneId;
  step: string;
  inStepSince: string;
  service: { id: string; name: string } | null;
  assignee: { id: string; name: string } | null;
  summary: string | null;
  quoteAed: number | null;
  quoteSentAt: string | null;
  paymentLink: string | null;
  paidAed: number | null;
  paidOn: string | null;
  documentsIn: string[];
  documentsRequired: string[];
  otherParty: string | null;
  conflictCheckedAt: string | null;
  conflictCheckedBy: string | null;
  /** What the check found; null until it is decided (migration 139). */
  conflictDecision: "clear" | "conflict" | null;
  /** Why. For the staff and admin screens only, never a client. */
  conflictReason: string | null;
  conflictDecidedByAi: boolean;
  /** An undone AI action keeps the AI off this file until then. */
  aiPausedUntil: string | null;
  /** A person's move, close or reassignment keeps the AI off the step until then. */
  aiHoldUntil: string | null;
  engagementSignedOn: string | null;
  poaIssuedOn: string | null;
  dueOn: string | null;
  notes: string | null;
  openedBy: "ai" | "staff" | "admin";
  closedAt: string | null;
  closedReason: string | null;
  updatedAt: string;
  /** The client's next upcoming booking in this business. */
  nextBookingAt: string | null;
};

export type DeskBoard = {
  lanes: LaneId[];
  files: DeskFile[];
  /** `overdue` is open files past their due date; `dueThisWeek` is today to today + 7. */
  counts: { unpaidQuotes: number; stuck: number; overdue: number; dueThisWeek: number };
};

/** What the AI may tell a client about their file. For a legal file `quote` is always null. */
export type ClientFileStatus = {
  business: string;
  lane: LaneId;
  laneName: string;
  step: string;
  stepPlain: string;
  serviceName: string | null;
  missingDocuments: string[];
  quote: { amountAed: number; link: string | null } | null;
  paid: boolean;
  note: string | null;
};

/**
 * A possible conflict (22 Dec 2026): someone in the JurisPrime family with the
 * other party's name — a client, or the other party on another file. Only what
 * a person needs to check it: never a file's notes or summary.
 */
export type DeskConflictMatch = {
  name: string;
  how: "client" | "other_party";
  /** The business's name. */
  business: string;
  /** Null for a client with no file. */
  lane: LaneId | null;
  laneName: string | null;
  /** The step's name. */
  step: string | null;
  /** The day the file was opened, YYYY-MM-DD. */
  openedOn: string | null;
  closed: boolean;
};

export type DeskConflicts = { otherParty: string | null; matches: DeskConflictMatch[] };

export type FileFacts = Pick<
  DeskFile,
  "lane" | "step" | "quoteAed" | "paidAed" | "paidOn" | "otherParty" | "conflictCheckedAt" | "engagementSignedOn" | "closedAt"
>;
