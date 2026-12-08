/**
 * A staff member can be one business's admin (8 Dec 2026, migration 119). The
 * API decides what they get -- the whole of their own business, never another --
 * and these say so on the screens. Pure, so they can be tested.
 * Spec: docs/superpowers/specs/2026-12-08-business-admin-design.md
 */

/** The menu foot: who is signed in, and how much they see. */
export function railFootLabel(
  role: "operator" | "employee",
  me: { businessAdmin?: boolean; businessName?: string | null } | null
): { name: string; role: string } {
  if (role === "operator") return { name: "Admin", role: "All businesses" };
  if (me?.businessAdmin === true) {
    const business = me.businessName?.trim() || null;
    return business
      ? { name: `${business} admin`, role: `All of ${business}` }
      : { name: "Business admin", role: "All of your business" };
  }
  return { name: "Staff", role: "Your own work" };
}

/**
 * The Chat folder left out: a staff member's list holds only their own chats,
 * so "Unassigned" would always be empty; an admin owns no chats, so "My chats"
 * would be. A business admin has both.
 */
export function hiddenFolder(myEmployeeId: string | null, businessAdmin: boolean): "unassigned" | "mine" | null {
  if (!myEmployeeId) return "mine";
  return businessAdmin ? null : "unassigned";
}

/** The team-member filter: the admin's, and a business admin's. */
export function showsOwnerFilter(myEmployeeId: string | null, businessAdmin: boolean): boolean {
  return !myEmployeeId || businessAdmin;
}
