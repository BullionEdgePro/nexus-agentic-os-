/**
 * A business's calendar day of an instant, as YYYY-MM-DD, in its own time zone.
 *
 * One formatter per time zone, kept (audit 19 Dec 2026, C8): the dashboards
 * built a new Intl.DateTimeFormat for every date inside loops over days and
 * files, tens of thousands per load on a 90-day period.
 */
const formatters = new Map<string, Intl.DateTimeFormat>();

export function businessDay(iso: string | number | Date, timeZone: string): string {
  let format = formatters.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
    formatters.set(timeZone, format);
  }
  return format.format(new Date(iso));
}
