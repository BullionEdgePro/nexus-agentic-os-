"use client";

import { useState } from "react";

/**
 * The agency website's settings (16 Dec 2026): on or off, a headline and an
 * about line. Staff see whether it is on and the link to share; only the
 * owner or a business admin changes it.
 */
export type WebsiteSettingsView = { enabled: boolean; headline: string | null; about: string | null; leadFormId: string | null };

export function WebsiteSettingsCard({
  settings,
  link,
  canEdit,
  busy,
  message,
  onSave,
}: {
  settings: WebsiteSettingsView;
  link: string;
  canEdit: boolean;
  busy: boolean;
  message: string;
  onSave: (fields: { enabled: boolean; headline: string; about: string }) => void;
}) {
  const [enabled, setEnabled] = useState(settings.enabled);
  const [headline, setHeadline] = useState(settings.headline ?? "");
  const [about, setAbout] = useState(settings.about ?? "");
  const [copied, setCopied] = useState(false);
  return (
    <section className="wf-window-part web-card">
      <p className={`web-state ${settings.enabled ? "web-on" : "web-off"}`}>
        <span className="web-dot" aria-hidden="true" />
        {settings.enabled ? "The website is on" : "The website is off"}
      </p>
      <div className="web-link">
        <code>{link}</code>
        {settings.enabled ? (
          <>
            <a className="kit-pill" href={link} target="_blank" rel="noopener noreferrer">
              Open
            </a>
            <button
              type="button"
              className="kit-pill"
              onClick={() =>
                void navigator.clipboard?.writeText(link).then(() => {
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1500);
                })
              }
            >
              {copied ? "Copied" : "Copy link"}
            </button>
          </>
        ) : null}
      </div>
      <p className="wf-board-empty">
        It shows the listings that could go on Bayut right now (valid permit, agent BRN, the office ORN), except pocket listings, and the off-plan projects still
        selling. Enquiries from it arrive in Leads as &ldquo;Website&rdquo;.
      </p>
      {canEdit ? (
        <form
          className="web-form"
          onSubmit={(e) => {
            e.preventDefault();
            onSave({ enabled, headline, about });
          }}
        >
          <label className="web-switch">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            Website on
          </label>
          <label>
            Headline
            <input value={headline} maxLength={120} placeholder="Find your next home in Dubai" onChange={(e) => setHeadline(e.target.value)} />
          </label>
          <label>
            About us
            <textarea value={about} maxLength={1000} rows={3} placeholder="A line or two about the agency" onChange={(e) => setAbout(e.target.value)} />
          </label>
          <div className="web-row">
            <button type="submit" className="kit-pill op-save" disabled={busy}>
              Save
            </button>
            {message ? (
              <span className="web-msg" role="status">
                {message}
              </span>
            ) : null}
          </div>
        </form>
      ) : (
        <p className="wf-board-empty">Only an admin can switch it on or change it.</p>
      )}
    </section>
  );
}
