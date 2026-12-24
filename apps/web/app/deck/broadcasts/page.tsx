"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BusinessTabs, usePageBusiness } from "@/lib/business-tabs";
import type { BusinessSlug } from "@nexus/shared";
import {
  getBroadcasts,
  createBroadcast,
  sendBroadcast,
  syncTemplates,
  listCustomerLists,
  sendBusinessEmailCampaign,
  controlBroadcast,
  getBusinessTemplateText,
  type EmailCampaignSide,
  type CustomerList,
  type BroadcastTemplate,
  type BroadcastSummary, readableError } from "@/lib/api";
import { fontVariables } from "@/lib/fonts";
import { TENANTS } from "@/lib/tenants";
import "../deck.css";
import "../activity/activity.css";
import "./broadcasts.css";
import { PageLoading, LoadFailed } from "@/app/kit/load-states";
import "../../kit/load-states.css";
import { CustomerLists, describe } from "./customer-lists";
import { CampaignControls, EmailCampaignForm } from "../my-campaigns/email-campaign";
import { TemplateText } from "../my-campaigns/template-text";
import { PageHead } from "@/app/kit/page-head";

const STATUS_WORDS: Record<string, string> = {
  sending: "sending",
  completed: "finished",
  failed: "failed",
  paused: "paused",
  stopped: "stopped",
  draft: "draft",
  scheduled: "scheduled",
};

/**
 * Bulk WhatsApp messaging.
 *
 * The send engine has existed server-side for a while; what was missing was
 * any way to drive it. This is that, plus the part such a page usually omits:
 * a plain statement of why a send would fail before you attempt it.
 *
 * WhatsApp does not allow a business to message a customer freely. Outside the
 * 24-hour window that a customer's own message opens, only a template Meta has
 * approved may be sent, and only from a verified business with billing set up.
 * Those are Meta's gates, not this platform's, and none of them can be cleared
 * from here — so the page names them and links out, rather than presenting a
 * Send button that returns an error whose real cause is three screens away in
 * another product.
 */
export default function BroadcastsPage() {
  const { business, ready, setBusiness } = usePageBusiness("zipicka");
  const [templates, setTemplates] = useState<BroadcastTemplate[]>([]);
  const [broadcasts, setBroadcasts] = useState<BroadcastSummary[]>([]);
  const [reachable, setReachable] = useState(0);
  const [canSend, setCanSend] = useState(false);
  // WhatsApp or email (26 Oct 2026): one campaign, one channel.
  const [tab, setTab] = useState<"whatsapp" | "email">("whatsapp");
  const [emailSide, setEmailSide] = useState<EmailCampaignSide | null>(null);
  const [templateId, setTemplateId] = useState("");
  // The audience: everyone reachable ("") or one saved customer list.
  const [lists, setLists] = useState<CustomerList[]>([]);
  const [listId, setListId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /**
   * A LOAD that failed, kept apart from an ACTION that failed.
   *
   * The render below refuses to draw anything when this is set, because the
   * alternative is the previous business's numbers under the new one's name.
   * An action failure — a recompute, a send, a save — must NOT do that: the
   * screen it happened on is still correct, and blanking it would lose the
   * context the message is about.
   */
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);

  // The business last asked for: an answer for one the owner has since left is
  // dropped, or its templates and lists would be offered under this one's name.
  const asked = useRef<string>("");
  const load = useCallback(async (slug: BusinessSlug) => {
    asked.current = slug;
    setLoading(true);
    setError("");
    setLoadError("");
    try {
      const data = await getBroadcasts(slug);
      if (asked.current !== slug) return;
      setTemplates(data.templates);
      setBroadcasts(data.broadcasts);
      setReachable(data.reachable);
      setCanSend(data.canSend);
      setEmailSide(data.email);
      // From the SENDABLE set. Picking the first approved row defaulted four of
      // the five businesses to somebody else's template, pre-selected.
      setTemplateId(
        data.templates.find((t) => t.isApproved && t.attribution !== "other-business")?.id ?? ""
      );
    } catch (err) {
      if (asked.current !== slug) return;
      setLoadError(readableError(err));
    } finally {
      if (asked.current === slug) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!ready) return;
    void load(business);
  }, [ready, business, load]);

  // Customer lists load on their own: a failure here must not blank the gate,
  // the templates or the history above — the audience simply stays "everyone".
  const loadLists = useCallback(async (slug: BusinessSlug) => {
    try {
      const data = await listCustomerLists(slug);
      if (asked.current === slug) setLists(data.segments);
    } catch {
      if (asked.current === slug) setLists([]);
    }
  }, []);
  useEffect(() => {
    if (!ready) return;
    setListId("");
    void loadLists(business);
  }, [ready, business, loadLists]);
  const chosenList = lists.find((list) => list.id === listId) ?? null;

  async function handleSend() {
    if (!templateId) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { broadcast } = await createBroadcast({
        organizationSlug: business,
        templateId,
        ...(chosenList ? { segmentId: chosenList.id } : {}),
      });
      const { enqueued } = await sendBroadcast(broadcast.id);
      setNotice(`Queued for ${enqueued} ${enqueued === 1 ? "contact" : "contacts"}.`);
      await load(business);
    } catch (err) {
      setError(readableError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSync() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await syncTemplates(business);
      setNotice(
        `Read ${result.synced} template${result.synced === 1 ? "" : "s"} from Meta — ${result.approved} approved.`
      );
      await load(business);
    } catch (err) {
      setError(readableError(err));
    } finally {
      setBusy(false);
    }
  }

  // SENDABLE, not merely approved. Five businesses share one WhatsApp account,
  // so every template on it syncs into every business — this deployment holds
  // 35 rows for 7 real templates, all APPROVED. Offering them all means offering
  // a law firm the chance to message its clients as a retail order update.
  //
  // The server decides attribution and refuses the same set at create and at
  // send; this filter exists so nobody is shown a choice that would 422.
  const approved = templates.filter((t) => t.isApproved && t.attribution !== "other-business");
  const pending = templates.filter((t) => !t.isApproved && t.status !== "DELETED");
  const otherBusinesses = templates.filter((t) => t.attribution === "other-business");

  return (
    <div className={`deck-root ${fontVariables}`}>
      <div className="act-root">

        <PageHead
          title="Campaigns"
          about={
            <>
              One message to every customer of a business — on WhatsApp, as an approved template from the
              shared number, or by email from the business mailbox. Each campaign goes on one channel.
            </>
          }
        />

        <BusinessTabs
          value={business}
          onChange={(slug) => {
            // These screens are meaningless without one business chosen, so they
            // hold a plain BusinessSlug and never render the All tab. The guard
            // says that rather than casting the empty case away.
            if (slug) setBusiness(slug);
          }}
          includeAll={false}
        />

        <div className="ecf-tabs" role="tablist" aria-label="Send by">
          <button type="button" role="tab" aria-selected={tab === "whatsapp"} className={tab === "whatsapp" ? "on" : ""} onClick={() => setTab("whatsapp")}>
            WhatsApp<b>{reachable}</b>
          </button>
          <button type="button" role="tab" aria-selected={tab === "email"} className={tab === "email" ? "on" : ""} onClick={() => setTab("email")}>
            Email<b>{emailSide?.reachable ?? 0}</b>
          </button>
        </div>

        {tab === "whatsapp" ? (
        <div className="bc-syncbar">
          <button className="bc-sync" onClick={handleSync} disabled={busy}>
            {busy ? "Checking…" : "Check Meta for updates"}
          </button>
          <span className="act-sub">
            {templates[0]?.syncedAt
              ? `Last checked ${new Date(templates[0].syncedAt).toLocaleString()}`
              : "Never checked"}
          </span>
        </div>
        ) : null}

        {loading ? (
          <PageLoading />
        ) : loadError ? (
          /*
           * SAME RULE AS EVERY OTHER DECK PAGE, arrived at differently.
           *
           * Here the error line sat INSIDE the loaded branch, several sections
           * down, so a failed reload rendered the whole screen — templates,
           * campaigns, the send gate — from the previous business's data with a
           * small red line halfway down it. The gate is the part that matters:
           * "sending is open" is a statement about a WhatsApp account, and
           * showing one business's under another's name is the wrong answer to
           * the only question this screen exists to answer.
           */
          <LoadFailed reason={loadError} onRetry={() => void load(business)} />
        ) : tab === "email" ? (
          <>
            <section className="bc-compose">
              <h2 className="act-sub-head">Compose an email</h2>
              {emailSide ? (
                <EmailCampaignForm
                  key={business}
                  side={emailSide}
                  audienceLabel={label(business)}
                  sampleName={null}
                  onSend={(input) => sendBusinessEmailCampaign(business, input)}
                  onSent={() => void load(business)}
                />
              ) : null}
            </section>
            <PastSends broadcasts={broadcasts} onChanged={() => void load(business)} />
          </>
        ) : (
          <>
            {!canSend ? (
              <section className="bc-gate">
                <h2>Sending is not open yet</h2>
                <p>
                  These are WhatsApp&apos;s requirements, and all three are settled in Meta&apos;s
                  own tools — not here. Until they are met, a send would be rejected by WhatsApp
                  rather than by this platform.
                </p>
                <ol>
                  <li className={approved.length ? "done" : ""}>
                    <b>An approved message template.</b>{" "}
                    {approved.length
                      ? `${approved.length} approved and ready.`
                      : pending.length
                        ? `${pending.length} submitted, awaiting Meta's review. Approval usually lands within a few hours.`
                        : "None submitted yet."}
                  </li>
                  <li>
                    <b>A verified business.</b> Business verification is currently incomplete —
                    Meta is asking for more information. Until it passes, business-initiated
                    messages stay blocked.
                  </li>
                  <li>
                    <b>A payment method on the WhatsApp account.</b> Without one, the account can
                    only reply to conversations customers start. Bulk sends are business-initiated,
                    so they need billing enabled.
                  </li>
                </ol>
                <a
                  className="bc-out"
                  href="https://business.facebook.com/wa/manage/message-templates/"
                  target="_blank"
                  rel="noreferrer"
                >
                  Open WhatsApp Manager ↗
                </a>
              </section>
            ) : null}

            <section className="bc-compose">
              <h2 className="act-sub-head">Compose</h2>
              <div className="bc-row">
                <label>
                  <span>Template</span>
                  <select
                    value={templateId}
                    onChange={(event) => setTemplateId(event.target.value)}
                    disabled={!canSend}
                  >
                    {approved.length === 0 ? <option value="">No approved template</option> : null}
                    {approved.map((template) => (
                      <option key={template.id} value={template.id}>
                        {template.metaTemplateName} · {template.language}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Audience</span>
                  <select value={listId} onChange={(event) => setListId(event.target.value)}>
                    <option value="">Everyone reachable</option>
                    {lists.map((list) => (
                      <option key={list.id} value={list.id}>
                        {list.name} · {list.count}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="bc-audience">
                  <span className="act-sub">Reaches</span>
                  <strong>
                    {chosenList ? chosenList.count : reachable}{" "}
                    {(chosenList ? chosenList.count : reachable) === 1 ? "contact" : "contacts"}
                  </strong>
                </div>
                <button className="bc-send" onClick={handleSend} disabled={!canSend || !templateId || busy}>
                  {busy ? "Sending…" : chosenList ? "Send to list" : "Send to all"}
                </button>
              </div>
              {/* The words, not just Meta's name for them (29 Oct 2026). */}
              {templateId ? (
                <TemplateText
                  loadKey={`${business}:${templateId}`}
                  load={() => getBusinessTemplateText(business, templateId)}
                  sampleName={null}
                />
              ) : null}
              <p className="bc-warn">
                {chosenList
                  ? `This goes to everyone on “${chosenList.name}” (${describe(chosenList.filter)}) at the moment you send — worked out fresh, so it may differ from the number shown if customers changed since — and cannot be recalled once queued.`
                  : `This goes to every contact of ${label(business)} at once and cannot be recalled once queued.`}
              </p>
            </section>

            {/* The load error is handled above, before anything is drawn. What
                remains here is the notice from an ACTION on this page — a send
                that was queued — which belongs beside the thing it acted on. */}
            {notice ? <p className="bc-ok">{notice}</p> : null}

            <CustomerLists business={business} lists={lists} onChanged={() => void loadLists(business)} />

            <h2 className="act-sub-head">Templates</h2>
            {templates.length === 0 ? (
              <div className="act-empty">
                No templates yet. They are created at Meta and appear here once submitted.
              </div>
            ) : (
              <div className="act-table">
                <table>
                  <thead>
                    <tr>
                      <th>Template</th>
                      <th>Language</th>
                      <th>Category</th>
                      <th>Meta status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {templates.map((template) => (
                      <tr key={template.id}>
                        <td>
                          {template.metaTemplateName}
                          {template.attribution === "other-business" ? (
                            <span className="act-flag warn bc-foreign">another business</span>
                          ) : null}
                          {template.attribution === "unattributed" ? (
                            <span className="act-flag bc-foreign">not created here</span>
                          ) : null}
                        </td>
                        <td>{template.language}</td>
                        <td className={template.category ? "" : "act-zero"}>
                          {template.category ?? "—"}
                        </td>
                        <td>
                          <span className={`act-flag${template.isApproved ? "" : " warn"}`}>
                            {template.status ?? "unknown"}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {otherBusinesses.length > 0 ? (
              /* Said out loud rather than silently filtered. A picker that is
                 shorter than the table above it invites the reader to think the
                 list is broken; naming the reason ends that in one sentence. */
              <p className="bc-note">
                {otherBusinesses.length} of these belong to other businesses on the shared
                WhatsApp account and cannot be sent from here. Meta approving a template says
                what it may send, never who it is for.
              </p>
            ) : null}

            <PastSends broadcasts={broadcasts} onChanged={() => void load(business)} />
          </>
        )}
      </div>
    </div>
  );
}

/** Every campaign of this business, either channel, with Resume / Stop where it applies. */
function PastSends({ broadcasts, onChanged }: { broadcasts: BroadcastSummary[]; onChanged: () => void }) {
  return (
    <>
      <h2 className="act-sub-head">Past sends</h2>
      {broadcasts.length === 0 ? (
        <div className="act-empty">Nothing sent yet.</div>
      ) : (
        <div className="act-table">
          <table>
            <thead>
              <tr>
                <th>Message</th>
                <th>By</th>
                <th>Status</th>
                <th>Recipients</th>
                {/* ACCEPTED AND DELIVERED ARE TWO COLUMNS BECAUSE THEY ARE TWO
                    FACTS: 'sent' is set when WhatsApp or the mail server takes
                    it, 'delivered' only by a receipt (migration 051). */}
                <th>Accepted</th>
                <th>Delivered</th>
                <th>Failed</th>
                <th>Sent on</th>
              </tr>
            </thead>
            <tbody>
              {broadcasts.map((broadcast) => (
                <tr key={broadcast.id}>
                  <td>{broadcast.channel === "email" ? broadcast.emailSubject : broadcast.templateName}</td>
                  <td className="ecf-channel">{broadcast.channel === "email" ? "Email" : "WhatsApp"}</td>
                  <td>
                    <span className={`act-flag${broadcast.status === "failed" || broadcast.status === "paused" ? " warn" : ""}`}>
                      {STATUS_WORDS[broadcast.status] ?? broadcast.status}
                    </span>
                    <CampaignControls
                      status={broadcast.status}
                      act={(action) => controlBroadcast(broadcast.id, action)}
                      onDone={onChanged}
                    />
                  </td>
                  <td>
                    {broadcast.recipients}
                    {broadcast.notSent && (broadcast.status === "stopped" || broadcast.status === "paused") ? (
                      <span className="ecf-channel"> · {broadcast.notSent} not sent</span>
                    ) : null}
                  </td>
                  <td>{broadcast.sent}</td>
                  {/* No receipt — an email campaign never gets one, and a campaign
                      sent before 051 has none either: an em dash, not a zero that
                      claims nobody got it. */}
                  <td className={broadcast.delivered ? "" : "act-zero"}>
                    {broadcast.sent > 0 && broadcast.delivered === 0 ? "—" : broadcast.delivered}
                  </td>
                  <td className={broadcast.failed ? "" : "act-zero"}>
                    {broadcast.failed}
                    {broadcast.failed > 0 && broadcast.failureReasons.length > 0 ? (
                      <span className="bc-why">
                        {broadcast.failureReasons.map((reason) => (
                          <em key={reason}>{reason}</em>
                        ))}
                      </span>
                    ) : null}
                  </td>
                  <td>{new Date(broadcast.createdAt).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function label(slug: BusinessSlug) {
  return TENANTS.find((tenant) => tenant.slug === slug)?.name ?? slug;
}
