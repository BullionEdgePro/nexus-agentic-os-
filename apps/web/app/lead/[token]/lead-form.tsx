"use client";

import { useState } from "react";

/**
 * The lead form itself (16 Dec 2026): name, phone or WhatsApp, email, what they
 * are looking for. A hidden "website" field catches bots: a person never sees
 * it, a bot fills it, and the server keeps nothing.
 */
export function LeadFormPage({ token, apiUrl, businessName, formName }: { token: string; apiUrl: string; businessName: string; formName: string }) {
  const [state, setState] = useState<"idle" | "sending" | "done">("idle");
  const [error, setError] = useState<string | null>(null);

  if (state === "done") {
    return (
      <div className="lead-card">
        <p className="lead-business">{businessName}</p>
        <h1 className="lead-title">Thank you</h1>
        <p className="lead-note">An agent will be in touch soon.</p>
      </div>
    );
  }

  return (
    <form
      className="lead-card"
      onSubmit={(e) => {
        e.preventDefault();
        const data = Object.fromEntries(new FormData(e.currentTarget).entries());
        setState("sending");
        setError(null);
        fetch(`${apiUrl}/lead-forms/${token}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) })
          .then(async (res) => {
            if (res.ok) return setState("done");
            const body = (await res.json().catch(() => ({}))) as { error?: string };
            setError(body.error ?? "That did not go through. Please try again.");
            setState("idle");
          })
          .catch(() => {
            setError("That did not go through. Please check your connection and try again.");
            setState("idle");
          });
      }}
    >
      <p className="lead-business">{businessName}</p>
      <h1 className="lead-title">{formName}</h1>
      <label className="lead-field">
        <span>Your name</span>
        <input name="name" required maxLength={100} autoComplete="name" />
      </label>
      <label className="lead-field">
        <span>Phone or WhatsApp</span>
        <input name="phone" type="tel" inputMode="tel" maxLength={25} autoComplete="tel" placeholder="+971 50 123 4567" />
      </label>
      <label className="lead-field">
        <span>Email</span>
        <input name="email" type="email" maxLength={200} autoComplete="email" />
      </label>
      <label className="lead-field">
        <span>What are you looking for?</span>
        <textarea name="message" rows={4} maxLength={2000} placeholder="Rent or buy, area, bedrooms, budget" />
      </label>
      <label className="lead-trap" aria-hidden="true">
        Website
        <input name="website" tabIndex={-1} autoComplete="off" />
      </label>
      {error ? (
        <p className="lead-error" role="alert">
          {error}
        </p>
      ) : null}
      <button type="submit" className="lead-button" disabled={state === "sending"}>
        {state === "sending" ? "Sending…" : "Send"}
      </button>
      <p className="lead-note">We use these details only to reply to you.</p>
    </form>
  );
}
