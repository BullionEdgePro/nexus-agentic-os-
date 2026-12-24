import type { ReactNode } from "react";
import { deskFor, workflowFor } from "@nexus/shared";

/**
 * Every place you can go in Nexus, defined exactly once.
 *
 * This list used to live inline in deck-console.tsx, which meant it existed on
 * the front page and nowhere else. Open Follow-ups and the navigation vanished:
 * the only way to reach Operators was to go back to the front page first. Nine
 * screens, one of which had a menu.
 *
 * Now the shell renders this on every signed-in page, so adding a screen means
 * adding one entry here and the whole product knows about it.
 *
 * ORDER IS THE ARGUMENT, not decoration. It runs from what a customer is doing
 * right now, through what the platform noticed on its own, to the material the
 * agents answer from, and finally to reporting. Someone scanning the rail top to
 * bottom is reading the product's own priorities — which is why "Needs
 * attention" sits second and reporting sits last.
 */
export interface NavItem {
  href: string;
  label: string;
  icon: ReactNode;
  /** Operators only. An employee reaching these gets a 403 from the API. */
  operatorOnly?: boolean;
  /**
   * An operatorOnly door the API also opens to a business admin (migration
   * 119), so it is in her menu too (audit 19 Dec 2026, B7).
   */
  businessAdminToo?: boolean;
  /**
   * Staff only — the mirror of operatorOnly, and needed for the same reason.
   * An operator has no employee record, so their own client book is not empty,
   * it does not exist. Offering them the door produces a screen explaining why
   * it is not theirs, which is a worse answer than not offering it.
   */
  staffOnly?: boolean;
  /**
   * Only for staff whose business has a workflow drawn (`workflowFor` in
   * @nexus/shared; today SFS International). Anyone else would open a screen
   * saying there is no workflow, so the door is not offered.
   */
  needsWorkflow?: boolean;
  /**
   * Only for staff whose business keeps a client desk (`deskFor` in
   * @nexus/shared; today the two JurisPrime businesses). Anyone else would open
   * a screen saying there is no desk, so the door is not offered.
   */
  needsDesk?: boolean;
  /**
   * A staffOnly door an admin also gets while a business that has it is picked
   * (the Desk for Juris Prime; the admin's menu follows the business, 19 Dec 2026).
   */
  focusToo?: boolean;
  /**
   * A door that stands in the admin's header instead of the side menu (the AI
   * team, app/ai-team-tab.tsx). Otherwise a door like any other: search finds it.
   */
  inHeader?: boolean;
  /** What staff call the same screen, when it differs (Inbox is "Chat"). */
  staffLabel?: string;
}

const stroke = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.7,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

export const NAV: NavItem[] = [
  {
    href: "/",
    // "Dashboard", as REM and every CRM call it (REM's side menu, 17 Dec 2026).
    label: "Dashboard",
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <rect x="3" y="3" width="8" height="8" rx="1.5" />
        <rect x="13" y="3" width="8" height="5" rx="1.5" />
        <rect x="13" y="10" width="8" height="11" rx="1.5" />
        <rect x="3" y="13" width="8" height="8" rx="1.5" />
      </svg>
    ),
  },
  {
    // Each business's own AI agents and what they did (24 Dec 2026), for an admin
    // account only. Its door is the tab in the header, as the owner asked: "put
    // ai team tab on the header not in the side bar".
    href: "/deck/ai-team",
    label: "AI team",
    operatorOnly: true,
    inHeader: true,
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <ellipse cx="12" cy="17.4" rx="8.6" ry="3.2" />
        <path d="M6.4 16.4V9.2M12 14V4.4M17.6 16.4v-4.8" />
        <path d="M12 17.4h.01" strokeWidth="2.6" />
      </svg>
    ),
  },
  {
    // Everything every member of staff did (24 Dec 2026), for the admin account:
    // the tab beside the AI team's (app/staff-tab.tsx). One person's chats are
    // still read on Staff work.
    href: "/deck/staff-activity",
    label: "Staff activity",
    operatorOnly: true,
    inHeader: true,
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M2.5 13.5h4l2-6.5 3.4 11 2.6-7.5 1.4 3h2.6" />
        <circle cx="20.4" cy="13.5" r="1.4" />
      </svg>
    ),
  },
  {
    href: "/inbox",
    label: "Inbox",
    // Focus workspace (24 Oct 2026): for staff, the inbox is their queue, named
    // "Chat" since 8 Dec 2026 (the owner: "the ques from staff make the name to chat").
    staffLabel: "Chat",
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4v8Z" />
      </svg>
    ),
  },
  {
    // Staff of one business talking to each other (24 Oct 2026). Both roles:
    // staff talk to their own team, the admin reads every business's.
    href: "/deck/team-chat",
    label: "Team chat",
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M17 9h2a2 2 0 0 1 2 2v8l-3-2h-6a2 2 0 0 1-2-2v-1" />
        <path d="M3 5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7l-4 3V5Z" />
      </svg>
    ),
  },
  {
    href: "/deck/operators",
    label: "Needs attention",
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M12 3.8 21 20H3l9-16.2Z" />
        <path d="M12 10v4.2M12 17.1v.1" />
      </svg>
    ),
  },
  {
    // Beside Follow-ups, not instead of it. The list answers "what is owed to
    // this contact" and the board answers "what is owed today"; they are the
    // same rows and different questions, and replacing one with the other would
    // lose the search, the notes and the create form.
    href: "/deck/board",
    label: "Workspace",
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M3.5 4.5h5v15h-5zM9.5 4.5h5v9h-5zM15.5 4.5h5v12h-5z" />
      </svg>
    ),
  },
  {
    href: "/deck/tasks",
    label: "Tasks",
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M9 5h10M9 12h10M9 19h10" />
        <path d="M3.5 5.2l1.4 1.4L7.6 3.8M3.5 12.2l1.4 1.4 2.7-2.8" />
        <path d="M3.2 18.2h3.6" />
      </svg>
    ),
  },
  {
    href: "/deck/bookings",
    label: "Appointments",
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M3 10h18M8 3v4M16 3v4" />
        <path d="M9.2 14.6l1.6 1.6 3.6-3.6" />
      </svg>
    ),
    // Deliberately NOT operatorOnly. The person who has been booked is the
    // person who needs the diary — /api/bookings narrows an employee to their
    // own business inside the route, exactly as follow-ups does.
  },
  {
    href: "/deck/my-clients",
    label: "My clients",
    // A single person with a card: the book you keep, as against Customers,
    // which is the whole business's list.
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <rect x="3" y="4.5" width="18" height="15" rx="2" />
        <circle cx="9" cy="11" r="2.2" />
        <path d="M5.6 16.4c0-1.7 1.5-2.9 3.4-2.9s3.4 1.2 3.4 2.9M15 10h4M15 13.5h4" />
      </svg>
    ),
    staffOnly: true,
  },
  {
    href: "/deck/bulk",
    label: "Bulk messaging",
    // ADMINS ONLY (30 Oct 2026). Staff used to send to their own book from "My
    // campaigns"; the owner moved all bulk sending to the two admin accounts,
    // who choose the number and the customers. Staff chat one to one.
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M4 10v4a1 1 0 0 0 1 1h2.5L14 19V5L7.5 9H5a1 1 0 0 0-1 1Z" />
        <path d="M17.5 9.5a3.5 3.5 0 0 1 0 5" />
      </svg>
    ),
    operatorOnly: true,
  },
  {
    href: "/deck/connections",
    label: "Connections",
    // A person's own channels in one place — the mailbox, the WhatsApp Business
    // number, the Facebook Page and the Instagram account they answer from. For
    // everyone since 3 Nov 2026: an admin connects like staff, through their
    // seat in the business they pick on the page (migration 108).
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M10 13a4 4 0 0 0 5.7.4l2.3-2.3a4 4 0 0 0-5.7-5.7l-1.3 1.3" />
        <path d="M14 11a4 4 0 0 0-5.7-.4L6 12.9a4 4 0 0 0 5.7 5.7l1.3-1.3" />
      </svg>
    ),
  },
  {
    href: "/deck/my-settings",
    label: "My settings",
    // Your own account — name, photo, WhatsApp number and the socials your link
    // points to. Staff-only for the same reason My clients is: it edits the
    // person's own employee row, which an operator does not have.
    staffOnly: true,
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <circle cx="12" cy="12" r="3.2" />
        <path d="M12 2.5v2.4M12 19.1v2.4M4.2 7l2.1 1.2M17.7 15.8l2.1 1.2M4.2 17l2.1-1.2M17.7 8.2l2.1-1.2" />
      </svg>
    ),
  },
  {
    href: "/deck/customers",
    label: "Customers",
    // ONE person, where Team is two. The distinction the icons carry is the one
    // this deck was missing entirely until the screen existed: the people you
    // serve, as against the people who serve them.
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <circle cx="12" cy="8" r="3.4" />
        <path d="M5 20c0-3.5 3.1-6 7-6s7 2.5 7 6" />
      </svg>
    ),
  },
  {
    href: "/deck/clients",
    label: "Clients",
    needsWorkflow: true,
    // The property owners (7 Dec 2026, SFS staff CRM piece 3): everyone who owns
    // a unit on the board, with their units' status. A house with a person.
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M3.5 11L10 5.5l6.5 5.5" />
        <path d="M5.5 9.5V19h9V9.5" />
        <circle cx="18" cy="13" r="2.2" />
        <path d="M14.8 20c.3-1.9 1.6-3.1 3.2-3.1s2.9 1.2 3.2 3.1" />
      </svg>
    ),
  },
  {
    href: "/deck/team",
    label: "Team & rules",
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <circle cx="9" cy="8" r="3.1" />
        <path d="M2.5 20c0-3.3 2.9-5.6 6.5-5.6s6.5 2.3 6.5 5.6" />
        <path d="M16.5 5.6a3.1 3.1 0 0 1 0 5.9M18 14.8c2.1.7 3.5 2.5 3.5 5.2" />
      </svg>
    ),
  },
  {
    href: "/deck/agent",
    label: "Agent settings",
    // Beside Knowledge and How we answer, because the three together are what
    // shapes a reply: what it is told to be, what it knows, and what it does in
    // particular situations. Operator-only -- see the route.
    operatorOnly: true,
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <rect x="4" y="6" width="16" height="12" rx="3" />
        <path d="M9 11v1M15 11v1M9.5 15h5" />
      </svg>
    ),
  },
  {
    href: "/deck/knowledge",
    label: "Knowledge",
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H19v15H6.5A2.5 2.5 0 0 0 4 20.5V5.5Z" />
        <path d="M8 7.5h7M8 11h5" />
      </svg>
    ),
  },
  {
    href: "/deck/procedures",
    label: "Answer rules",
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M5 5.5h3M5 12h3M5 18.5h3" />
        <path d="M11.5 5.5H19M11.5 12H19M11.5 18.5H19" />
      </svg>
    ),
    // Sits directly after Knowledge, and the pairing is the argument: knowledge
    // is what the agent answers FROM, this is the order it answers IN. Deliberately
    // NOT operatorOnly, for the same reason Knowledge is not — it is the
    // business's own material, and the person who knows whether "ask which
    // country first" is right is the person who does the job.
  },
  {
    href: "/deck/catalogue",
    label: "Catalogue",
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <rect x="3" y="4" width="7" height="7" rx="1.2" />
        <rect x="14" y="4" width="7" height="7" rx="1.2" />
        <rect x="3" y="15" width="7" height="5" rx="1.2" />
        <path d="M17.5 14.5v6M14.5 17.5h6" />
      </svg>
    ),
    // Third in the material group, after Knowledge and How we answer, because
    // it is where both of those can come from ready-made.
    //
    // Operator-only, and it is the one entry in this group that is. Knowledge
    // and procedures are the business's own material and the person doing the
    // job is trusted with them. Installing a pack changes what every customer
    // of that business is eventually told, and this screen shows all five
    // businesses side by side — an owner's decision on an owner's view.
    // /api/catalog refuses employees, so the rail must not offer it.
    operatorOnly: true,
  },
  {
    href: "/deck/hq",
    label: "Business HQ",
    // Each business's website, domain, hosting, SEO, socials and the vault of
    // logins to all of them (spec 2026-10-14-business-hq-design.md). Admins
    // only: /api/hq is operatorOnly, and the vault holds every password.
    operatorOnly: true,
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M4 21V8l8-5 8 5v13" />
        <path d="M9 21v-6h6v6" />
        <path d="M9 10.5h.01M15 10.5h.01" />
      </svg>
    ),
  },
  {
    href: "/deck/channels",
    label: "Channels",
    // Where the business's messaging channels are connected — WhatsApp, email,
    // SMS, calls, Instagram — and what each still needs to go live. A setup
    // decision for the whole platform, so operator-only, like the marketplace.
    operatorOnly: true,
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M4 6.5h16M4 12h16M4 17.5h10" />
        <circle cx="18.5" cy="17.5" r="2.5" />
      </svg>
    ),
  },
  {
    href: "/deck/notifications",
    label: "Notifications",
    // Each person's own phone alerts (phone push, 4 Nov 2026), so neither flag:
    // staff and admins both turn theirs on here, each with the choices that fit
    // them. Staff also have the same panel in My settings.
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15L6 16Z" />
        <path d="M10 20a2 2 0 0 0 4 0" />
      </svg>
    ),
  },
  {
    href: "/deck/links",
    label: "Customer links",
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M10 13a4 4 0 0 0 5.7.4l3-3a4 4 0 0 0-5.7-5.7l-1.7 1.7" />
        <path d="M14 11a4 4 0 0 0-5.7-.4l-3 3a4 4 0 0 0 5.7 5.7l1.7-1.7" />
      </svg>
    ),
    // /api/links is operatorOnly server side. Without this an employee saw the
    // tab, opened it, and got the error state — the deep links are one set for
    // the whole platform, spanning every business, so there is nothing here
    // scoped to theirs to show even in principle.
    operatorOnly: true,
  },
  {
    href: "/deck/broadcasts",
    label: "Campaigns",
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M3 11l18-8-8 18-2-8-8-2Z" />
      </svg>
    ),
    operatorOnly: true,
  },
  {
    href: "/deck/activity",
    label: "Staff work",
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M3 12h3.5l2.5-6 3.5 13 2.5-7h6" />
      </svg>
    ),
    operatorOnly: true,
  },
  {
    href: "/deck/forecast",
    label: "Forecast",
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M3 16.5l5-5 3.5 3.5L21 6" />
        <path d="M15.5 6H21v5.5" />
        <path d="M3 20.5h18" strokeDasharray="2.5 2.5" />
      </svg>
    ),
    // Reporting, so it sits at the end — but deliberately NOT operatorOnly,
    // unlike the three screens around it. Those hold management information
    // about staff. How many customers are expected on Thursday is the business's
    // own operational information, and the person rostering Thursday is the one
    // who needs it. /api/organizations/:slug/forecast narrows an employee to
    // their own business, exactly as Knowledge and the diary do.
  },
  {
    href: "/deck/workflow",
    label: "Workflow",
    staffOnly: true,
    needsWorkflow: true,
    // The business's own workflow, checked against what Nexus recorded (2 Nov
    // 2026). Every SFS staff member sees the whole team's figures; admins reach
    // it from Business HQ, so the rail item is staff-only, and only for staff
    // whose business has a workflow drawn.
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <rect x="3" y="4" width="6" height="5" rx="1.2" />
        <rect x="15" y="4" width="6" height="5" rx="1.2" />
        <rect x="15" y="15" width="6" height="5" rx="1.2" />
        <path d="M9 6.5h6M18 9v6" />
      </svg>
    ),
  },
  {
    href: "/deck/calendar",
    label: "Calendar",
    // Tasks and appointments by day, week or month, in colour (16 Dec 2026):
    // staff see theirs and the tasks they help on, an admin everyone's.
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <rect x="3.5" y="5" width="17" height="15" rx="2" />
        <path d="M3.5 10h17M8 3v4M16 3v4" />
      </svg>
    ),
  },
  {
    href: "/deck/leads",
    label: "Leads",
    needsWorkflow: true,
    // Leads from lead forms, QR codes, Zapier and Google Ads (16 Dec 2026):
    // each given out by its form's rule; staff see theirs and the ones they may
    // take, an admin all of them and the forms.
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M4 5h16l-6 7v6l-4 2v-8z" />
      </svg>
    ),
  },
  {
    href: "/deck/agreements",
    label: "Agreements",
    needsWorkflow: true,
    // Form A, B and F and the business's own forms, sent from a deal for e-signing (16 Dec 2026).
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M7 3.5h7l4 4v13H7z" />
        <path d="M14 3.5v4h4M9.5 16.5c1.2-1.6 2.2-1.6 3 0s1.8 1.6 3 0" />
      </svg>
    ),
  },
  {
    href: "/deck/bayut",
    label: "Bayut / dubizzle",
    needsWorkflow: true,
    // Every Bayut listing on the board, the switch that brings the account's
    // Bayut listings in, and "Take off Bayut" (5 Dec 2026). Staff use it too,
    // for the listings they list; the switch stays an admin's. Since 8 Dec 2026
    // everyone also sees every listing live on Bayut or dubizzle, colleagues' too.
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M4 11.5L12 5l8 6.5" />
        <path d="M6 10v9.5h12V10" />
        <path d="M10 19.5v-5h4v5" />
      </svg>
    ),
  },
  {
    href: "/deck/off-plan",
    label: "Off-plan",
    needsWorkflow: true,
    // REM-style off-plan projects (16 Dec 2026): the business's own list with
    // payment plans; everyone filters it and sends projects, an admin keeps it.
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M5 20.5V9l7-4.5 7 4.5v11.5" />
        <path d="M9 20.5v-4h6v4M9 11h.01M15 11h.01M12 8.5v0" />
        <path d="M3 20.5h18" />
      </svg>
    ),
  },
  {
    href: "/deck/website",
    label: "Website",
    needsWorkflow: true,
    // The agency website (16 Dec 2026, like REM's): its public link for
    // everyone to share; only an admin switches it on or changes it.
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <circle cx="12" cy="12" r="8.5" />
        <path d="M3.5 12h17M12 3.5c2.5 2.6 3.6 5.4 3.6 8.5s-1.1 5.9-3.6 8.5c-2.5-2.6-3.6-5.4-3.6-8.5s1.1-5.9 3.6-8.5z" />
      </svg>
    ),
  },
  {
    href: "/deck/desk",
    label: "Desk",
    staffOnly: true,
    needsDesk: true,
    // An admin with Juris Prime picked gets it too: /deck/desk opens any desk for an admin.
    focusToo: true,
    // JurisPrime's client files, one card per client per service lane (1 Dec
    // 2026). Staff of a business with a desk only; admins reach every desk from
    // Business HQ's Desk tab, as they reach the Workflow.
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M3 7.5a1.5 1.5 0 0 1 1.5-1.5H9l2 2h8.5A1.5 1.5 0 0 1 21 9.5v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" />
      </svg>
    ),
  },
  {
    href: "/deck/quality",
    label: "Agent quality",
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M4 20V10m6 10V4m6 16v-7m4 7H2" />
      </svg>
    ),
    operatorOnly: true,
  },
  // ---- REM's side menu (17 Dec 2026) ------------------------------------------------
  // Narrower doors into pages that already exist: each opens a view, a tab or a
  // form of its page (lib/menu-links.ts reads the address), so nothing here is a
  // second copy of a screen. A #hash door scrolls to its part of the page.
  {
    href: "/deck/leads?view=pool",
    label: "Pool leads",
    needsWorkflow: true,
    // Live leads nobody has yet: the ones a person may take.
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <circle cx="12" cy="12" r="8.5" />
        <circle cx="9" cy="10.5" r="1.6" />
        <circle cx="15" cy="10.5" r="1.6" />
        <path d="M7.5 15.5c1.2 1.3 2.7 2 4.5 2s3.3-.7 4.5-2" />
      </svg>
    ),
  },
  {
    href: "/deck/leads?view=data",
    label: "Data leads",
    needsWorkflow: true,
    // The past enquiries brought in from each agent's Bayut history.
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <ellipse cx="12" cy="5.5" rx="7" ry="2.6" />
        <path d="M5 5.5v13c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6v-13" />
        <path d="M5 12c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6" />
      </svg>
    ),
  },
  {
    href: "/deck/leads?tab=settings",
    label: "Statuses & tags",
    needsWorkflow: true,
    // The Leads page's Settings tab: statuses, forms and follow-ups. Admins.
    operatorOnly: true,
    businessAdminToo: true,
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M3.5 12.2V4.5a1 1 0 0 1 1-1h7.7l8.3 8.3a1.4 1.4 0 0 1 0 2l-6.7 6.7a1.4 1.4 0 0 1-2 0l-8.3-8.3Z" />
        <circle cx="8.2" cy="8.2" r="1.5" />
      </svg>
    ),
  },
  {
    href: "/deck/bayut?purpose=sale",
    label: "Sale listings",
    needsWorkflow: true,
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M3.5 11 12 4l8.5 7" />
        <path d="M5.5 9.5V20h13V9.5" />
        <path d="M14 12.2c-.4-.7-1.2-1.1-2.1-1.1-1.2 0-2 .6-2 1.5 0 2 4.2 1 4.2 3.1 0 .9-.9 1.6-2.2 1.6-1 0-1.9-.5-2.3-1.2M12 10v1.1M12 17.3v1" />
      </svg>
    ),
  },
  {
    href: "/deck/bayut?purpose=rent",
    label: "Rental listings",
    needsWorkflow: true,
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <circle cx="8" cy="15" r="4.2" />
        <path d="m11 12 8.5-8.5M16.5 6.5l2.2 2.2M14.3 8.7l1.6 1.6" />
      </svg>
    ),
  },
  {
    href: "/deck/workflow?add=unit",
    label: "Create property",
    needsWorkflow: true,
    // Workflow's Add a unit form: the owner, then the unit (SFS staff CRM piece 3).
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M3.5 11 12 4l8.5 7" />
        <path d="M5.5 9.5V20h13V9.5" />
        <path d="M12 11.5v6M9 14.5h6" />
      </svg>
    ),
  },
  {
    href: "/deck/off-plan?new=1",
    label: "Create off-plan project",
    needsWorkflow: true,
    // Who may add a project is the page's answer (canEdit); the door is the admin's.
    operatorOnly: true,
    businessAdminToo: true,
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M4 21V9l5-3v15M9 21V4l7 3v14M16 11h4v10" />
        <path d="M3 21h18" />
        <path d="M19 3.5v4M17 5.5h4" />
      </svg>
    ),
  },
  {
    href: "/deck/agreements?new=1",
    label: "Create new template",
    needsWorkflow: true,
    // Only an admin can change the forms (the Agreements page says so).
    operatorOnly: true,
    businessAdminToo: true,
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M14 3H6.5a1.5 1.5 0 0 0-1.5 1.5v15A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V8l-5-5Z" />
        <path d="M14 3v5h5M12 11v6M9 14h6" />
      </svg>
    ),
  },
  {
    href: "/deck/leads?tab=reports",
    label: "Lead reports",
    needsWorkflow: true,
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M4 20V4M4 20h16" />
        <path d="M8 16v-4M12 16V8M16 16v-6M20 16v-9" />
      </svg>
    ),
  },
  {
    href: "/deck/connections#mb-title",
    label: "Real estate integrations",
    needsWorkflow: true,
    // Connect my Bayut, on Connections: a staff member's own Bayut seat. An
    // admin has none of their own, so the door is staff-only.
    staffOnly: true,
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M9 3v5M15 3v5" />
        <path d="M6.5 8h11v3.5a5.5 5.5 0 0 1-11 0V8Z" />
        <path d="M12 17v4" />
      </svg>
    ),
  },
  {
    href: "/deck/team#tr-sets",
    label: "User roles",
    // The permission sets on Team. Admins.
    operatorOnly: true,
    businessAdminToo: true,
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M12 3 4.5 6v5.5c0 4.5 3.2 8.2 7.5 9.5 4.3-1.3 7.5-5 7.5-9.5V6L12 3Z" />
        <path d="m9 12 2.2 2.2L15.5 10" />
      </svg>
    ),
  },
  {
    href: "/deck/team#tr-teams",
    label: "Teams",
    operatorOnly: true,
    businessAdminToo: true,
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <circle cx="12" cy="7.5" r="2.6" />
        <circle cx="5.5" cy="10" r="2" />
        <circle cx="18.5" cy="10" r="2" />
        <path d="M7.5 19c0-2.6 2-4.5 4.5-4.5s4.5 1.9 4.5 4.5M2 18.5c0-2 1.5-3.4 3.5-3.4M22 18.5c0-2-1.5-3.4-3.5-3.4" />
      </svg>
    ),
  },
  {
    href: "/deck/whats-new",
    label: "What's new",
    // The changelog the menu's foot links to (lib/whats-new.ts).
    icon: (
      <svg viewBox="0 0 24 24" {...stroke}>
        <path d="M12 3.5 13.8 9l5.7 1.5-5.7 1.6L12 17.5l-1.8-5.4-5.7-1.6L10.2 9 12 3.5Z" />
        <path d="M19 16v4M17 18h4" />
      </svg>
    ),
  },
];

/**
 * The rail in named sections, instead of one flat run of nineteen doors.
 *
 * A staff member used to meet every screen at once, ungrouped — daily work,
 * setup and reporting in a single column with no seam between them. The order
 * was already an argument (see the NAV comment); these headings make that
 * argument legible: what you do now, the book you keep, the people, the material
 * that shapes replies, and reporting last.
 *
 * A group is a list of hrefs rather than a field on each item, so the ONE list
 * above stays the single source of truth for what a screen is, and this only
 * says where it sits. An href here that has no NAV entry is ignored; a NAV entry
 * in no group still renders (see RailLinks' fallback), so adding a screen can
 * never make it silently vanish from the rail.
 */
// The group field is `title`, not the nav-item field name — a source test counts
// each nav item's own label property to check every item has one, and a group is
// not an item, so it must not answer to that same property name.
//
// REM'S SECTIONS (17 Dec 2026). The owner sent REM's side menu and asked for the
// same: the day's work at the top with no heading, then Clients management, Real
// estate management, the document builder, reports, and the setup sections last.
// Each role sees the same headings with its own doors under them; an empty
// heading never renders. (Before this the rail read Home / Work / People / Grow /
// AI agent / Insights / Admin / You, after DoubleTick's words.)
export const NAV_GROUPS: { title: string; hrefs: string[] }[] = [
  { title: "Main", hrefs: ["/", "/inbox", "/deck/team-chat", "/deck/operators", "/deck/calendar", "/deck/tasks", "/deck/bookings", "/deck/desk"] },
  {
    title: "Clients management",
    hrefs: ["/deck/workflow", "/deck/board", "/deck/leads", "/deck/leads?view=pool", "/deck/leads?view=data", "/deck/leads?tab=settings", "/deck/my-clients", "/deck/customers", "/deck/clients"],
  },
  {
    title: "Real estate management",
    hrefs: ["/deck/bayut", "/deck/bayut?purpose=sale", "/deck/bayut?purpose=rent", "/deck/workflow?add=unit", "/deck/off-plan", "/deck/off-plan?new=1", "/deck/website"],
  },
  { title: "Document builder", hrefs: ["/deck/agreements", "/deck/agreements?new=1"] },
  { title: "Reports", hrefs: ["/deck/leads?tab=reports", "/deck/activity", "/deck/forecast", "/deck/quality"] },
  { title: "Marketing", hrefs: ["/deck/bulk", "/deck/broadcasts", "/deck/links"] },
  { title: "AI agent", hrefs: ["/deck/agent", "/deck/knowledge", "/deck/procedures", "/deck/catalogue"] },
  { title: "Integrations", hrefs: ["/deck/connections", "/deck/connections#mb-title", "/deck/channels"] },
  { title: "User management", hrefs: ["/deck/team", "/deck/team#tr-sets", "/deck/team#tr-teams"] },
  { title: "Administration", hrefs: ["/deck/hq", "/deck/my-settings", "/deck/notifications", "/deck/whats-new"] },
];

/**
 * The sections that start folded (REM's side menu, 17 Dec 2026; the staff-first
 * "More" of 27 Nov 2026 before it). The day's work -- Main, Clients and Real
 * estate -- is open on arrival; the rest is one tap on its heading away. A
 * person's own open/closed choice per section is kept (sectionStartsOpen).
 */
export const MORE_GROUPS = ["Document builder", "Reports", "Marketing", "AI agent", "Integrations", "User management", "Administration"];

export type RailSection<T> = { title: string; items: T[] };

/**
 * The doors this person may open, in rail order: the dock's list, the phone's
 * Menu and the ⌘K palette, from one place so they can never disagree. Moved here
 * from console-shell.tsx (17 Dec 2026) so it can be tested without the styles.
 */
export function visibleNav(role: "operator" | "employee", mySlug: string | null, businessAdmin = false, picked: string | null = null): NavItem[] {
  const items =
    role === "operator"
      ? picked
        ? // The admin's menu with one business picked (19 Dec 2026): only that
          // business's doors -- real estate where it has a workflow, the Desk
          // where it keeps one. With none picked, the whole menu, as before.
          NAV.filter((item) => !item.staffOnly || (item.focusToo === true && (!item.needsDesk || deskFor(picked) !== null)))
            .filter((item) => !item.needsWorkflow || workflowFor(picked) !== null)
            .filter((item) => !item.needsDesk || deskFor(picked) !== null)
        : NAV.filter((item) => !item.staffOnly)
      : NAV.filter((item) => !item.operatorOnly || (businessAdmin && item.businessAdminToo))
          // Real-estate screens only for staff whose business has a workflow drawn.
          .filter((item) => !item.needsWorkflow || (mySlug !== null && workflowFor(mySlug) !== null))
          // The client desk only for staff whose business keeps one (1 Dec 2026).
          .filter((item) => !item.needsDesk || (mySlug !== null && deskFor(mySlug) !== null));
  return items.map((item) => ({ ...item, label: (role === "employee" && item.staffLabel) || item.label }));
}

/**
 * Whose menu to draw (19 Dec 2026). The owner on "View as staff" for a Juris
 * Prime business -- one that keeps a client desk -- gets that business's staff
 * menu: no real-estate doors, the Desk in, because that is what its staff see.
 * The owner's: "make sure the side bar pannel has no realestate things ...
 * only for juris prime". A preview of any other business keeps the owner's
 * menu, as before, and a staff member has no preview.
 */
export function menuScope(
  role: "operator" | "employee",
  mySlug: string | null,
  previewing: string | null,
): { role: "operator" | "employee"; slug: string | null } {
  if (role === "operator" && previewing && deskFor(previewing) !== null) return { role: "employee", slug: previewing };
  return { role, slug: role === "operator" ? null : mySlug };
}

/** The doors the side menu (and the phone's Menu) may draw: all but the header's own. */
export function sideDoors<T extends { inHeader?: boolean }>(items: T[]): T[] {
  return items.filter((item) => !item.inHeader);
}

/**
 * The visible doors in their sections, split into what starts open (`main`)
 * and what starts folded (`more`). A section with no door drops out; a door
 * no section claims joins `main` under no heading, so a new screen is never
 * lost because nobody filed it here.
 */
export function railSections<T extends { href: string; inHeader?: boolean }>(
  doors: T[],
): { main: RailSection<T>[]; more: RailSection<T>[] } {
  const items = sideDoors(doors);
  const byHref = new Map(items.map((item) => [item.href, item] as const));
  const claimed = new Set<string>();
  const main: RailSection<T>[] = [];
  const more: RailSection<T>[] = [];
  for (const group of NAV_GROUPS) {
    const found = group.hrefs.map((href) => byHref.get(href)).filter((item): item is T => item !== undefined);
    if (found.length === 0) continue;
    found.forEach((item) => claimed.add(item.href));
    (MORE_GROUPS.includes(group.title) ? more : main).push({ title: group.title, items: found });
  }
  const stray = items.filter((item) => !claimed.has(item.href));
  if (stray.length > 0) main.push({ title: "", items: stray });
  return { main, more };
}

/**
 * Whether a section is open: always when it holds the page being shown, else
 * the person's own last choice for it, else open for the day's work and folded
 * for the rest (MORE_GROUPS).
 */
export function sectionStartsOpen(title: string, hrefs: string[], current: string, saved: Record<string, boolean>): boolean {
  if (hrefs.includes(current)) return true;
  if (typeof saved[title] === "boolean") return saved[title];
  return !MORE_GROUPS.includes(title);
}

/** The most doors one person may pin to the top of their menu. */
export const MAX_PINS = 8;

/**
 * The pinned doors kept in this browser (REM's pin on hover, 17 Dec 2026):
 * whatever was stored, read defensively -- only doors this person has today, in
 * order, no repeats, at most MAX_PINS. Storage may hold anything.
 */
export function readPins(raw: string | null, allowed: string[]): string[] {
  let stored: unknown;
  try {
    stored = raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
  if (!Array.isArray(stored)) return [];
  const pins: string[] = [];
  for (const href of stored) {
    if (typeof href === "string" && allowed.includes(href) && !pins.includes(href)) pins.push(href);
  }
  return pins.slice(0, MAX_PINS);
}

/** Pin or unpin one door; a pin past MAX_PINS is refused rather than pushing another out. */
export function togglePin(pins: string[], href: string): string[] {
  if (pins.includes(href)) return pins.filter((p) => p !== href);
  return pins.length >= MAX_PINS ? [...pins] : [...pins, href];
}

/**
 * The colour of a door's tile (REM's side menu, 17 Dec 2026): a soft tint with
 * the icon drawn in its deep shade. Colours step through the palette within a
 * section, as REM's do, so neighbours differ; each door keeps its own colour
 * everywhere (dock, phone Menu, phone tabs). The tints are in console-shell.css.
 */
export const TONES = ["blue", "violet", "teal", "amber", "rose", "green", "indigo", "orange"] as const;
export function toneOf(href: string): string {
  const g = NAV_GROUPS.findIndex((group) => group.hrefs.includes(href));
  if (g < 0) return "other";
  return TONES[(g * 3 + NAV_GROUPS[g].hrefs.indexOf(href)) % TONES.length];
}

/**
 * Which nav entry an address belongs to.
 *
 * The most specific match wins: `/deck/tasks` highlights Tasks rather than the
 * Dashboard ("/" is a prefix of everything), and `/deck/leads?view=pool`
 * highlights Pool leads rather than Leads -- a door with a query wins only when
 * every one of its parameters is in the address. A #hash door (a part of a
 * page) never takes the highlight from its page.
 */
export function activeHref(pathname: string, search = ""): string {
  const asked = new URLSearchParams(search);
  let best: { href: string; score: number } | null = null;
  for (const item of NAV) {
    if (item.href.includes("#")) continue;
    const [path, query] = item.href.split("?");
    const onPath = path === "/" ? pathname === "/" : pathname.startsWith(path);
    if (!onPath) continue;
    let score = path.length;
    if (query) {
      const wanted = [...new URLSearchParams(query)];
      if (!wanted.every(([k, v]) => asked.get(k) === v)) continue;
      score += query.length + 1;
    }
    if (!best || score > best.score) best = { href: item.href, score };
  }
  return best?.href ?? "/";
}
