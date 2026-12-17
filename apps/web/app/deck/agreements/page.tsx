"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BUSINESSES_WITH_WORKFLOW, type AgreementTemplate, type BusinessSlug } from "@nexus/shared";
import { BusinessTabs, useVisibleBusinesses } from "@/lib/business-tabs";
import { fontVariables } from "@/lib/fonts";
import { TENANTS } from "@/lib/tenants";
import { asksForNew } from "@/lib/menu-links";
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
  const { isOperator, known, mySlug } = useVisibleBusinesses();
  // An admin's pick (from the address or the tabs); staff always their own business (QA W2).
  const [picked, setPicked] = useState<BusinessSlug | null>(null);
  const slug = (!known ? null : isOperator ? (picked ?? (BUSINESSES_WITH_WORKFLOW[0] as BusinessSlug | undefined) ?? null) : (mySlug as BusinessSlug | null)) as BusinessSlug | null;
  const setSlug = setPicked;
  const [templates, setTemplates] = useState<AgreementTemplate[] | null>(null);
  const [admin, setAdmin] = useState(false);
  const [open, setOpen] = useState<string | "new" | null>(null);
  const [problem, setProblem] = useState("");

  // The side menu's Create new template (?new=1, 17 Dec 2026): opens once,
  // as soon as the page knows this person is an admin.
  const wantsNew = useRef(false);
  useEffect(() => {
    wantsNew.current = asksForNew(window.location.search);
    const asked = new URLSearchParams(window.location.search).get("business");
    if (asked) setSlug(asked as BusinessSlug);
  }, []);

  const load = useCallback(async () => {
    if (!slug) return;
    try {
      const r = await getAgreementTemplates(slug);
      setTemplates(r.templates);
      setAdmin(r.admin);
      if (wantsNew.current && r.admin) {
        wantsNew.current = false;
        setOpen("new");
      }
      setProblem("");
    } catch (err) {
      setProblem(readableError(err));
    }
  }, [slug]);

  useEffect(() => {
    if (known) void load();
  }, [known, load]);

  // A new form opens below the list of forms: bring it into view and put the
  // cursor in its first field, so the menu's Create new template (and New
  // form) visibly does something (17 Dec 2026 QA).
  const editorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open !== "new") return;
    const box = editorRef.current;
    if (!box) return;
    box.scrollIntoView({ behavior: "smooth", block: "start" });
    box.querySelector<HTMLInputElement>("input, textarea")?.focus({ preventScroll: true });
  }, [open]);

  const editing = open === "new" ? null : (templates ?? []).find((t) => t.id === open) ?? null;
  return (
    <div className={`deck-root ${fontVariables}`}>
      <div className="act-root wf-page">
        <header className="act-head wf-title">
          <h1>Agreements{slug ? ` · ${nameOf(slug)}` : ""}</h1>
        </header>
        {isOperator && slug ? <BusinessTabs value={slug} includeAll={false} onChange={(b) => b && setSlug(b)} /> : null}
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
              <div ref={editorRef}>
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
              </div>
            ) : null}
            {!admin ? <p className="wf-board-hint">Only an admin can change these forms.</p> : null}
          </section>
        )}
      </div>
    </div>
  );
}
