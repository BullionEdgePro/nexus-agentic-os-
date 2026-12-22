"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  AD_FILES,
  GROWTH_PERIODS,
  GROWTH_PERIOD_NAMES,
  SPEND_PLATFORMS,
  GROWTH_PLATFORM_NAMES,
  type AdFile,
  type BusinessSlug,
  type GrowthPeriod,
  type SpendPlatform,
  type WhereClientsComeFrom,
} from "@nexus/shared";
import { downloadAdFile, getAdSpend, getWhereClientsComeFrom, readableError, removeAdSpend, saveAdSpend, type AdSpendEntry } from "@/lib/api";
import { CardHead, aed, duration } from "./rem-dashboard";

/**
 * Where clients come from (22 Dec 2026), on a JurisPrime business's dashboard
 * for the owner: per ad platform, the leads, files, paid files and fees, the
 * month's ad spend and what each lead and each paying client cost; the lanes;
 * the cross-sell rate; the ad spend grid; and the ad files to upload to Google
 * and Meta. Small inline bars, the dashboard's own look.
 * Spec: docs/superpowers/specs/2026-12-22-juris-growth-design.md §3
 */

const DASH = "—";
const money = (v: number | null) => (v == null || v === 0 ? DASH : aed(v));
const minutes = (v: number | null) => (v == null ? DASH : duration(v * 60));
const count = (v: number) => v.toLocaleString("en-US");
const PLATFORM_TONE: Record<string, string> = { google: "#4285F4", meta: "#6366F1", tiktok: "#14B8A6", linkedin: "#0A66C2", other: "#94A3B8" };
type AudiencePlatform = "google" | "meta";
const AD_FILE_ORDER: AdFile[] = ["google-conversions", "meta-conversions", "audience-r3", "audience-r4", "audience-r6", "audience-r7", "audience-exclusion"];

/** The business's recent months, newest first (YYYY-MM), in Dubai's own time. */
export function recentMonths(now: Date, n: number): string[] {
  const local = new Date(now.getTime() + 4 * 3600e3);
  let y = local.getUTCFullYear();
  let m = local.getUTCMonth() + 1;
  const out: string[] = [];
  for (let i = 0; i < n; i += 1) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m -= 1;
    if (m === 0) [y, m] = [y - 1, 12];
  }
  return out;
}

const monthName = (month: string) =>
  new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T12:00:00Z`));

// ---- the card ---------------------------------------------------------------------------

export function WhereClientsCard(props: {
  data: WhereClientsComeFrom | null;
  period: GrowthPeriod;
  onPeriod: (p: GrowthPeriod) => void;
  onDownload: (file: AdFile, platform?: AudiencePlatform) => void;
  /** The file being made: "<file>" or "<file>:<platform>". */
  downloading?: string | null;
  spendOpen: boolean;
  onToggleSpend: () => void;
  /** The spend grid, shown when open. */
  spendEditor?: ReactNode;
  problem?: string;
  notice?: string;
}) {
  const d = props.data;
  const maxLeads = Math.max(1, ...(d?.platforms.map((p) => p.leads) ?? [0]));
  return (
    <section className="dash-card dash-where" aria-label="Where clients come from">
      <CardHead
        title="Where clients come from"
        sub={d ? `${d.periodName} · by the ad each client came from` : "Loading…"}
        about="Each client counts for the platform of their lead, else where they first came from, else a click-to-WhatsApp ad (Meta). Spend is what you enter for each month."
      >
        <label className="dash-period">
          <span>Period</span>
          <select aria-label="Where clients come from: period" value={props.period} onChange={(e) => props.onPeriod(e.target.value as GrowthPeriod)}>
            {GROWTH_PERIODS.map((p) => (
              <option key={p} value={p}>
                {GROWTH_PERIOD_NAMES[p]}
              </option>
            ))}
          </select>
        </label>
      </CardHead>

      {props.problem ? (
        <p className="dash-problem" role="alert">
          {props.problem}
        </p>
      ) : null}
      {props.notice ? (
        <p className="dash-small" role="status">
          {props.notice}
        </p>
      ) : null}

      {d ? (
        <>
          {!d.spendEntered ? (
            <p className="dash-where-hint">
              No ad spend entered for {d.periodName.toLowerCase()}. Enter it to see what each paying client cost.
            </p>
          ) : null}
          <div className="dash-where-scroll">
            <table className="dash-where-table">
              <thead>
                <tr>
                  <th scope="col">Platform</th>
                  <th scope="col">Leads</th>
                  <th scope="col">Files</th>
                  <th scope="col">Paid</th>
                  <th scope="col">Fees</th>
                  <th scope="col">Spend</th>
                  <th scope="col">Cost per lead</th>
                  <th scope="col">Cost per paying client</th>
                  <th scope="col" title="Median time from the lead coming in to its first contact">First contact</th>
                  <th scope="col" title="Quotes sent in the period, still unpaid after 3 days">Unpaid 3d+</th>
                  <th scope="col" title="Still unpaid after 14 days">14d+</th>
                </tr>
              </thead>
              <tbody>
                {d.platforms.map((p) => (
                  <tr key={p.platform}>
                    <th scope="row">
                      <span className="dash-where-name">{p.name}</span>
                      <span className="dash-bar-track" aria-hidden="true">
                        <span style={{ width: `${(p.leads / maxLeads) * 100}%`, background: PLATFORM_TONE[p.platform] ?? "#1C9EEB" }} />
                      </span>
                    </th>
                    <td>{count(p.leads)}</td>
                    <td>{count(p.filesOpened)}</td>
                    <td>{count(p.paidFiles)}</td>
                    <td>{money(p.feesAed)}</td>
                    <td>{money(p.spendAed)}</td>
                    <td>{money(p.costPerLeadAed)}</td>
                    <td>
                      <b>{money(p.costPerClientAed)}</b>
                    </td>
                    <td>{minutes(p.medianContactMinutes)}</td>
                    <td>{count(p.unpaid3)}</td>
                    <td>{count(p.unpaid14)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">All</th>
                  <td>{count(d.total.leads)}</td>
                  <td>{count(d.total.filesOpened)}</td>
                  <td>{count(d.total.paidFiles)}</td>
                  <td>{money(d.total.feesAed)}</td>
                  <td>{money(d.total.spendAed)}</td>
                  <td>{money(d.total.costPerLeadAed)}</td>
                  <td>
                    <b>{money(d.total.costPerClientAed)}</b>
                  </td>
                  <td>{minutes(d.total.medianContactMinutes)}</td>
                  <td>{count(d.total.unpaid3)}</td>
                  <td>{count(d.total.unpaid14)}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          <div className="dash-grid-2 dash-where-more">
            <div className="dash-subcard">
              <h3 className="dash-lane-name">By service lane</h3>
              {d.lanes.length ? (
                <table className="dash-where-table compact">
                  <thead>
                    <tr>
                      <th scope="col">Lane</th>
                      <th scope="col">Files</th>
                      <th scope="col">Paid</th>
                      <th scope="col">Fees</th>
                      <th scope="col">Unpaid 3d+</th>
                      <th scope="col">14d+</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.lanes.map((l) => (
                      <tr key={l.lane}>
                        <th scope="row">{l.name}</th>
                        <td>{count(l.filesOpened)}</td>
                        <td>{count(l.paidFiles)}</td>
                        <td>{money(l.feesAed)}</td>
                        <td>{count(l.unpaid3)}</td>
                        <td>{count(l.unpaid14)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="dash-small">No files opened, quoted or paid in this period.</p>
              )}
            </div>
            <div className="dash-subcard">
              <h3 className="dash-lane-name">Cross-sell</h3>
              {d.crossSell.rate != null ? (
                <>
                  <strong className="dash-big">{Math.round(d.crossSell.rate * 100)}%</strong>
                  <p className="dash-small">
                    {d.crossSell.crossSold} of {d.crossSell.clients} clients who first paid in this period paid for a second file within 90 days.
                  </p>
                </>
              ) : (
                <p className="dash-small">No client paid for the first time in this period.</p>
              )}
            </div>
          </div>
        </>
      ) : null}

      <div className="dash-where-tools">
        <button type="button" className="dash-btn soft small" aria-expanded={props.spendOpen} onClick={props.onToggleSpend}>
          {props.spendOpen ? "Close ad spend" : "Ad spend"}
        </button>
      </div>
      {props.spendOpen ? props.spendEditor : null}

      <details className="dash-where-files">
        <summary>Ad files</summary>
        <p className="dash-small">
          Phone and email are hashed; no names, matters, services or notes leave. Paid-client files cover the period picked above.
        </p>
        <ul>
          {AD_FILE_ORDER.map((file) => (
            <li key={file}>
              <span>
                <strong>{AD_FILES[file].label}</strong>
                <small>{AD_FILES[file].about}</small>
                <small>Upload in: {AD_FILES[file].upload}</small>
              </span>
              {file.startsWith("audience-") ? (
                // Google and Meta hash a phone differently, so each list comes in each one's own form.
                <span className="dash-where-pair">
                  {(["google", "meta"] as const).map((platform) => (
                    <button
                      key={platform}
                      type="button"
                      className="dash-btn quiet small"
                      disabled={props.downloading === `${file}:${platform}`}
                      onClick={() => props.onDownload(file, platform)}
                    >
                      {props.downloading === `${file}:${platform}` ? "Preparing…" : platform === "google" ? "For Google" : "For Meta"}
                    </button>
                  ))}
                </span>
              ) : (
                <button type="button" className="dash-btn quiet small" disabled={props.downloading === file} onClick={() => props.onDownload(file)}>
                  {props.downloading === file ? "Preparing…" : "Download"}
                </button>
              )}
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

// ---- the ad spend grid ------------------------------------------------------------------

type Drafts = Record<string, Partial<Record<SpendPlatform, string>>>;

export function AdSpendGrid(props: {
  months: string[];
  entries: AdSpendEntry[];
  /** Saves one month's changed cells; true when it worked. */
  onSave: (month: string, changes: Partial<Record<SpendPlatform, string>>) => Promise<boolean>;
  saving?: string | null;
}) {
  const stored = (month: string, platform: SpendPlatform) => props.entries.find((e) => e.month === month && e.platform === platform);
  const [drafts, setDrafts] = useState<Drafts>({});
  const shown = (month: string, platform: SpendPlatform) => drafts[month]?.[platform] ?? (stored(month, platform) ? String(stored(month, platform)!.amountAed) : "");
  const changed = (month: string) =>
    Object.fromEntries(
      SPEND_PLATFORMS.filter((p) => drafts[month]?.[p] !== undefined && drafts[month]![p] !== (stored(month, p) ? String(stored(month, p)!.amountAed) : "")).map((p) => [p, drafts[month]![p]!])
    ) as Partial<Record<SpendPlatform, string>>;

  return (
    <div className="dash-subcard dash-spend">
      <p className="dash-small">What you spent on ads each month, in AED. Leave a box empty for none.</p>
      <table className="dash-where-table compact">
        <thead>
          <tr>
            <th scope="col">Month</th>
            {SPEND_PLATFORMS.map((p) => (
              <th key={p} scope="col">
                {GROWTH_PLATFORM_NAMES[p]}
              </th>
            ))}
            <th scope="col" aria-label="Save" />
          </tr>
        </thead>
        <tbody>
          {props.months.map((month) => {
            const dirty = Object.keys(changed(month)).length > 0;
            return (
              <tr key={month}>
                <th scope="row">{monthName(month)}</th>
                {SPEND_PLATFORMS.map((p) => (
                  <td key={p}>
                    <label className="dash-spend-cell">
                      <span aria-hidden="true">AED</span>
                      <input
                        inputMode="decimal"
                        aria-label={`${GROWTH_PLATFORM_NAMES[p]} spend, ${monthName(month)}`}
                        value={shown(month, p)}
                        onChange={(e) => setDrafts((d) => ({ ...d, [month]: { ...d[month], [p]: e.target.value.trim() } }))}
                      />
                    </label>
                  </td>
                ))}
                <td>
                  <button
                    type="button"
                    className="dash-btn primary small"
                    disabled={!dirty || props.saving === month}
                    onClick={async () => {
                      if (await props.onSave(month, changed(month))) setDrafts((d) => ({ ...d, [month]: {} }));
                    }}
                  >
                    {props.saving === month ? "Saving…" : "Save"}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---- the loader -------------------------------------------------------------------------

export function WhereClientsSection({ slug }: { slug: BusinessSlug }) {
  const [period, setPeriod] = useState<GrowthPeriod>("this_month");
  const [data, setData] = useState<WhereClientsComeFrom | null>(null);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const [spendOpen, setSpendOpen] = useState(false);
  const [entries, setEntries] = useState<AdSpendEntry[]>([]);
  const [saving, setSaving] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);

  const load = useCallback(
    (p: GrowthPeriod) =>
      getWhereClientsComeFrom(slug, p)
        .then((r) => {
          setData(r.growth);
          setProblem("");
        })
        .catch((err: unknown) => setProblem(readableError(err, "Where clients come from could not be loaded."))),
    [slug]
  );
  useEffect(() => {
    void load(period);
  }, [load, period]);

  const loadSpend = useCallback(
    () =>
      getAdSpend(slug)
        .then((r) => setEntries(r.spend))
        .catch((err: unknown) => setProblem(readableError(err, "The ad spend could not be loaded."))),
    [slug]
  );
  useEffect(() => {
    if (spendOpen) void loadSpend();
  }, [spendOpen, loadSpend]);

  const save = async (month: string, changes: Partial<Record<SpendPlatform, string>>) => {
    setSaving(month);
    try {
      for (const [platform, value] of Object.entries(changes) as [SpendPlatform, string][]) {
        if (value === "") await removeAdSpend(slug, month, platform).catch(() => undefined);
        else await saveAdSpend(slug, month, platform, value);
      }
      setNotice(`Ad spend for ${monthName(month)} saved.`);
      setProblem("");
      await loadSpend();
      await load(period);
      return true;
    } catch (err) {
      setProblem(readableError(err, "The ad spend could not be saved."));
      return false;
    } finally {
      setSaving(null);
    }
  };

  const download = async (file: AdFile, platform?: AudiencePlatform) => {
    setDownloading(platform ? `${file}:${platform}` : file);
    try {
      await downloadAdFile(slug, file, period, platform);
      setNotice(`${AD_FILES[file].label}${platform ? (platform === "google" ? " (Google)" : " (Meta)") : ""}: downloaded.`);
      setProblem("");
    } catch (err) {
      setProblem(readableError(err, "That file could not be made."));
    } finally {
      setDownloading(null);
    }
  };

  return (
    <WhereClientsCard
      data={data}
      period={period}
      onPeriod={setPeriod}
      onDownload={(f, p) => void download(f, p)}
      downloading={downloading}
      spendOpen={spendOpen}
      onToggleSpend={() => setSpendOpen((o) => !o)}
      spendEditor={<AdSpendGrid months={recentMonths(new Date(), 6)} entries={entries} onSave={save} saving={saving} />}
      problem={problem}
      notice={notice}
    />
  );
}
