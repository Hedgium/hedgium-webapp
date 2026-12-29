"use client";

import React, { useMemo } from "react";
import { Info, TrendingUp } from "lucide-react";
import { formatMoneyIN } from "@/utils/formatNumber";
import type { E2PnlSummary } from "@/types/reports";
import NetPnlWithCosts, { e2NetPnl } from "@/components/reports/NetPnlWithCosts";

function formatDate(d: string) {
  return new Date(d).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

/** Local YYYY-MM-DD (browser TZ; app is IST-oriented). */
function toISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Calendar starts matching backend `build_pnl_summary` / FY quarter rules. */
function currentPeriodStarts(now = new Date()): {
  monthStart: string;
  quarterStart: string;
  ytdStart: string;
} {
  const year = now.getFullYear();
  const month = now.getMonth(); // 0-based
  const monthStart = toISODate(new Date(year, month, 1));

  const fyYear = month >= 3 ? year : year - 1; // Apr–Mar FY
  const ytdStart = toISODate(new Date(fyYear, 3, 1)); // 1 Apr

  let quarterStart: string;
  if (month >= 3) {
    const qIndex = Math.floor((month - 3) / 3);
    const startMonth = 3 + qIndex * 3; // Apr=3, Jul=6, Oct=9
    quarterStart = toISODate(new Date(year, startMonth, 1));
  } else {
    quarterStart = toISODate(new Date(year, 0, 1)); // Q4: 1 Jan
  }

  return { monthStart, quarterStart, ytdStart };
}

function periodDetail(
  calendarLabel: string,
  periodStart: string,
  e2JoinDate: string | null | undefined
): string {
  if (e2JoinDate && e2JoinDate > periodStart) {
    return `(E2 from ${formatDate(e2JoinDate)} → Till date)`;
  }
  return `(${calendarLabel})`;
}

function signedClass(value: number): string {
  if (value > 0) return "text-success";
  if (value < 0) return "text-error";
  return "text-base-content/75";
}

function formatPnlPct(pct: number | null | undefined): string {
  if (pct == null || Number.isNaN(pct)) return "—";
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(2)}%`;
}

function formatPnlAmount(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return "—";
  return formatMoneyIN(value);
}

function e1InfoTip(
  selfManaged: boolean,
  realised: number | null,
  mtm: number | null,
  dav: number | null
): string {
  const parts: string[] = [];
  if (selfManaged) parts.push("Self-managed.");
  if (dav != null) parts.push(`DAV: ₹${formatPnlAmount(dav)}`);
  if (mtm != null) parts.push(`MTM: ₹${formatPnlAmount(mtm)}`);
  if (realised != null) parts.push(`Realised: ₹${formatPnlAmount(realised)}`);
  return parts.join(" ");
}

/** E2 % base: margin avg when E1 is self-managed, else daily avg account value. */
function e2InfoTip(selfManaged: boolean, dav: number | null): string | undefined {
  if (dav == null || Number.isNaN(dav)) return undefined;
  const label = selfManaged ? "Margin Avg" : "Daily Avg";
  return `${label}: ₹${formatPnlAmount(dav)}`;
}

function pnlPctFromDav(
  pnl: number | null | undefined,
  dav: number | null | undefined
): number | null {
  if (pnl == null || Number.isNaN(pnl) || dav == null || !(dav > 0)) return null;
  return Math.round((pnl / dav) * 10000) / 100;
}

function netScaledPct(
  gross: number | null | undefined,
  charges: number | null | undefined,
  pct: number | null | undefined
): number | null {
  if (pct == null || Number.isNaN(pct)) return null;
  const net = e2NetPnl(gross, charges);
  if (net == null) return pct;
  const g = Number(gross);
  if (!Number.isFinite(g) || g === 0) return pct;
  return (pct * net) / g;
}

type PnlLine = {
  label: string;
  value: number | null;
  pct: number | null;
  emphasis?: boolean;
  nested?: boolean;
  infoTip?: string;
  gross?: number | null;
  charges?: number | null;
};

type E2PnlTile = {
  key: string;
  label: string;
  detail: string;
  lines: PnlLine[];
  highlight?: boolean;
};

export type PnlHeadingStats = {
  totalAccountValue: number | null;
  margin: number | null;
  availableCash: number | null;
};

export interface PnlSummarySectionProps {
  pnlSummary: E2PnlSummary;
  accountCreatedAt?: string | null;
  headingStats?: PnlHeadingStats | null;
}

const HEADING_STATS: { key: keyof PnlHeadingStats; label: string }[] = [
  { key: "totalAccountValue", label: "Total account value" },
  { key: "margin", label: "Margin" },
  { key: "availableCash", label: "Avl cash" },
];

export default function PnlSummarySection({
  pnlSummary,
  accountCreatedAt = null,
  headingStats = null,
}: PnlSummarySectionProps) {
  const e1JoinDate = pnlSummary.pnl_inception_date;
  const e2JoinDate =
    pnlSummary.e2_pnl_inception_date ?? pnlSummary.pnl_inception_date ?? null;

  const e2PnlTiles = useMemo((): E2PnlTile[] => {
    const selfManaged = pnlSummary.e1_hedgium_managed === false;
    const { monthStart, quarterStart, ytdStart } = currentPeriodStarts();
    const allTimeDetail = e2JoinDate
      ? `(E2 from ${formatDate(e2JoinDate)} → Till date)`
      : accountCreatedAt
        ? `(${formatDate(accountCreatedAt)} → Till date)`
        : "(Inception → Till date)";

    const buildLines = (
      e2: number,
      e2Pct: number | null | undefined,
      e2Charges: number | null | undefined,
      e2Dav: number | null | undefined,
      e1: number | null | undefined,
      e1Pct: number | null | undefined,
      combined: number | null | undefined,
      e1Realised: number | null | undefined,
      e1Mtm: number | null | undefined,
      e1Dav: number | null | undefined,
      e1Inception: string | null | undefined,
      e1Equity: number | null | undefined,
      e1Mf: number | null | undefined
    ): PnlLine[] => {
      const charges = e2Charges ?? 0;
      const e2NetPct = netScaledPct(e2, charges, e2Pct);
      const lines: PnlLine[] = [
        {
          label: "E2",
          value: e2NetPnl(e2, charges),
          pct: e2NetPct,
          gross: e2,
          charges,
          infoTip: e2InfoTip(selfManaged, e2Dav ?? null),
        },
      ];
      if (e1 != null) {
        const equityValue = e1Equity ?? e1;
        const equityPct = pnlPctFromDav(equityValue, e1Dav ?? null);
        const tipParts = [
          e1InfoTip(selfManaged, e1Realised ?? null, e1Mtm ?? null, e1Dav ?? null),
        ];
        if (e1Inception) tipParts.push(`From ${formatDate(e1Inception)}`);
        const infoTip = tipParts.filter(Boolean).join(" ");
        const totalPct =
          e1Pct != null || e2NetPct != null
            ? Math.round(((e1Pct ?? 0) + (e2NetPct ?? 0)) * 100) / 100
            : null;
        lines.push({
          label: "E1",
          value: e1,
          pct: e1Pct ?? null,
          infoTip: infoTip || undefined,
        });
        if (e1Mf != null) {
          lines.push(
            {
              label: "Equity",
              value: equityValue,
              pct: equityPct,
              nested: true,
            },
            {
              label: "MF",
              value: e1Mf,
              pct: pnlPctFromDav(e1Mf, e1Dav ?? null),
              nested: true,
            }
          );
        }
        lines.push({
          label: "Total",
          value: combined != null ? e2NetPnl(combined, charges) : null,
          pct: totalPct,
          gross: combined ?? null,
          charges,
          emphasis: true,
        });
      }
      return lines;
    };

    return [
      {
        key: "month",
        label: "Monthly (Current)",
        detail: periodDetail(pnlSummary.month, monthStart, e2JoinDate),
        lines: buildLines(
          pnlSummary.pnl ?? 0,
          pnlSummary.pnl_pct,
          pnlSummary.charges,
          pnlSummary.month_dav,
          pnlSummary.e1_month_pnl,
          pnlSummary.e1_month_pnl_pct,
          pnlSummary.combined_month_pnl,
          pnlSummary.e1_month_realised,
          pnlSummary.e1_month_mtm,
          pnlSummary.e1_month_dav ?? pnlSummary.month_dav,
          e1JoinDate,
          pnlSummary.e1_month_equity_pnl,
          pnlSummary.e1_month_mf_pnl
        ),
      },
      {
        key: "quarter",
        label: "Quarterly (Current)",
        detail: periodDetail(pnlSummary.quarter, quarterStart, e2JoinDate),
        lines: buildLines(
          pnlSummary.quarter_pnl ?? 0,
          pnlSummary.quarter_pnl_pct,
          pnlSummary.quarter_charges,
          pnlSummary.quarter_dav,
          pnlSummary.e1_quarter_pnl,
          pnlSummary.e1_quarter_pnl_pct,
          pnlSummary.combined_quarter_pnl,
          pnlSummary.e1_quarter_realised,
          pnlSummary.e1_quarter_mtm,
          pnlSummary.e1_quarter_dav ?? pnlSummary.quarter_dav,
          e1JoinDate,
          pnlSummary.e1_quarter_equity_pnl,
          pnlSummary.e1_quarter_mf_pnl
        ),
      },
      {
        key: "ytd",
        label: "YTD (Current)",
        detail: periodDetail(pnlSummary.fy, ytdStart, e2JoinDate),
        lines: buildLines(
          pnlSummary.ytd_pnl ?? 0,
          pnlSummary.ytd_pnl_pct,
          pnlSummary.ytd_charges,
          pnlSummary.ytd_dav,
          pnlSummary.e1_ytd_pnl,
          pnlSummary.e1_ytd_pnl_pct,
          pnlSummary.combined_ytd_pnl,
          pnlSummary.e1_ytd_realised,
          pnlSummary.e1_ytd_mtm,
          pnlSummary.e1_ytd_dav ?? pnlSummary.ytd_dav,
          e1JoinDate,
          pnlSummary.e1_ytd_equity_pnl,
          pnlSummary.e1_ytd_mf_pnl
        ),
        highlight: true,
      },
      {
        key: "all_time",
        label: "All time",
        detail: allTimeDetail,
        lines: buildLines(
          pnlSummary.all_time_pnl ?? 0,
          pnlSummary.all_time_pnl_pct,
          pnlSummary.all_time_charges,
          pnlSummary.all_time_dav,
          pnlSummary.e1_all_time_pnl,
          pnlSummary.e1_all_time_pnl_pct,
          pnlSummary.combined_all_time_pnl,
          pnlSummary.e1_all_time_realised,
          pnlSummary.e1_all_time_mtm,
          pnlSummary.e1_all_time_dav ?? pnlSummary.all_time_dav,
          e1JoinDate,
          pnlSummary.e1_all_time_equity_pnl,
          pnlSummary.e1_all_time_mf_pnl
        ),
      },
    ];
  }, [pnlSummary, accountCreatedAt, e1JoinDate, e2JoinDate]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="flex items-center gap-2">
          <TrendingUp className="h-5 w-5 shrink-0 text-primary" aria-hidden />
          <h2 className="text-xl font-semibold tracking-tight text-base-content md:text-2xl">
            PnL
          </h2>
        </div>
        {headingStats ? (
          <dl className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            {HEADING_STATS.map((stat) => (
              <div key={stat.key} className="flex items-baseline gap-1.5">
                <dt className="text-xs text-base-content/60">{stat.label}</dt>
                <dd className="m-0 text-sm font-semibold tabular-nums text-base-content">
                  {formatMoneyIN(headingStats[stat.key], { decimals: 0 })}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {e2PnlTiles.map((tile) => (
          <div
            key={tile.key}
            className={
              tile.highlight
                ? "relative z-0 hover:z-20 focus-within:z-20 rounded-2xl border border-primary/20 bg-gradient-to-br from-primary/10 to-base-100/80 p-4"
                : "relative z-0 hover:z-20 focus-within:z-20 rounded-2xl border border-base-300/60 bg-base-200/35 p-4"
            }
          >
            <dt className="mb-2 text-xs font-medium uppercase tracking-wider text-base-content">
              {tile.label}
            </dt>
            <dd className="m-0 space-y-1.5">
              {tile.lines.map((line) => (
                <div
                  key={line.label}
                  className={`flex items-baseline justify-between gap-2 ${
                    line.emphasis ? "border-t border-base-300/50 pt-1.5" : ""
                  } ${line.nested ? "pl-3" : ""}`}
                >
                  <span
                    className={`inline-flex items-center gap-0.5 shrink-0 text-[11px] font-medium uppercase tracking-wide ${
                      line.emphasis
                        ? "text-base-content/80"
                        : line.nested
                          ? "text-base-content/45"
                          : "text-base-content/55"
                    }`}
                  >
                    {line.label}
                    {line.infoTip ? (
                      <button
                        type="button"
                        className="tooltip tooltip-right z-30 cursor-pointer inline-flex text-base-content/45 hover:text-base-content/70 before:z-30 before:max-w-[14rem] before:text-left before:whitespace-normal before:px-3 before:py-2 before:normal-case before:tracking-normal after:z-30"
                        data-tip={line.infoTip}
                        aria-label={line.infoTip}
                      >
                        <Info className="h-3 w-3" strokeWidth={2.5} aria-hidden />
                      </button>
                    ) : null}
                  </span>
                  <div className="min-w-0 text-right">
                    {line.gross != null ? (
                      <NetPnlWithCosts
                        gross={line.gross}
                        charges={line.charges ?? 0}
                        dropdownLeft={tile.key !== "month" && tile.key !== "ytd"}
                        className={
                          line.emphasis
                            ? "text-base font-bold leading-tight md:text-lg"
                            : "text-sm font-semibold leading-tight"
                        }
                      />
                    ) : (
                      <div
                        className={`tabular-nums leading-tight ${
                          line.emphasis ? "text-base font-bold md:text-lg" : "text-sm font-semibold"
                        } ${
                          line.value == null ? "text-base-content/45" : signedClass(line.value)
                        }`}
                      >
                        {formatPnlAmount(line.value)}
                      </div>
                    )}
                    <div
                      className={`text-[11px] font-semibold tabular-nums ${
                        line.pct == null ? "text-base-content/45" : signedClass(line.pct)
                      }`}
                    >
                      {formatPnlPct(line.pct)}
                    </div>
                  </div>
                </div>
              ))}
            </dd>
            <dd className="m-0 mt-2 text-[11px] leading-snug text-base-content/70">
              {tile.detail}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-base-content/70">
        {`E2 is strategy PnL, net of costs${e2JoinDate ? `, from ${formatDate(e2JoinDate)}` : ""}. E1 is CNC equity plus mutual funds`}
        {pnlSummary.e1_hedgium_managed === false ? (
          <span className="text-warning"> (self-managed)</span>
        ) : null}
        {`${e1JoinDate ? `, from ${formatDate(e1JoinDate)}` : ""}. Total is both, for the current month, quarter, FY, and all time.`}
      </p>
    </div>
  );
}
