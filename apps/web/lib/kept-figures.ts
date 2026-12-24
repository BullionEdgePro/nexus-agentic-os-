/**
 * The few figures a header tab shows (24 Dec 2026), kept for this visit so that
 * every page does not ask for them again. Each tab has its own drawer: one
 * figure for each business, and an event that tells the tab of a new one.
 */
export interface Kept<T> {
  read(raw: string | null): Record<string, T>;
  keep(slug: string, figure: T): void;
  drop(slug: string): void;
  stored(slug: string): T | null;
}

export function keptFigures<T>(key: string, event: string, isReal: (value: unknown) => value is T): Kept<T> {
  /** By business, read defensively: storage may hold anything. */
  const read = (raw: string | null): Record<string, T> => {
    try {
      const kept: unknown = JSON.parse(raw || "{}");
      if (typeof kept !== "object" || kept === null || Array.isArray(kept)) return {};
      return Object.fromEntries(Object.entries(kept).filter((entry): entry is [string, T] => isReal(entry[1])));
    } catch {
      return {};
    }
  };
  const change = (slug: string, figure: T | null): void => {
    try {
      const kept = read(window.sessionStorage.getItem(key));
      if (figure) kept[slug] = figure;
      else delete kept[slug];
      window.sessionStorage.setItem(key, JSON.stringify(kept));
    } catch {
      /* blocked storage: the tab shows its name alone */
    }
    window.dispatchEvent(new CustomEvent(event, { detail: slug }));
  };
  return {
    read,
    keep: change,
    drop: (slug) => change(slug, null),
    stored: (slug) => {
      try {
        return read(window.sessionStorage.getItem(key))[slug] ?? null;
      } catch {
        return null;
      }
    },
  };
}
