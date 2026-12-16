"use client";

import { useCallback, useEffect, useState } from "react";
import { BUSINESSES_WITH_WORKFLOW, type AgreementTemplate, type BusinessSlug } from "@nexus/shared";
import { useVisibleBusinesses } from "@/lib/business-tabs";
import { fontVariables } from "@/lib/fonts";
import { TENANTS } from "@/lib/tenants";
import { getAgreementTemplates, readableError, saveAgreementTemplate } from "@/lib/api";
import { PageLoading } from "@/app/kit/load-states";
import { TemplateEditor } from "./template-editor";
import "../deck.css";
import "../activity/activity.css";
import "../../kit/kit.css";
import "../workflow/workflow.css";
import "../../kit/load-states.css";

/**
 * Agreements (16 Dec 2026): the forms agents start agreements from — Form A,
 * B and F, whose current terms an admin pastes in once, and the business's own.
 * Agreements themselves live in each deal's window.
 * Spec: docs/superpowers/specs/2026-12-16-documents-and-agreements-design.md
 */

const nameOf = (slug: string) => TENANTS.find((t) => t.slug === slug)?.name ?? slug;

export default function AgreementsPage() {
  const { isOperator, known } = useVisibleBusinesses();
  const [slug, setSlug] = useState<BusinessSlug | null>(null);
  const [templates, setTemplates] = useState<AgreementTemplate[] | null>(null);
  const [admin, setAdmin] = useState(false);
  const [open, setOpen] = useState<string | "new" | null>(null);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("business");
    setSlug((asked ?? BUSINESSES_WITH_WORKFLOW[0] ?? null) as BusinessSlug | null);
  }, []);

  const load = useCallback(async () => {
    if (!slug) return;
    try {
      const r = await getAgreementTemplates(slug);
      setTemplates(r.templates);
      setAdmin(r.admin);
      setProblem("");
    } catch (err) {
      setProblem(readableError(err));
    }
  }, [slug]);

  useEffect(() => {
    if (known) void load();
  }, [known, load]);

  const editing = open === "new" ? null : (templates ?? []).find((t) => t.id === open) ?? null;
  return (
    <div className={`deck-root ${fontVariables}`}>
      <div className="act-root wf-page">
        <header className="act-head wf-title">
          <h1>Agreements{slug ? ` · ${nameOf(slug)}` : ""}</h1>
        </header>
        {isOperator && BUSINESSES_WITH_WORKFLOW.length > 1 ? (
          <div className="kit-pills wf-pills" role="group" aria-label="Business">
            {BUSINESSES_WITH_WORKFLOW.map((b) => (
              <button key={b} type="button" className="kit-pill quiet" aria-pressed={b === slug} onClick={() => setSlug(b as BusinessSlug)}>
                {nameOf(b)}
              </button>
            ))}
          </div>
        ) : null}
        {problem ? <p className="wf-board-portal-warn">{problem}</p> : null}
        {!slug || templates === null ? (
          problem ? null : <PageLoading />
        ) : (
          <section className="wf-window-part">
            <h2 className="wf-live-title">Forms</h2>
            <p className="wf-board-empty">
              Start an agreement from a deal&apos;s window. Nexus does not include DLD&apos;s official wording: paste each form&apos;s current terms here once.
            </p>
            <ul className="agr-template-list">
              {templates.map((t) => (
                <li key={t.id}>
                  <strong dir="auto">{t.name}</strong>
                  <span className="wf-board-hint">
                    {t.fields.length} fields · signed by {t.signerRoles.join(", ")}
                    {t.active ? "" : " · not in use"}
                  </span>
                  {t.termsReady ? <span className="agr-ok">Terms in</span> : <span className="agr-wait">Terms missing</span>}
                  {admin ? (
                    <button type="button" className="kit-pill quiet" onClick={() => setOpen(open === t.id ? null : t.id)}>
                      {open === t.id ? "Close" : "Edit"}
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
            {admin && open !== "new" ? (
              <button type="button" className="kit-pill" onClick={() => setOpen("new")}>
                New form
              </button>
            ) : null}
            {admin && open ? (
              <TemplateEditor
                key={open}
                template={editing}
                onCancel={() => setOpen(null)}
                onSave={async (draft) => {
                  const r = await saveAgreementTemplate(slug, editing?.id ?? null, draft);
                  await load();
                  setOpen(r.template.id);
                }}
              />
            ) : null}
            {!admin ? <p className="wf-board-hint">Only an admin can change these forms.</p> : null}
          </section>
        )}
      </div>
    </div>
  );
}
