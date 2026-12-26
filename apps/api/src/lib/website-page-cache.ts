/**
 * The agency website's built pages, each kept for a minute (moved here 26 Dec
 * 2026 so the off-plan routes can drop them too: a project switched off the
 * website leaves it at once).
 */
const PAGE_TTL_MS = 60_000;
const pages = new Map<string, { at: number; page: Promise<unknown> }>();

export function cachedWebsitePage<T>(slug: string, build: () => Promise<T>): Promise<T> {
  const hit = pages.get(slug);
  if (hit && Date.now() - hit.at < PAGE_TTL_MS) return hit.page as Promise<T>;
  if (pages.size > 500) pages.clear();
  const page = build();
  pages.set(slug, { at: Date.now(), page });
  page.catch(() => pages.delete(slug));
  return page;
}

export function forgetWebsitePages(slug?: string) {
  if (slug) pages.delete(slug);
  else pages.clear();
}
