import { cookies } from "next/headers";
import { verifySession, SESSION_COOKIE } from "@/lib/auth";
import Landing from "./landing";
import { salesContact } from "@/lib/sales-contact";
import DeckConsole from "./deck-console";
import TeamWorkspace from "./deck/team/team-workspace";
import { ConsoleShell } from "./console-shell";
import { MyDay } from "./my-day";
import { BUSINESSES_WITH_DESK, BUSINESSES_WITH_WORKFLOW, type BusinessSlug } from "@nexus/shared";
import { SalesDashboard } from "./dashboard/sales-dashboard";
import { DeskDashboard } from "./dashboard/desk-dashboard";
import { ChatDashboard } from "./dashboard/chat-dashboard";
import "./kit/kit.css";
import "./dashboard/rem-dashboard.css";
import "./dashboard/sales-dashboard.css";

/**
 * nexusagenticos.com — the only front door.
 *
 * There used to be two: a public page here and the command deck at /deck, each
 * opening with its own hero and its own copy of the switchboard plate. Two
 * pages that introduce the same product is one page too many, and keeping them
 * in step meant fixing the same wrong tenant label twice.
 *
 * One URL now, and what it shows depends on who is looking: the pitch and a way
 * in for a visitor, the live console for someone signed in. No redirect either
 * way, so the address bar always reads nexusagenticos.com and a signed-in
 * operator never watches the marketing page flash past on the way to work.
 *
 * Rendered on the server so the decision is made before anything is sent. Doing
 * it client-side would ship the marketing page to an operator and swap it out
 * after hydration, which is a visible flicker and a pointless download.
 */
export const dynamic = "force-dynamic";

export default async function Home() {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = await verifySession(token);

  // The sales number is read here, per request, so it can be set after a
  // deploy with a restart (lib/sales-contact.ts).
  if (!session) return <Landing contact={salesContact(process.env.NEXUS_SALES_WHATSAPP)} />;

  // An employee gets their own workspace, not the operator's console.
  //
  // The deck opens with the cross-tenant metrics overview, which is
  // operator-only server side — an employee landing there would watch it 403
  // and conclude the platform is broken. They came here to see their customers
  // and log what they won on their own phone, so that is what they get.
  if (session.role === "employee" && session.employeeId && session.organizationSlug) {
    // Wrapped in the shell like every other signed-in screen. Without it the
    // employee's own front page was the one place in the product with no
    // navigation at all — they could reach Follow-ups from the inbox but not
    // from the screen they land on.
    return (
      <ConsoleShell
        role="employee"
        me={{ employeeId: session.employeeId, organizationSlug: session.organizationSlug }}
      >
      {/* WHAT NEEDS THEM, BEFORE WHAT THEY CAN ENTER.
          The workspace below is a good screen and was the wrong first one: it
          opens with a form, and a form asks a person for work rather than
          showing them theirs. It keeps its place directly under this. */}
      {/* The simple dashboard first (26 Dec 2026) for the real-estate business; My
          Day follows without its own greeting and agenda, which the dashboard
          now carries. */}
      {BUSINESSES_WITH_WORKFLOW.includes(session.organizationSlug) ? (
        <>
          <div className="sd-home">
            <SalesDashboard slug={session.organizationSlug as BusinessSlug} />
          </div>
          <MyDay compact simple />
        </>
      ) : BUSINESSES_WITH_DESK.includes(session.organizationSlug) ? (
        // Juris Prime's own dashboard, from the Client Desk (19 Dec 2026).
        <>
          <DeskDashboard slug={session.organizationSlug as BusinessSlug} />
          <MyDay compact />
        </>
      ) : (
        // Every other business (Zipicka, ABR): the chat dashboard (19 Dec 2026).
        <>
          <ChatDashboard slug={session.organizationSlug as BusinessSlug} />
          <MyDay compact />
        </>
      )}
      {/* Not for real estate (26 Dec 2026): its people and its "log a lead" form are on Leads. */}
      {BUSINESSES_WITH_WORKFLOW.includes(session.organizationSlug) ? null : (
        <TeamWorkspace
          lockedTo={{
            slug: session.organizationSlug as BusinessSlug,
            employeeId: session.employeeId,
            fullName: session.sub,
          }}
        />
      )}
      </ConsoleShell>
    );
  }

  // The admin's overview, in the same frame as every other screen.
  return (
    <ConsoleShell role="operator" signedInAs={session.sub}>
      <DeckConsole />
    </ConsoleShell>
  );
}
