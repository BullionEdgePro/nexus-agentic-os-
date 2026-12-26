"use client";

import { useEffect, useState } from "react";
import type { BusinessSlug } from "@nexus/shared";
import { getMe, getTeam, viewingAs } from "@/lib/api";
import { AddUnitForm } from "../workflow/board/add-unit-form";

/**
 * The Add property tab (26 Dec 2026): the Workflow board's own Add a unit form,
 * opened right here. Only the owner picks another agent, as on the board;
 * "View as staff" is look-only.
 */
export function AddProperty({
  slug,
  isOwner,
  onDone,
  onDismiss,
}: {
  slug: BusinessSlug;
  isOwner: boolean;
  onDone: (message: string, unitId: string) => void;
  onDismiss: () => void;
}) {
  const [agents, setAgents] = useState<{ id: string; name: string }[] | null>(null);
  const [myName, setMyName] = useState("");
  // The preview lives in sessionStorage, which the server has not: read after mount.
  const [lookOnly, setLookOnly] = useState(false);
  useEffect(() => {
    setLookOnly(!!viewingAs());
    getMe()
      .then((me) => setMyName(me.fullName ?? me.email))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    let live = true;
    getTeam(slug)
      .then((team) => {
        if (!live) return;
        setAgents(
          team.employees
            .filter((member) => member.isActive)
            .map((member) => ({ id: member.id, name: member.fullName }))
            .sort((a, b) => a.name.localeCompare(b.name))
        );
      })
      .catch(() => live && setAgents(null));
    return () => {
      live = false;
    };
  }, [slug]);
  return (
    <section className="wf-window-part mp-add" aria-label="Add property">
      {lookOnly ? (
        <p className="wf-board-empty">Viewing as staff is look-only here.</p>
      ) : (
        <AddUnitForm slug={slug} isAdmin={isOwner} agents={agents} myName={myName} onDone={onDone} onDismiss={onDismiss} />
      )}
    </section>
  );
}
