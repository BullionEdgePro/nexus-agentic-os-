"use client";

import { useEffect, useState } from "react";
import { deskFor, type BusinessSlug } from "@nexus/shared";
import { setViewingAs, viewingAs } from "@/lib/api";
import { tenantName } from "@/lib/tenants";
import TeamWorkspace from "./team-workspace";
import { TeamDirectory } from "./team-directory";

/**
 * The owner's Team page, and what it is on "View as staff" for Juris Prime
 * (19 Dec 2026).
 *
 * A preview sends every call as that business's staff, and staff cannot add
 * colleagues -- so the owner's add form, still drawn, refused every save, and
 * the owner asked "why i cant add employee on juris prime". On a Juris Prime
 * preview the page now says why, offers the way back (straight to the add
 * form, on that business), and shows the team the way its staff see it.
 */
export function OwnerTeam() {
  // undefined until mounted: the preview lives in sessionStorage, and drawing
  // the workspace first would fire the owner's calls inside a preview.
  const [preview, setPreview] = useState<string | null | undefined>(undefined);
  useEffect(() => setPreview(viewingAs()), []);

  if (preview === undefined) return null;
  if (preview && deskFor(preview) !== null) {
    const name = tenantName(preview);
    const back = () => {
      setViewingAs(null);
      window.location.assign(`/deck/team?business=${preview}#team-add`);
    };
    return (
      <div className="team-preview">
        <div className="vas-banner" role="status">
          <strong>Adding people is off while you view as {name} staff.</strong>
          <span>
            Staff cannot add colleagues, so this view cannot either. Go back to your own view to add someone to {name}:
            the button opens the add form on {name}.
          </span>
          <button type="button" onClick={back}>
            Back to my own view
          </button>
        </div>
        <TeamDirectory slug={preview as BusinessSlug} myId={null} />
      </div>
    );
  }
  return <TeamWorkspace />;
}
