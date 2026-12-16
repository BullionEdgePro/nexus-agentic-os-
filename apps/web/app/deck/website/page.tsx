"use client";

import { useCallback, useEffect, useState } from "react";
import { BUSINESSES_WITH_WORKFLOW, type BusinessSlug } from "@nexus/shared";
import { BusinessTabs, useVisibleBusinesses } from "@/lib/business-tabs";
import { fontVariables } from "@/lib/fonts";
import { TENANTS } from "@/lib/tenants";
import { getWebsite, readableError, saveWebsite, type WebsiteView } from "@/lib/api";
import { PageLoading } from "@/app/kit/load-states";
import { WebsiteSettingsCard } from "./website-card";
import "../deck.css";
import "../activity/activity.css";
import "../../kit/kit.css";
import "../workflow/workflow.css";
import "../../kit/load-states.css";
import "../off-plan/offplan.css";
import "./website.css";

/**
 * Website (16 Dec 2026, like REM's agency website): the business's public page
 * of listings, off-plan projects, a mortgage calculator and an enquiry form.
 */

const nameOf = (slug: string) => TENANTS.find((t) => t.slug === slug)?.name ?? slug;

export default function WebsitePage() {
  const { isOperator, known, mySlug } = useVisibleBusinesses();
  const [picked, setPicked] = useState<BusinessSlug | null>(null);
  const slug = (!known ? null : isOperator ? (picked ?? (BUSINESSES_WITH_WORKFLOW[0] as BusinessSlug | undefined) ?? null) : (mySlug as BusinessSlug | null)) as BusinessSlug | null;
  const [view, setView] = useState<WebsiteView | null>(null);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    if (!slug) return;
    try {
      setView(await getWebsite(slug));
      setProblem("");
    } catch (err) {
      setProblem(readableError(err));
    }
  }, [slug]);
  useEffect(() => {
    if (known) void load();
  }, [known, load]);

  const link = view && typeof window !== "undefined" ? `${window.location.origin}${view.path}` : "";

  return (
    <div className={`deck-root ${fontVariables}`}>
      <div className="act-root wf-page">
        <header className="act-head wf-title">
          <h1>Website{slug ? ` · ${nameOf(slug)}` : ""}</h1>
        </header>
        {isOperator && slug ? <BusinessTabs value={slug} includeAll={false} onChange={(b) => b && (setPicked(b), setView(null), setMessage(""))} /> : null}
        {problem ? <p className="wf-board-portal-warn">{problem}</p> : null}
        {!slug || view === null ? (
          problem ? null : <PageLoading />
        ) : (
          <WebsiteSettingsCard
            key={`${slug}-${JSON.stringify(view.settings)}`}
            settings={view.settings}
            link={link}
            canEdit={view.canEdit}
            busy={busy}
            message={message}
            onSave={(fields) => {
              setBusy(true);
              setMessage("");
              saveWebsite(slug, fields)
                .then((v) => {
                  setView(v);
                  setMessage(v.settings.enabled ? "Saved. The website is live at the link above." : "Saved. The website is off.");
                })
                .catch((err) => setMessage(readableError(err)))
                .finally(() => setBusy(false));
            }}
          />
        )}
      </div>
    </div>
  );
}
