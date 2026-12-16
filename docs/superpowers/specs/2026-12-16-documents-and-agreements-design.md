# Customer documents and agreements with e-sign (REM piece D) — 16 Dec 2026

## Why
REM CRM keeps a customer's papers on the customer (ID, offer, contract) and
lets the agent fill the RERA forms (A: seller and agent, B: buyer and agent,
F: buyer and seller) from the CRM, signed on the phone. The owner asked for
every REM feature in Nexus for SFS. Nexus had no file store for customers and
no way to sign anything.

## What it does
### Documents
- **On a customer** (in the deal window): Emirates ID, passport, visa, offer,
  contract, title deed, NOC, other. **On a unit** (in the unit window): floor
  plan, brochure, title deed, NOC, other.
- PDF, JPEG, PNG or WebP only, checked by the file's own first bytes, not its
  name; at most 10 MB each and 50 live documents per customer or unit.
- Who: an admin, the customer's own agent, or the unit's agent. Remove keeps
  the row (removed_at / removed_by) so nothing a customer handed over silently
  disappears; removed files are no longer served.
- Stored in the database like unit photos (bytea), read before the business's
  transaction opens (same gate as photos), served `no-store`, as a download.

### Agreements (RERA Form A / B / F and the business's own forms)
- **Templates.** Every business starts with three: Form A (seller and agent —
  listing), Form B (buyer and agent), Form F (buyer and seller — MOU). Each is a
  list of fields, signer roles and a Terms text. An admin can edit a template's
  name, fields, signers and terms, and make new ones (the **form builder**):
  fields are text, long text, number, money (AED), or date, marked required or not.
- **Nexus does not ship DLD's official wording.** The built-in Terms say to
  paste the business's current DLD terms; the admin does this once per template.
- **Making an agreement from a deal**: choose a template; fields fill from the
  card (client name, phone, email, unit reference, building, community, type,
  bedrooms, size, price, agent name and BRN, business name and ORN, today); the
  agent corrects them; signers are filled from the card (the client, the unit
  owner, the agent) and can be changed. "Send for signing" freezes the content
  and makes one private link per signer (30 days), each sendable on WhatsApp.
- **Signing on the phone** (`/sign/<token>`, no sign-in): the whole agreement,
  "Type your full name", a finger signature pad, "I agree to sign this
  electronically", Sign. Kept: the drawn signature (PNG ≤ 300 KB), the typed
  name, time, IP and browser, and a SHA-256 of the frozen content. When every
  signer has signed, the agreement is Signed and the agent is alerted.
- **The signed copy** prints from the browser (`/agreement/<view token>`, staff
  only get that link) with each signature, name, time and the content hash.
- **Void**: an admin or the agreement's maker can void a draft or sent
  agreement; its links stop working. A signed agreement cannot be changed.

## Data (migration 124)
`customer_documents`, `agreement_templates`, `agreements`, `agreement_signers`
— RLS by business, no delete grants. Tokens 43 characters, random.

## Not in this piece
- Registering the agreement with DLD (Trakheesi / Dubai REST) — still done there.
- Identity checks on signers (UAE PASS); a typed name + drawn signature + link
  sent to the signer's own phone is the evidence kept.
- OCR of IDs.

## Calls made while building
- Documents go in the database, like photos: one store, backed up with the data.
- A template edit never changes an agreement already made from it.
- The signing link answers one 404 for every reason (unknown, voided, expired).

## Calls made while building (16 Dec 2026)
- Addresses: documents at `/api/organizations/:slug/documents/{contact|unit}/:ownerId` (list, add) and `/documents/:id` (download, remove); forms at `/agreement-templates`; agreements at `/deals/:dealId/agreements` and `/agreements/:id` (+ `/send`, `/void`). Public: `/agreements/sign/:token` (read, sign), `/agreements/copy/:token` (the copy), `/agreements/:token/signatures/:signerId` (a signature picture, for a signer's or the copy's token).
- A document is read by its own gate before the tenant transaction (`document-upload.ts`, field `file` plus `kind`), the same way as unit photos.
- Downloads are always `attachment` with `nosniff`, never shown inline.
- Every staff member sees the form list (to start an agreement); only an admin saves a form.
- A signer role nobody on the card fills is named after itself; sending refuses it until the agent writes the person in.
- The signed copy is opened by the agreement's view token, so the agent can share it; it is withheld once voided.
- The signer's IP is the first `X-Forwarded-For` address as the proxy passes it on — evidence, not proof.
- The agent is alerted by phone push when the last signer signs; no WhatsApp alert (needs an approved template).
- The Agreements page (Work menu) holds the forms; agreements themselves live in each deal's window.
