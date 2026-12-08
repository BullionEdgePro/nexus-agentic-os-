# A staff member can be one business's admin (8 Dec 2026)

The owner: "make pooja admin of sfs international realestate only no other company be reliable and smart doing it".

## Why not an admin account

An admin account (`admins`, session role `operator`) owns every business: Zipicka, Juris Prime, Juris Prime Legal, SFS International, ABR Advocates. Making Pooja one would hand her the other four. Nexus has no per-business admin, so this adds one.

## The design

- **Flag, not role.** `employees.is_business_admin boolean not null default false` (migration 119). Pooja keeps her staff record, her sign-in code and her session role `employee`.
- **Read on every request, never from the token.** `requireAuth` already reads the signed-in person's staff record on every request (`sessionHolderIsActive`, the "removed = signed out at once" check). The same lookup now also returns the flag, and `requireAuth` sets `scope.businessAdmin`. A token cannot carry it (the decoder builds the scope field by field), so it cannot be forged. Turning it off takes effect on her next click. The inbox live stream reads it at connect and on its one-minute re-check.
- **Her business cannot widen.** She stays an `employee` scope, so every existing business lock still applies unchanged:
  - `requireTenantScope` refuses any slug but SFS's;
  - `requireConversationScope` refuses another business's chat;
  - slug routes run in SFS's row-level-security transaction;
  - `operatorOnly` refuses every cross-business route.
  The flag only removes the "only your own" narrowing inside SFS.
- **One helper decides.** `seesWholeBusiness(scope)` = operator, or an employee with `businessAdmin === true`. Each place that narrows staff to their own work asks it.
- **The owner turns it on and off.** A switch on Team, per staff member: an admin-account (`operator`) route only. A business admin can never grant it, to herself or anyone.

## What an SFS admin can do (SFS only)

| Area | Staff today | SFS admin |
|---|---|---|
| Chat (inbox) | own chats | every SFS chat, including unassigned ones; open, reply, assign or reassign to SFS staff, add colleagues; live updates for all of them |
| Needs attention | own list | the whole SFS list |
| Customers, Clients | own book | every SFS customer; import into any SFS colleague's book |
| Tasks, Appointments | own | all of SFS |
| Search | own clients and tasks | all of SFS |
| Workflow board, Bayut page | own units and deals | every SFS unit and deal, with the edits staff can make |
| Leads, a colleague's chats | own | any SFS colleague |

## What stays the owner's (admin accounts only)

Each of these was a choice. The recommendation was adopted under the owner's standing rule ("go with my recommendation"); any can be opened later on request.

1. **Other businesses**: everything. Not a choice.
2. **Team management**: add, remove or restore staff, sign-in codes, rota hours, WhatsApp numbers and setup, campaign readiness. *Recommendation: owner only.* Sign-in codes come only from the owner (standing rule), and a removed person's access is the owner's to decide.
3. **Bulk messaging**: *Recommendation: owner only for now.* Sends cost SFS money, and the Bulk screen and API serve every business.
4. **Portal settings**: Bayut and Property Finder tokens, agent links, the Bayut import switch, card settings and licences. *Recommendation: owner only.* These are secrets and paid accounts.
5. **Exports and erasing a customer's memory**: the whole customer base leaving Nexus. *Recommendation: owner only.*
6. **Platform and configuration screens**: platform checks, HQ, metrics, activity, quality, links, broadcasts, catalog, channels, automations, the agent, admin accounts, Staff work monitor, phone alerts for every chat. Owner only: cross-business or configuration.

## What she sees

She keeps the staff screens: Chat, Needs attention, Bayut, Workflow and so on. They show all of SFS because the API now answers with all of SFS:
- **Chat** also gets the Unassigned folder and the owner filter.
- **The menu foot** reads "SFS admin · All of SFS" instead of "Staff · Your own work".
- **"View as staff"** (an owner previewing) is never a business admin.

## Adding staff, and every Bayut listing (8 Dec 2026, second ask)

The owner: "pooja can add new staff member on sfs international also see all posting in bayut and dubizle".

- **Add a colleague.** On her Team page (the staff directory), a business admin adds someone to her own business: name, job title, WhatsApp number, email. The AI twin's settings stay the owner's; the newcomer gets the defaults. Another business: refused (requireTenantScope, and the route checks again).
- **A sign-in nobody else uses.** Sign-in looks a person up by email or staff code across EVERY business and refuses two matches. So her newcomer's email and staff code must be used by nobody, in any business, active or not; a made-up code skips to `name-2`, `name-3`… An admin account's email is refused too (it would be linked to that admin's seat).
- **The first sign-in code only.** She can give a code to someone who has never had one, in one statement (`setFirstAccessCodeHash`), so two presses cannot both win. Never to a colleague who already signs in (that would let her become them), an admin account's seat, a business admin, or herself. Her Team list says who is waiting (`canGiveFirstCode`, a yes/no, never the code).
- **Still the owner's:** removing or restoring someone, a new code for a lost one, rota and WhatsApp setup, and Make admin.
- **Bayut / dubizzle.** Her board already holds every SFS unit (`seesAll`), so the Bayut page lists every listing of the business, and the live listings open for her. The page now says so ("Every Bayut listing on the board", not "Your listings"). Bringing listings in from Bayut, and Portal settings, stay the owner's.

## Proof

- **API tests against a real database.** Each one signs a real cookie through `requireAuth`, with routes mounted as in index.ts.
  - With the flag on, the staff member gets the whole of their own business on every row of the table above.
  - With the flag on, the same session is refused another business on every slug route and on a conversation id from another business. Every `operatorOnly` prefix is refused, as are the owner-only routes in list items 2-6.
  - The flag is read from the database: a token claiming `businessAdmin` grants nothing, and turning the flag off ends it on the next request.
  - Only an admin account can set the flag.
- **Web tests:** the menu foot, and the Chat screen's folders for a business admin.
