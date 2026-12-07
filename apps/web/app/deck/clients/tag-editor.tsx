"use client";

import { useState } from "react";
import { QUICK_TAGS } from "@nexus/shared";
import { readableError } from "@/lib/api";

/**
 * A person's tags on Clients and Customers (SFS staff CRM piece 3, 7 Dec 2026).
 * The quick tags come first; any other text can be added. Each change is saved
 * at once: the server puts a new tag on the person's latest chat and takes a
 * removed one off every chat in this business.
 */
export function TagEditor({ tags, onSave }: { tags: string[]; onSave: (tags: string[]) => Promise<string[]> }) {
  const [current, setCurrent] = useState(tags);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const has = (t: string) => current.some((c) => c.toLowerCase() === t.toLowerCase());

  async function save(next: string[]) {
    setBusy(true);
    setProblem("");
    try {
      setCurrent(await onSave(next));
    } catch (err) {
      setProblem(readableError(err)); // a 409 says the person has no chat yet, in the server's words
    } finally {
      setBusy(false);
    }
  }

  const toggle = (t: string) => void save(has(t) ? current.filter((c) => c.toLowerCase() !== t.toLowerCase()) : [...current, t]);
  const others = current.filter((c) => !QUICK_TAGS.some((q) => q.toLowerCase() === c.toLowerCase()));

  return (
    <div className="cl-tags">
      <div className="kit-pills" role="group" aria-label="Tags">
        {[...QUICK_TAGS, ...others].map((t) => (
          <button key={t} type="button" className="kit-pill quiet" aria-pressed={has(t)} disabled={busy} onClick={() => toggle(t)}>
            {t}
          </button>
        ))}
      </div>
      <form
        className="cl-tag-add"
        onSubmit={(e) => {
          e.preventDefault();
          const t = typed.trim().slice(0, 40);
          if (!t || has(t)) return;
          setTyped("");
          void save([...current, t]);
        }}
      >
        <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Another tag" aria-label="Another tag" maxLength={40} />
        <button type="submit" className="kit-btn" disabled={busy || !typed.trim()}>
          Add
        </button>
      </form>
      {problem ? <p className="au-warn">{problem}</p> : null}
    </div>
  );
}
