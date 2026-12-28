/**
 * What changed in Nexus, newest first (17 Dec 2026): the side menu's foot shows
 * the version and links here, as a changelog. The version IS the newest
 * release's date, so the two can never disagree. Add a release at the top.
 */

export type Release = { date: string; title: string; points: string[] };

export const RELEASES: Release[] = [
  {
    date: "2026-12-28",
    title: "An AI WhatsApp number for each business",
    points: [
      "On Channels, an admin can connect a WhatsApp number for a business's AI. Customers who write to it are answered by that business's AI, day and night.",
      "When a person answers a customer from the phone, the AI leaves that customer alone for 24 hours. Answered in the Nexus inbox, the chat is theirs until they switch it back to AI on.",
      "One button pauses the AI on that number. Messages are still kept.",
      "Staff members' own numbers do not change: the AI never answers there.",
    ],
  },
  {
    date: "2026-12-28",
    title: "Staff Inventory, and closing takes it off Bayut",
    points: [
      "New: Staff Inventory, under Real estate management. Add an inventory file (Excel, CSV, PDF or photo) or list a unit by hand, and everyone in the business sees it.",
      "An Excel or CSV file is read into a list you can search. The file itself is kept too, ready to download.",
      "Closing a property (let, sold or withdrawn) now takes it off Bayut and dubizzle by itself, within a few minutes. Keep the card open if the listing should stay on Bayut.",
      "If Bayut does not take it off, the card says why, and Nexus keeps trying.",
      "Changing a listing that came from Bayut (price, title, description, size, beds, baths, furnishing, permit, location or agent) now changes it on Bayut and dubizzle too.",
      "A changed property type no longer blocks other changes: the price, title and photos still reach Bayut.",
      "A listing that was deleted on Bayut can be ticked again and is listed as new.",
    ],
  },
  {
    date: "2026-12-19",
    title: "Photos go in, and permits on every card",
    points: [
      "Upright phone photos are now accepted for the portals, just like wide ones (at least 800 x 600 either way round).",
      "When you add several photos and one cannot go in, the others still go in, and Nexus tells you which photo was left out and why.",
      "iPhone HEIC photos can be added from a computer or an Android phone.",
      "Every unit card on the board shows its permit number, or says No permit yet.",
      "Press Ctrl+F (Cmd+F on a Mac) on the board or the listings pages to jump straight to the search box.",
    ],
  },
  {
    date: "2026-12-17",
    title: "A new side menu, and your Bayut history",
    points: [
      "The side menu is now grouped into sections: Clients, Real estate, Documents, Reports, Marketing, AI agent, Integrations, Users and Administration. Each section folds, and Nexus remembers your choice.",
      "Pin the pages you use most: hover over a page in the menu and press the pin. Pinned pages stay at the top of the menu.",
      "New quick links: Pool leads (leads nobody has yet), Data leads (past Bayut enquiries), Sale and Rental listings, Create property, Lead reports and Statuses & tags.",
      "Past Bayut leads come in: each agent's earlier Bayut enquiries are brought into Nexus under Data leads.",
      "Connect my Bayut: each agent can link their own Bayut account on the Connections page.",
      "Staff can replace a document on a unit or a client with a newer file.",
    ],
  },
  {
    date: "2026-12-16",
    title: "A cleaner look and a real-estate CRM",
    points: [
      "A new dashboard with lead totals, top performers and your goals.",
      "Lead statuses with sub-statuses, hot, warm and cold, and an AED amount on each lead.",
      "Stage limits on the board, scheduled email reports, and email follow-ups for leads.",
      "Teams and permission sets, so team leaders see their team's leads.",
      "Off-plan projects and the agency website with live listings.",
      "Bayut enquiries arrive as leads, and agreements and documents are kept on each unit.",
    ],
  },
  {
    date: "2026-12-14",
    title: "A steadier inbox",
    points: ["The inbox opens on your own business straight away, without asking for another business first."],
  },
  {
    date: "2026-12-11",
    title: "Smoother board and permit checks",
    points: ["Cards glide on the board, and Nexus warns you when two listings share one permit number."],
  },
  {
    date: "2026-12-10",
    title: "Bayut in step with Nexus",
    points: [
      "Search the board, and listings removed on Bayut leave Nexus within two minutes.",
      "Closing a deal no longer takes a listing off Bayut, and a listing can be put back on Bayut.",
    ],
  },
];

/** The version shown in the menu's foot: the newest release's date, as 2026.12.17. */
export const NEXUS_VERSION = RELEASES[0].date.replaceAll("-", ".");
