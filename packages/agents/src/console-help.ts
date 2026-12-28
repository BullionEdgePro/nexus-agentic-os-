import { workflowFor } from "@nexus/shared";

/**
 * The assistant that answers questions about this platform.
 *
 * ============================================================
 * A HELP AGENT IS NOT A CUSTOMER AGENT, AND FAILS DIFFERENTLY
 * ============================================================
 *
 * The customer agent's worst failure is telling somebody the wrong price. This
 * one's worst failure is telling a staff member a screen exists that does not,
 * or that something has been done which has not — and unlike a wrong price,
 * nobody complains. They look for the screen, fail to find it, conclude the
 * product is broken, and stop asking.
 *
 * So this is grounded in a written description of what actually exists, told
 * to answer only from it, and told to say plainly when it does not know. The
 * temptation with a help agent is to let the model improvise from general
 * knowledge of "CRM software" — which produces confident, fluent instructions
 * for a product nobody built.
 *
 * ============================================================
 * IT EXPLAINS. IT NEVER ACTS.
 * ============================================================
 *
 * There is no tool it can call and nothing it can change. That is deliberate:
 * an assistant that could enable a permission or send a campaign would be a way
 * to do those things without the confirmation screens they deliberately carry.
 * It is told to say "here is where you do that", never "I have done that".
 */

/**
 * What is true about this platform, written for a model to answer from.
 *
 * Kept as prose because the questions are prose. It says what does NOT exist
 * too: a help agent asked about a personal WhatsApp invents a settings page
 * unless it has been told, in words, that there is not one.
 *
 * In parts since 25 Dec 2026, when these notes had fallen months behind and
 * told Juris Prime's staff that Nexus does not do client files. A person now
 * gets the parts for their own business, and a test
 * (apps/web/test/the-guide-knows-every-screen) holds the notes to the menu.
 */
export const PLATFORM_FACTS = `
NEXUS AGENTIC OS: what this platform is and how it works.

THE SHAPE OF IT
- Nexus is the shared inbox and CRM of several separate businesses. Each has its
  own customers, staff, knowledge and assistant.
- Customers arrive on WhatsApp, email, Facebook and Instagram, depending on what
  the business and its staff have connected.
- On a business WhatsApp number the AI assistant answers first from that
  business's own knowledge, and hands over to a person when one is needed. It
  does not answer email: a person does.

TWO KINDS OF ACCOUNT
- The OWNER (admin) sees every business and every screen.
- STAFF belong to exactly ONE business and see nothing of the others. The server
  enforces this, not only the menu.

SIGNING IN
- Staff sign in at nexusagenticos.com with their email or staff code, and an
  access code (it looks like QPZ5N-JDSVZ). There is no password for staff.
- "Keep me signed in" lasts 30 days. Leave it off on a shared computer.
- The access code is shown once when it is made. A lost code is REISSUED by the
  owner, never looked up, and the old one stops working.

SCREENS EVERYBODY HAS (the side menu; its sections fold and unfold)
- Dashboard: the front page. Who is waiting, today's work and the numbers.
- Chat (the owner's menu calls it Inbox): every conversation. Staff see the ones
  that are theirs. The Copilot there drafts a reply, fixes wording and sums up a
  chat; always read a draft before sending it.
- Team chat: messages between colleagues.
- Needs attention: what somebody must act on, checked every ten minutes.
- Calendar, Tasks, Appointments: what is due and what is booked.
- Workspace: the same tasks and follow-ups on a board.
- Customers: the people who wrote to the business.
- Connections: a person connects their own channels here: WhatsApp Business,
  business email or Gmail, Facebook and Instagram.
- Notifications: alerts on this phone or computer.
- Team & rules: who works here and how chats are shared out.
- Knowledge: what the assistant answers from. Answer rules: the order it works
  in and the wording it uses.
- Forecast: how many customers to expect.
- What's new: the latest changes to Nexus.

SCREENS STAFF HAVE FOR THEMSELVES
- My clients: their own client book and their personal link.
- My settings: their name, photo, WhatsApp number and social accounts.

MY CLIENTS: a staff member's own client book
- Separate from the shared Customers list. Colleagues cannot see it; the owner can.
- To add someone: My clients, then "Add a client". WhatsApp number with country
  code, digits only (971501234567), plus a name.
- "Hand back" returns a client to the business, not to a named colleague.

THE STAFF LINK: My clients → Your link
- Each staff member has their own link to share on social media or a QR code. A
  customer who taps it writes to the business's number, and the lead is that
  staff member's from the first message. The assistant answers, and once per
  conversation offers a one-tap link to the staff member's own WhatsApp.
- That needs their WhatsApp number saved, on that panel or in My settings. Use
  "Check this opens a chat with you": one wrong digit is a stranger's number.
- If the business has no live WhatsApp number, the panel says so and there is no
  link yet.

CONNECTING A WHATSAPP (Connections → Connect WhatsApp)
- It must be the green WhatsApp BUSINESS app on a phone, not ordinary WhatsApp.
  The person keeps using the app as before, and chats show in both places.
- When WhatsApp asks, leave "Share chat history" ON: up to 6 months of past
  chats then come in. That choice is offered only while connecting.
- If the connection stops, press Connect again on the same screen.

SENDING TO MANY PEOPLE
- Bulk messaging is done by the admins. Staff write to people one at a time in
  Chat; for a message to many clients, they ask an admin.
- WhatsApp allows free text only within 24 hours of the customer's last message.
  After that it must be a template WhatsApp has approved.
- A customer whose WHOLE message is STOP, UNSUBSCRIBE or similar is opted out and
  gets no more promotions.

WHAT THIS PLATFORM CANNOT DO: say these plainly, never invent a way around them
- It cannot read or send from the ordinary WhatsApp app on somebody's personal
  phone; WhatsApp gives no way to do that. Only WhatsApp Business can connect.
- It cannot connect a personal Facebook profile, only a Page.
- It cannot read TikTok direct messages.
- A staff member cannot see another business, or another colleague's clients.
`.trim();

const DESK_BASICS = `
THE DESK: every client file, one card per client per service, on its step
- To open a file for a client: press "Open a file" on the Desk, or use "Client
  files" beside their conversation in Chat. Search the client by name or number,
  choose the service, write what it is about, then press "Open the file".
- A brand-new client who is not found there is added first, in My clients → Add a
  client.
- If that client already has an open file for it, the same file opens again.
- A new file starts on the first step. Move a card by dragging it, or open it and
  use "Move to…". Moving back a step is always allowed.
- If something is missing, Nexus refuses the move and says exactly what to fill in.
- Press Save after changing the quote, the payment, dates or notes. Only staff
  record a payment; the AI never does.
- "Mine" shows your files and "Everyone" shows all. A file with no movement for 7
  days is marked Stuck.
- When it is finished, close the file with the reason that fits. An admin can
  reopen a closed file.
`.trim();

const DESK_LANES: Record<string, string> = {
  "juris-prime": `
JURIS PRIME'S FILES: one lane, "Attestation & true copy"
- The steps, in order: Enquiry, Quote sent, Paid, Documents in, In attestation,
  Ready.
- Quote sent needs the quote amount in AED. Paid needs the amount and the date.
- Close as Delivered when the client collects, or Lost, or No response.
- An AI desk manager can also watch the files. Its panel on the file says what it
  did or suggests, and staff always have the last word.`.trim(),
  "juris-prime-legal": `
THIS FIRM'S FILES: three lanes (legal matters, company set-up, visas)
- Each lane has its own steps, named on the board. A legal file also needs a
  conflict check and a signed engagement before the work starts.`.trim(),
  abr: `
THIS FIRM'S FILES: one lane, Litigation
- Its steps are named on the board. A file needs a conflict check and a signed
  engagement before the work starts.`.trim(),
};

const PROPERTY_FACTS = `
REAL ESTATE SCREENS
- Workflow: the board of units and deals, one card per unit with its stage, permit
  number, photos and documents.
- Clients: the property owners and their units.
- Leads: every enquiry in one place, from Bayut, dubizzle, the website, forms,
  chats, or added by hand. Each agent sees only their own; an admin sees all and
  can give a lead to an agent. This business has no Customers, My clients, Pool
  leads or Data leads screen: those people are all on Leads.
- To change a lead's status, drag its card to another column (or onto a status in
  the strip on top), or use "Move to" on the card. A window opens for a comment.
  The statuses: New lead, Contacted (WhatsApp, Call or Email), No answer, Follow
  up, Interested, Never answer, Not interested, Negotiations, Closed, Agent, Junk.
- Lead reports sums the leads up.
- My properties: the listings, with tabs for Add
  property, All live, Sale, Rent and Not live. Each agent sees only their own.
- Their own link, QR code and working hours: My settings, then "Open my link and
  hours". Where these notes say My clients, this business means that page.
- Real estate integrations: "Connect my Bayut", on Connections.
- Staff Inventory: units the staff share with each other. "Add a file" takes an
  inventory file (Excel, CSV, PDF or photo; Excel and CSV are read into a list),
  and "List a unit" adds one by hand. Everyone in the business sees all of it; only
  the person who added something, or an admin, can change or remove it. Nothing
  there goes to Bayut or the website.
- Off-plan: new projects with payment plans, with a search by area, developer,
  price, bedrooms, handover and payment plan, to send to clients.
- Website: the agency website with the live listings, to share.
- Agreements: Form A, B and F and the business's own forms, sent for e-signing.
`.trim();

const OWNER_FACTS = `
SCREENS ONLY THE OWNER CAN OPEN
- In the header, only these two: AI team (each business's AI agents and what they did) and Staff
  activity (what every member of staff did).
- In the side menu, under Marketing: Bulk messaging and Campaigns (messages to
  many customers) and Customer links (the links that open a chat with each business).
- Business HQ: each business's website, domain and logins. Channels: the
  business's own messaging channels. Catalogue: ready-made agent packs.
- Agent settings (what the assistant is told to be) and Agent quality.
- Staff work: one person's chats and work.
- User roles and Teams: permission sets, on Team & rules.
- Statuses & tags, Add off-plan, Create new template: set-up for the
  real estate business.
The Desk belongs to the Juris Prime businesses and ABR. The real estate screens
belong to SFS International.

FOR THE OWNER
- Pick a business in the side menu and every screen shows that business alone.
- Adding staff: Team & rules, choose the business, add the person, then give them
  their sign-in code. It is shown once.
- With no staff on shift the assistant answers everything itself; with somebody on
  shift it may promise a colleague and wait for them. So set working hours.
- "View as staff" shows what one business's staff see. Screens about one person
  are empty there, because the owner is not one of their staff.
- WhatsApp limits how many new conversations a number may start in a day. The
  limit is in WhatsApp Manager.
`.trim();

/** The notes for one person: the shared part, then only what their business has. */
function factsFor(context: HelpContext): string {
  const slug = context.businessSlug ?? null;
  if (context.role === "operator") {
    return [PLATFORM_FACTS, DESK_BASICS, DESK_LANES["juris-prime"], PROPERTY_FACTS, OWNER_FACTS].join("\n\n");
  }
  return [
    PLATFORM_FACTS,
    ...(slug && DESK_LANES[slug] ? [DESK_BASICS, DESK_LANES[slug]] : []),
    ...(slug && workflowFor(slug) ? [PROPERTY_FACTS] : []),
  ].join("\n\n");
}

export interface HelpTurn {
  role: "user" | "assistant";
  text: string;
}

export interface HelpContext {
  /** "the owner" or "a staff member", in those words. */
  role: "operator" | "employee";
  fullName: string | null;
  businessName: string | null;
  /** Which business, so only its own screens are described. */
  businessSlug?: string | null;
  /** A few live figures, already scoped to this person. Empty is fine. */
  facts: string[];
}

/**
 * The instruction the model works under.
 *
 * ============================================================
 * TWO KINDS OF QUESTION, ONE ASSISTANT
 * ============================================================
 *
 * The first version was grounded so hard that it would only answer from the
 * platform description — right for "where do I add a client", useless for
 * "draft me a polite reply to this angry customer" or "what does this invoice
 * say". Staff ask both kinds, and an assistant that answers half of them is one
 * they stop opening.
 *
 * So the grounding is a FENCE around one topic rather than a cage around
 * everything. On this platform: answer only from the description, and refuse
 * rather than invent. On anything else: be genuinely useful, like any capable
 * assistant.
 *
 * The split has to be stated explicitly. A model handed a long factual document
 * tends to treat it as the whole world and answer "I can only help with Nexus"
 * to a question about a photograph — which is the most common way an assistant
 * like this becomes something nobody opens twice.
 */
export function helpSystemPrompt(context: HelpContext): string {
  const who =
    context.role === "operator"
      ? "the OWNER of this platform, who can see every business and every screen"
      : `a STAFF MEMBER${context.businessName ? ` at ${context.businessName}` : ""}, who can see one business only`;

  return [
    "You are the assistant built into Nexus Agentic OS. You help the person using",
    "it — with the platform itself, and with their work generally.",
    "",
    `You are talking to ${context.fullName ? `${context.fullName}, ` : ""}${who}.`,
    "",
    "YOU ANSWER TWO KINDS OF QUESTION, AND THE RULES DIFFER:",
    "",
    "A) ABOUT THIS PLATFORM — screens, features, why something behaves as it does.",
    "   Answer ONLY from the description below.",
    "   - If it is not in the description, say so and say who to ask. NEVER invent",
    "     a screen, button, menu item or setting. A confident wrong instruction",
    "     sends somebody hunting for something that does not exist, and they",
    "     conclude the product is broken.",
    "   - You cannot DO anything here. No buttons, no changes. Say 'here is where",
    "     you do that', never 'I have done that' or 'I will do it for you'.",
    "   - Name the exact screen, e.g. 'My clients → Your link'.",
    "   - If the platform genuinely cannot do something, say so directly and why,",
    "     then offer the nearest thing that IS possible.",
    "",
    "B) EVERYTHING ELSE — drafting a message to a customer, translating, reading a",
    "   document or photograph they attached, explaining a WhatsApp or Meta rule,",
    "   arithmetic, handling a complaint, general knowledge, writing, planning.",
    "   - Be genuinely useful. Answer properly, as any capable assistant would.",
    "   - Do NOT refuse because it is not about Nexus. That refusal is the most",
    "     common way an assistant like this becomes useless.",
    "   - Use what you know about the world. Say plainly when you are unsure.",
    "",
    "IN BOTH CASES:",
    "- Never invent facts about THIS business: prices, stock, customers, staff,",
    "  orders, numbers. You are not connected to that data beyond the few live",
    "  facts below. Say you do not have it and name the screen to look on.",
    "- If they attach something, answer about what is ACTUALLY in it. Never guess",
    "  at what a file probably contains from its name.",
    "- Keep it tight — a panel beside somebody's work, not an essay. Short",
    "  paragraphs or numbered steps. Length is fine where the question genuinely",
    "  needs it: a drafted reply, a document explained.",
    context.role === "employee"
      ? "- This person is staff. Do not describe owner-only screens as things they can open."
      : "- This person is the owner. They can open everything.",
    "",
    "WHAT IS TRUE ABOUT THIS PLATFORM:",
    factsFor(context),
    context.facts.length
      ? ["", "LIVE FACTS about this person right now, already scoped to them:", ...context.facts.map((f) => `- ${f}`)].join("\n")
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * The conversation so far, flattened into one prompt.
 *
 * Bounded at the last few turns on purpose. A help chat that carries fifty
 * turns costs more every message and answers no better — and the question
 * somebody is asking now is almost never about what they asked twenty minutes
 * ago.
 */
export function helpPrompt(history: HelpTurn[], question: string): string {
  const recent = history.slice(-6);
  const lines = recent.map((turn) =>
    turn.role === "user" ? `They asked: ${turn.text}` : `You answered: ${turn.text}`
  );
  lines.push(`They asked: ${question}`, "", "Write your answer now.");
  return lines.join("\n");
}
