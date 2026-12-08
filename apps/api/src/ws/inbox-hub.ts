import type { ServerType } from "@hono/node-server";
import { WebSocketServer, WebSocket } from "ws";
import type { InboxSocketEvent } from "@nexus/shared";
import { conversationViewers, sessionHolder } from "@nexus/db";
import { hearsInboxEvent } from "./inbox-audience.js";
import { subscribeToInboxEvents } from "../lib/pubsub.js";
import { subscribeToTeamEvents, type TeamEvent } from "../lib/team-events.js";
import { verifySessionToken, readCookie, SESSION_COOKIE } from "../lib/session.js";
import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";

/**
 * Who is listening, decided from the SESSION (22 Oct 2026).
 *
 * The hub used to trust a client-chosen ?org, and with none it sent every
 * business's messages to whoever was signed in. A staff member is now pinned to
 * their own business and to the conversations that are theirs; only the admin
 * may watch one business (?org) or all of them.
 */
interface Client {
  socket: WebSocket;
  /** Null only for the admin watching every business. */
  organizationSlug: string | null;
  /** Set for a staff member: they receive events for their own conversations only. */
  employeeId: string | null;
  /** The named admin behind an operator session, so their socket can be closed if they are removed. */
  adminId: string | null;
  /** The staff member's business, for the business-admin check (migration 119). */
  organizationId: string | null;
  /**
   * A staff member who is their business's admin (migration 119, 8 Dec 2026)
   * hears every conversation of THEIR business -- organizationSlug still pins
   * them to it. Read from the staff record at connect and on the one-minute
   * re-check below, never from the cookie.
   */
  wholeBusiness: boolean;
  /**
   * Which stream this socket asked for (24 Oct 2026): the inbox at /ws, team
   * chat at /ws/team. Kept apart so a team message never rides the inbox
   * stream, nor a customer's message the team one.
   */
  stream: "inbox" | "team";
}

const WS_PATH = "/ws";
const TEAM_PATH = "/ws/team";

/**
 * Attaches the Unified Inbox WebSocket endpoint to the API's HTTP server and
 * bridges Redis-published inbox events (see lib/pubsub.ts) out to connected
 * browser clients, filtered by the `org` query param each client connects
 * with (?org=zipicka).
 */
export function attachInboxWebSocketServer(httpServer: ServerType): () => void {
  const wss = new WebSocketServer({ noServer: true });
  const clients = new Set<Client>();

  httpServer.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url ?? "", "http://internal");
    if (url.pathname !== WS_PATH && url.pathname !== TEAM_PATH) {
      socket.destroy();
      return;
    }

    // This socket streams live customer messages, so it needs the same
    // authentication as the REST routes. Browsers cannot set headers on a
    // WebSocket handshake, but they DO send cookies — which is exactly the
    // credential the operator session already uses.
    void (async () => {
      const token = readCookie(request.headers.cookie, SESSION_COOKIE);
      const verified = await verifySessionToken(token, env.sessionSecret);
      // A removed person's cookie stops here too (audit, 4 Nov 2026), as on
      // every REST request (require-auth.ts).
      const holder = verified
        ? await sessionHolder({ employeeId: verified.employeeId, adminId: verified.adminId, organizationId: verified.organizationId }).catch(
            () => null
          )
        : null;
      const session = verified && holder?.active ? verified : null;
      if (!session) {
        logger.warn("Rejected unauthenticated WebSocket upgrade on the inbox stream");
        socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      wss.handleUpgrade(request, socket, head, (ws) => {
        const stream = url.pathname === TEAM_PATH ? "team" : "inbox";
        const client: Client =
          session.role === "operator"
            ? {
                socket: ws,
                organizationSlug: url.searchParams.get("org"),
                employeeId: null,
                adminId: session.adminId ?? null,
                organizationId: null,
                wholeBusiness: false,
                stream,
              }
            : {
                socket: ws,
                organizationSlug: session.organizationSlug ?? "",
                employeeId: session.employeeId ?? "",
                adminId: null,
                organizationId: session.organizationId ?? null,
                wholeBusiness: holder?.businessAdmin === true,
                stream,
              };
        clients.add(client);
        ws.on("close", () => clients.delete(client));
        ws.on("error", () => clients.delete(client));
      });
    })();
  });

  const unsubscribe = subscribeToInboxEvents((event: InboxSocketEvent) => {
    void (async () => {
      const payload = JSON.stringify(event);
      // A business admin is a candidate whatever the label: the event carries the
      // slug of the number's OWNER, and the business serving the chat decides
      // (inbox-audience.ts).
      const listening = [...clients].filter(
        (client) =>
          client.stream !== "team" &&
          (!client.organizationSlug || client.organizationSlug === event.organizationSlug || client.wholeBusiness)
      );
      // Asked once per event, and only when a staff member is listening.
      const viewers = listening.some((client) => client.employeeId)
        ? await conversationViewers(event.conversationId).catch(() => null)
        : null;
      for (const client of listening) {
        if (!hearsInboxEvent(client, event, viewers)) continue;
        if (client.socket.readyState === WebSocket.OPEN) client.socket.send(payload);
      }
    })();
  });

  // TEAM CHAT. A staff socket hears its own business's room and the direct
  // chats it is one of the two people in; the admin hears every business, or
  // the one named with ?org.
  const unsubscribeTeam = subscribeToTeamEvents((event: TeamEvent) => {
    const payload = JSON.stringify(event);
    for (const client of clients) {
      if (client.stream !== "inbox" && hearsTeamEvent(client, event) && client.socket.readyState === WebSocket.OPEN) {
        client.socket.send(payload);
      }
    }
  });

  // A removed person's open stream is closed within a minute (review, 4 Nov
  // 2026). The check at upgrade alone left an open tab receiving customer
  // messages after its person was removed. A failed check leaves the socket be,
  // except that it stops hearing the whole business until a check succeeds.
  // The same check notices a business-admin flag switched on or off.
  const recheck = setInterval(() => {
    void (async () => {
      for (const client of [...clients]) {
        if (!client.employeeId && !client.adminId) continue;
        const holder = await sessionHolder({
          employeeId: client.employeeId ?? undefined,
          adminId: client.adminId ?? undefined,
          organizationId: client.organizationId ?? undefined,
        }).catch(() => ({ active: true, businessAdmin: false }));
        client.wholeBusiness = holder.businessAdmin;
        const active = holder.active;
        if (!active) {
          clients.delete(client);
          client.socket.close(4401, "Your access to Nexus has been removed.");
        }
      }
    })();
  }, 60_000);
  recheck.unref();

  logger.info(`Unified Inbox WebSocket endpoint attached at ${WS_PATH} (team chat at ${TEAM_PATH})`);

  return () => {
    clearInterval(recheck);
    unsubscribe();
    unsubscribeTeam();
    wss.close();
  };
}

function hearsTeamEvent(client: Client, event: TeamEvent): boolean {
  if (!client.employeeId) return !client.organizationSlug || client.organizationSlug === event.organizationSlug;
  return (
    client.organizationSlug === event.organizationSlug &&
    (event.kind === "room" || event.members.includes(client.employeeId))
  );
}
