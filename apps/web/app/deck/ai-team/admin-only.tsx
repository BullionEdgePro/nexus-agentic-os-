import Link from "next/link";

/**
 * What anybody but the admin account gets from the header's two pages when they
 * open one by its address. The server refuses their figures as well; with this
 * the page does not ask for them.
 */
export function AdminOnly() {
  return (
    <div className="ait-wake">
      <div>
        <h2>This page is for the admin account only</h2>
        <p>Your own work is on your dashboard.</p>
      </div>
      <Link href="/deck">Open the dashboard</Link>
    </div>
  );
}
