"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { bigEnoughForPortals, FURNISHING, listingMissing, ownerWaId, PROPERTY_TYPES, type BusinessSlug, type PropertyType } from "@nexus/shared";
import {
  addUnitWithOwner,
  findOwners,
  getAddFormContext,
  listUnitOnBayut,
  readableError,
  searchBayutLocations,
  uploadUnitPhoto,
  type AddFormContext,
  type AddUnitPayload,
  type OwnerMatch,
} from "@/lib/api";
import { PORTAL_PHOTO, shrinkTo } from "@/lib/team-chat/shrink-image";
import { ListingCheckList, ListingHelper, PriceCheck } from "./listing-helper";
import { listingCheck } from "@/lib/workflow/listing-check";

/**
 * Add a unit in one sitting (SFS staff CRM piece 3, 7 Dec 2026): step 1 the
 * owner, step 2 the unit with everything Bayut needs, then Save. "What's still
 * missing" uses the same rules the server uses. Save says what it will do:
 * "Save and list on Bayut" when nothing is missing, else "Save as draft". Each
 * sitting carries a one-time key, so a double tap never makes two units; if a
 * photo fails after the unit is saved, Save again finishes the same unit.
 * Spec: docs/superpowers/specs/2026-12-07-sfs-staff-crm-design.md §3
 */

type Owner = { kind: "picked"; contactId: string; name: string } | { kind: "linked"; name: string; phone: string } | { kind: "new" };
type Photo = { file: File; url: string };

const TYPE_LABEL: Record<PropertyType, string> = {
  apartment: "Apartment",
  villa: "Villa",
  townhouse: "Townhouse",
  penthouse: "Penthouse",
  office: "Office",
  shop: "Shop",
  warehouse: "Warehouse",
  land: "Land",
  other: "Other",
};
const FURNISHING_LABEL: Record<(typeof FURNISHING)[number], string> = {
  furnished: "Furnished",
  semi_furnished: "Semi-furnished",
  unfurnished: "Unfurnished",
};

const num = (s: string): number | null => (s.trim() === "" || !Number.isFinite(Number(s)) ? null : Number(s));
const newKey = () =>
  `add-${typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;

export function AddUnitForm({
  slug,
  isAdmin,
  agents,
  myName,
  onDone,
  onDismiss,
}: {
  slug: BusinessSlug;
  isAdmin: boolean;
  agents: { id: string; name: string }[] | null;
  myName: string;
  onDone: (message: string, unitId: string) => void;
  onDismiss: () => void;
}) {
  const [step, setStep] = useState<1 | 2>(1);

  // Step 1 — owner
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<OwnerMatch[]>([]);
  const [owner, setOwner] = useState<Owner | null>(null);
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newNotes, setNewNotes] = useState("");
  const asked = useRef(0);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setMatches([]);
      return;
    }
    const mine = ++asked.current;
    const timer = setTimeout(() => {
      findOwners(slug, q)
        .then((r) => mine === asked.current && setMatches(r.owners))
        .catch(() => mine === asked.current && setMatches([]));
    }, 250);
    return () => clearTimeout(timer);
  }, [query, slug]);

  const newOk = newName.trim().length > 0 && ownerWaId(newPhone) !== null;
  const ownerReady = owner !== null && (owner.kind !== "new" || newOk);
  const ownerLabel =
    owner?.kind === "picked" ? owner.name : owner?.kind === "linked" ? `${owner.name} (already a client — will be linked)` : newName.trim();

  // Step 2 — unit
  const [purpose, setPurpose] = useState<"rent" | "sale" | "">("");
  const [propertyType, setPropertyType] = useState<PropertyType | "">("");
  const [bedrooms, setBedrooms] = useState("");
  const [bathrooms, setBathrooms] = useState("");
  const [sizeSqft, setSizeSqft] = useState("");
  const [furnishing, setFurnishing] = useState<(typeof FURNISHING)[number] | "">("");
  const [priceAed, setPriceAed] = useState("");
  const [cheques, setCheques] = useState("");
  const [community, setCommunity] = useState("");
  const [building, setBuilding] = useState("");
  const [reference, setReference] = useState("");
  const [locationQuery, setLocationQuery] = useState("");
  const [locations, setLocations] = useState<{ id: number; name: string }[]>([]);
  const [location, setLocation] = useState<{ id: number; name: string } | null>(null);
  const [locationNote, setLocationNote] = useState("");
  const [formA, setFormA] = useState("");
  const [permitNumber, setPermitNumber] = useState("");
  const [permitExpires, setPermitExpires] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [titleAr, setTitleAr] = useState("");
  const [descriptionAr, setDescriptionAr] = useState("");
  const [agentId, setAgentId] = useState<string>("");
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [ctx, setCtx] = useState<AddFormContext | null>(null);

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [message, setMessage] = useState("");
  const key = useRef(newKey());
  const saved = useRef<{ unitId: string; uploaded: number } | null>(null);

  useEffect(() => {
    let live = true;
    getAddFormContext(slug, isAdmin ? agentId || null : null)
      .then((c) => live && setCtx(c))
      .catch(() => live && setCtx(null));
    return () => {
      live = false;
    };
  }, [slug, isAdmin, agentId]);

  // The previews are let go when the form closes: read through a ref, since the list grows after mount.
  const shownPhotos = useRef(photos);
  shownPhotos.current = photos;
  useEffect(() => () => shownPhotos.current.forEach((p) => URL.revokeObjectURL(p.url)), []);

  async function searchLocation() {
    setLocationNote("");
    if (locationQuery.trim().length < 3) {
      setLocationNote("Type at least 3 letters of the building or community.");
      return;
    }
    try {
      const found = await searchBayutLocations(slug, locationQuery.trim(), "Dubai");
      setLocations(found);
      if (found.length === 0) setLocationNote("Bayut has no place by that name. Try the community or building name.");
    } catch (err) {
      setLocationNote(readableError(err));
    }
  }

  const facts = useMemo(
    () => ({
      purpose: purpose || null,
      priceAed: num(priceAed),
      propertyType: propertyType || null,
      bedrooms: num(bedrooms),
      bathrooms: num(bathrooms),
      sizeSqft: num(sizeSqft),
      title: title || null,
      description: description || null,
      community: community || null,
      formASignedOn: formA || null,
      permitNumber: permitNumber || null,
      permitExpiresOn: permitExpires || null,
      agent: isAdmin && !agentId ? null : { id: agentId || "me", name: myName },
    }),
    [purpose, priceAed, propertyType, bedrooms, bathrooms, sizeSqft, title, description, community, formA, permitNumber, permitExpires, isAdmin, agentId, myName]
  );

  const missing = useMemo(() => {
    if (!ctx) return null;
    return listingMissing(
      facts,
      { today: ctx.today, orn: ctx.orn, agentBrn: ctx.agentBrn, agentActive: ctx.agentActive, photoCount: photos.length },
      { tokenSaved: ctx.bayutConnected, locationId: location?.id ?? null, userId: ctx.agentOnBayut ? 1 : null }
    );
  }, [facts, ctx, photos.length, location]);

  const canList = missing !== null && missing.length === 0 && ctx?.bayutConnected === true;
  const saveLabel = busy ? "Saving…" : canList ? "Save and list on Bayut" : "Save as draft";

  function addFiles(files: FileList | null) {
    if (!files) return;
    const next = [...files].filter((f) => f.type.startsWith("image/")).map((file) => ({ file, url: URL.createObjectURL(file) }));
    setPhotos((p) => [...p, ...next].slice(0, 30));
  }

  function movePhoto(i: number, by: -1 | 1) {
    if (saved.current && saved.current.uploaded > 0) return; // order is fixed once sent; change it on the card
    setPhotos((p) => {
      const to = i + by;
      if (to < 0 || to >= p.length) return p;
      const copy = [...p];
      [copy[i], copy[to]] = [copy[to]!, copy[i]!];
      return copy;
    });
  }

  function removePhoto(i: number) {
    if (saved.current && i < saved.current.uploaded) return;
    setPhotos((p) => {
      URL.revokeObjectURL(p[i]!.url);
      return p.filter((_, j) => j !== i);
    });
  }

  function payload(): AddUnitPayload {
    const ownerPart: AddUnitPayload["owner"] =
      owner?.kind === "picked"
        ? { contactId: owner.contactId }
        : owner?.kind === "linked"
          ? { name: owner.name, phone: owner.phone }
          : { name: newName.trim(), phone: newPhone, ...(newEmail.trim() ? { email: newEmail.trim() } : {}), ...(newNotes.trim() ? { notes: newNotes.trim() } : {}) };
    return {
      addKey: key.current,
      owner: ownerPart,
      unit: {
        reference: reference.trim(),
        purpose: purpose || null,
        propertyType: propertyType || null,
        bedrooms: num(bedrooms),
        bathrooms: num(bathrooms),
        sizeSqft: num(sizeSqft),
        furnishing: furnishing || null,
        priceAed: num(priceAed),
        cheques: purpose === "rent" ? num(cheques) : null,
        community: community.trim() || null,
        building: building.trim() || null,
        formASignedOn: formA || null,
        permitNumber: permitNumber.trim() || null,
        permitExpiresOn: permitExpires || null,
        title: title.trim() || null,
        description: description.trim() || null,
        titleAr: titleAr.trim() || null,
        descriptionAr: descriptionAr.trim() || null,
        ...(isAdmin && agentId ? { agentEmployeeId: agentId } : {}),
        ...(location ? { bayutLocationId: location.id, bayutLocationName: location.name } : {}),
      },
    };
  }

  async function save() {
    if (busy) return;
    if (!reference.trim()) {
      setMessage("Give the unit a reference (e.g. the building and unit number).");
      return;
    }
    setBusy(true);
    setMessage("");
    const wantList = canList;
    try {
      if (!saved.current) {
        const answer = await addUnitWithOwner(slug, payload());
        saved.current = { unitId: answer.unit.id, uploaded: answer.unit.photos.length };
        if (answer.ownerNote) setProgress(answer.ownerNote);
      }
      const done = saved.current;
      for (let i = done.uploaded; i < photos.length; i++) {
        setProgress(`Sending photo ${i + 1} of ${photos.length}…`);
        const shrunk = await shrinkTo(photos[i]!.file, PORTAL_PHOTO.longest, PORTAL_PHOTO.quality);
        if (!shrunk) throw new Error(`This browser cannot read ${photos[i]!.file.name}. Save it as a JPEG and remove it here.`);
        // Either way round since 19 Dec 2026: an upright phone photo is as good as a wide one.
        if (!bigEnoughForPortals(shrunk.width, shrunk.height)) {
          throw new Error(`${photos[i]!.file.name} is too small for the portals (${shrunk.width} × ${shrunk.height}; at least 800 × 600, or 600 × 800 upright). Remove it here.`);
        }
        await uploadUnitPhoto(slug, done.unitId, shrunk.blob);
        done.uploaded = i + 1;
      }
      if (wantList) {
        setProgress("Listing on Bayut…");
        try {
          await listUnitOnBayut(slug, done.unitId);
          onDone("Saved and sent to Bayut — the card is on Listing & ads. To change it later, open the card and Save: the change goes to Bayut by itself.", done.unitId);
        } catch (err) {
          onDone(`Saved as a draft on Classify unit. Not listed: ${readableError(err)}`, done.unitId);
        }
      } else {
        onDone(
          missing && missing.length > 0
            ? `Saved as a draft on Classify unit. Still missing: ${missing.join(", ")}.`
            : "Saved as a draft on Classify unit.",
          done.unitId
        );
      }
    } catch (err) {
      const reason = err instanceof Error && !/^API /.test(err.message) ? err.message : readableError(err);
      setMessage(saved.current ? `The unit is saved as a draft, but: ${reason} Press Save again to finish.` : reason);
    } finally {
      setBusy(false);
      setProgress("");
    }
  }

  if (step === 1) {
    return (
      <div className="wf-board-add au-form">
        <p className="au-steps" aria-label="Step 1 of 2">
          <b>1 Owner</b> · 2 Unit
        </p>
        <label htmlFor="au-owner-search">Find the owner — name or mobile</label>
        <input id="au-owner-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. Rashid or 050 123 4567" autoComplete="off" />
        {matches.length > 0 ? (
          <ul className="au-matches">
            {matches.map((m) => (
              <li key={m.contactId}>
                <button
                  type="button"
                  className={`au-match${owner && owner.kind !== "new" && ("contactId" in owner ? owner.contactId === m.contactId : owner.phone === m.phone) ? " on" : ""}`}
                  onClick={() =>
                    setOwner(m.inBook ? { kind: "picked", contactId: m.contactId, name: m.name } : { kind: "linked", name: m.name, phone: m.phone })
                  }
                >
                  <span>{m.name}</span>
                  <span className="au-dim">{m.inBook ? `+${m.phone}` : "Already an SFS client — will be linked"}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : query.trim().length >= 2 ? (
          <p className="wf-board-add-note">No owner found in your clients.</p>
        ) : null}
        <button type="button" className={`kit-btn au-new${owner?.kind === "new" ? " on" : ""}`} onClick={() => setOwner({ kind: "new" })}>
          + New owner
        </button>
        {owner?.kind === "new" ? (
          <div className="au-grid">
            <label>
              Name
              <input value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={120} />
            </label>
            <label>
              Mobile (WhatsApp)
              <input value={newPhone} onChange={(e) => setNewPhone(e.target.value)} inputMode="tel" placeholder="050 123 4567" />
            </label>
            <label>
              Email (optional)
              <input value={newEmail} onChange={(e) => setNewEmail(e.target.value)} type="email" />
            </label>
            <label className="au-wide">
              Notes (optional)
              <input value={newNotes} onChange={(e) => setNewNotes(e.target.value)} maxLength={1000} />
            </label>
            {newPhone.trim() && ownerWaId(newPhone) === null ? <p className="au-warn au-wide">That mobile number looks incomplete.</p> : null}
            <p className="wf-board-add-note au-wide">Nothing is sent to the owner.</p>
          </div>
        ) : null}
        <div className="wf-board-add-actions">
          <button type="button" className="kit-btn" onClick={onDismiss}>
            Cancel
          </button>
          <button type="button" className="kit-btn kit-btn-primary" disabled={!ownerReady} onClick={() => setStep(2)}>
            Next
          </button>
        </div>
      </div>
    );
  }

  const helperFacts = {
    purpose: purpose || null,
    propertyType: propertyType || null,
    bedrooms: num(bedrooms),
    bathrooms: num(bathrooms),
    sizeSqft: num(sizeSqft),
    furnishing: furnishing || null,
    community: community.trim() || null,
    building: building.trim() || null,
    priceAed: num(priceAed),
  };
  const isHome = propertyType === "" || ["apartment", "villa", "townhouse", "penthouse"].includes(propertyType);

  return (
    <div className="wf-board-add au-form">
      <p className="au-steps" aria-label="Step 2 of 2">
        1 Owner · <b>2 Unit</b> <span className="au-dim">— owner: {ownerLabel}</span>
      </p>

      <fieldset className="au-group">
        <legend>Basics</legend>
        <div className="au-radio">
          <label>
            <input type="radio" name="au-purpose" checked={purpose === "rent"} onChange={() => setPurpose("rent")} /> For rent
          </label>
          <label>
            <input type="radio" name="au-purpose" checked={purpose === "sale"} onChange={() => setPurpose("sale")} /> For sale
          </label>
        </div>
        <div className="au-grid">
          <label>
            Property type
            <select value={propertyType} onChange={(e) => setPropertyType(e.target.value as PropertyType | "")}>
              <option value="">Choose…</option>
              {PROPERTY_TYPES.map((t) => (
                <option key={t} value={t}>
                  {TYPE_LABEL[t]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Bedrooms (0 = studio)
            <input value={bedrooms} onChange={(e) => setBedrooms(e.target.value)} inputMode="numeric" />
          </label>
          {isHome ? (
            <label>
              Bathrooms
              <input value={bathrooms} onChange={(e) => setBathrooms(e.target.value)} inputMode="numeric" />
            </label>
          ) : null}
          <label>
            Size (sq ft)
            <input value={sizeSqft} onChange={(e) => setSizeSqft(e.target.value)} inputMode="numeric" />
          </label>
          <label>
            Furnishing
            <select value={furnishing} onChange={(e) => setFurnishing(e.target.value as (typeof FURNISHING)[number] | "")}>
              <option value="">Choose…</option>
              {FURNISHING.map((f) => (
                <option key={f} value={f}>
                  {FURNISHING_LABEL[f]}
                </option>
              ))}
            </select>
          </label>
          <label>
            {purpose === "sale" ? "Asking price (AED)" : "Yearly rent (AED)"}
            <input value={priceAed} onChange={(e) => setPriceAed(e.target.value)} inputMode="numeric" />
          </label>
          {purpose === "rent" ? (
            <label>
              Cheques
              <input value={cheques} onChange={(e) => setCheques(e.target.value)} inputMode="numeric" />
            </label>
          ) : null}
          <PriceCheck slug={slug} facts={helperFacts} />
        </div>
      </fieldset>

      <fieldset className="au-group">
        <legend>Location</legend>
        <div className="au-grid">
          <label>
            Community
            <input value={community} onChange={(e) => setCommunity(e.target.value)} placeholder="e.g. Dubai Marina" />
          </label>
          <label>
            Building (optional)
            <input value={building} onChange={(e) => setBuilding(e.target.value)} />
          </label>
          <label>
            Unit reference
            <input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="e.g. Marina Gate 1 – 1204" />
          </label>
        </div>
        {ctx?.bayutConnected ? (
          <div className="au-location">
            <label htmlFor="au-loc">Bayut location</label>
            {location ? (
              <p className="au-picked">
                {location.name}{" "}
                <button type="button" className="sa-link" onClick={() => setLocation(null)}>
                  Change
                </button>
              </p>
            ) : (
              <>
                <div className="au-row">
                  <input id="au-loc" value={locationQuery} onChange={(e) => setLocationQuery(e.target.value)} placeholder="Building or community" />
                  <button type="button" className="kit-btn" onClick={() => void searchLocation()}>
                    Search
                  </button>
                </div>
                {locations.length > 0 ? (
                  <ul className="au-matches">
                    {locations.slice(0, 8).map((l) => (
                      <li key={l.id}>
                        <button type="button" className="au-match" onClick={() => setLocation(l)}>
                          {l.name}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {locationNote ? <p className="au-warn">{locationNote}</p> : null}
              </>
            )}
          </div>
        ) : null}
      </fieldset>

      <fieldset className="au-group">
        <legend>Papers</legend>
        <div className="au-grid">
          <label>
            Form A signed
            <input type="date" value={formA} onChange={(e) => setFormA(e.target.value)} />
          </label>
          <label>
            Trakheesi permit number
            <input value={permitNumber} onChange={(e) => setPermitNumber(e.target.value)} />
          </label>
          <label>
            Permit expiry
            <input type="date" value={permitExpires} onChange={(e) => setPermitExpires(e.target.value)} />
          </label>
        </div>
      </fieldset>

      <fieldset className="au-group">
        <legend>Photos (at least 3 — the first is the cover)</legend>
        <input type="file" accept="image/*,.heic,.heif" multiple onChange={(e) => addFiles(e.target.files)} aria-label="Add photos" />
        {photos.length > 0 ? (
          <ul className="au-photos">
            {photos.map((p, i) => (
              <li key={p.url}>
                <img src={p.url} alt={i === 0 ? "Cover photo" : `Photo ${i + 1}`} />
                <span className="au-photo-bar">
                  {i === 0 ? <b>Cover</b> : <span>{i + 1}</span>}
                  <button type="button" aria-label="Earlier" onClick={() => movePhoto(i, -1)} disabled={i === 0}>
                    ←
                  </button>
                  <button type="button" aria-label="Later" onClick={() => movePhoto(i, 1)} disabled={i === photos.length - 1}>
                    →
                  </button>
                  <button type="button" aria-label="Remove" onClick={() => removePhoto(i)}>
                    ×
                  </button>
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </fieldset>

      <fieldset className="au-group">
        <legend>Title & description</legend>
        <ListingHelper
          slug={slug}
          facts={helperFacts}
          onWritten={(t, d, ar) => {
            setTitle(t);
            setDescription(d);
            if (ar.titleAr && ar.descriptionAr) {
              setTitleAr(ar.titleAr);
              setDescriptionAr(ar.descriptionAr);
            }
          }}
        />
        <label className="au-block">
          Title <span className="au-dim">({title.trim().length}/100)</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
        </label>
        <label className="au-block">
          Description <span className="au-dim">(at least 50 characters)</span>
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={6} />
        </label>
        {/* Bayut shows Arabic too (16 Dec 2026, listing plus): optional, filled by Write it for me. */}
        <label className="au-block">
          Arabic title <span className="au-dim">(optional, {titleAr.trim().length}/100)</span>
          <input value={titleAr} onChange={(e) => setTitleAr(e.target.value)} maxLength={100} dir="rtl" lang="ar" />
        </label>
        <label className="au-block">
          Arabic description <span className="au-dim">(optional)</span>
          <textarea value={descriptionAr} onChange={(e) => setDescriptionAr(e.target.value)} rows={6} dir="rtl" lang="ar" />
        </label>
        {/* The listing helper's check (10 Dec 2026): what Bayut would refuse, before it is sent. */}
        <ListingCheckList
          findings={listingCheck({
            purpose: helperFacts.purpose as "rent" | "sale" | null,
            propertyType: helperFacts.propertyType as Parameters<typeof listingCheck>[0]["propertyType"],
            bedrooms: helperFacts.bedrooms,
            city: "Dubai",
            permitNumber,
            title,
            description,
          })}
        />
      </fieldset>

      {isAdmin ? (
        <label className="au-block">
          Agent
          <select value={agentId} onChange={(e) => setAgentId(e.target.value)}>
            <option value="">Choose…</option>
            {(agents ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      <p className={`au-missing${missing && missing.length === 0 ? " ok" : ""}`} aria-live="polite">
        {missing === null
          ? "Checking what Bayut needs…"
          : missing.length === 0
            ? ctx?.bayutConnected
              ? "Ready for Bayut."
              : "Complete — Bayut is not connected yet, so it is saved as a draft."
            : `Still missing for Bayut: ${missing.join(", ")}.`}
      </p>
      {progress ? <p className="wf-board-add-note">{progress}</p> : null}
      {message ? (
        <p className="au-warn" role="alert">
          {message}
        </p>
      ) : null}
      <div className="wf-board-add-actions">
        <button type="button" className="kit-btn" onClick={() => setStep(1)} disabled={busy || saved.current !== null}>
          Back
        </button>
        <button type="button" className="kit-btn kit-btn-primary" onClick={() => void save()} disabled={busy}>
          {saveLabel}
        </button>
      </div>
    </div>
  );
}

