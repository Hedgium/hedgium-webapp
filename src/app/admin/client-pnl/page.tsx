"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { authFetch } from "@/utils/api";
import { formatMoneyIN } from "@/utils/formatNumber";
import useAlert from "@/hooks/useAlert";
import { Profile } from "@/types/profile";
import { LiveHolding } from "@/types/positions";
import { RefreshCw, Search, BarChart3, Info, Users, TrendingUp, Wallet, ArrowDown, ArrowUp, ArrowUpDown, Check, Plus } from "lucide-react";
import { USER_ROLE_FILTER_OPTIONS, userRoleLabel } from "@/constants/userRoles";
import NetPnlWithCosts from "@/components/reports/NetPnlWithCosts";
import FirmRoiPanel from "@/components/admin/FirmRoiPanel";
import CashFlowPanel from "@/components/admin/CashFlowPanel";
import AddToStrategyModal, {
  type AddToStrategyTarget,
} from "@/components/admin/AddToStrategyModal";
import { ENGINE1_RISKS, ENGINE1_RISK_LABELS, type Engine1Risk } from "@/types/engine1";

type ClientPnlTab = "clients" | "performance" | "cashflow";

const CLIENT_PNL_TABS: {
  id: ClientPnlTab;
  label: string;
  icon: typeof Users;
}[] = [
  { id: "clients", label: "Clients", icon: Users },
  { id: "performance", label: "Performance", icon: TrendingUp },
  { id: "cashflow", label: "Cash flow", icon: Wallet },
];

type PnlSummary = {
  month: string;
  quarter: string;
  fy?: string;
  week?: string;
  week_pnl?: number;
  pnl: number;
  charges?: number;
  quarter_pnl: number;
  quarter_charges?: number;
  ytd_pnl: number;
  ytd_charges?: number;
  all_time_pnl?: number;
  e1_all_time_realised?: number | null;
};

type LiveMargin = {
  available_cash: number;
  utilised_total: number;
  net: number;
  total_account_cash?: number | null;
};

type ClientPnlRow = {
  profileId: number;
  clientId: string;
  userEmail: string;
  userRole?: string | null;
  brokerName: string;
  brokerLoggedIn: boolean;
  readyForTrade: boolean;
  riskProfile: string | null;
  pnlInceptionDate: string | null;
  e2PnlInceptionDate: string | null;
  lastTradeDays: number | null;
  marginEquity: number | null;
  strategiesRunning: number;
  strategiesTotal: number;
  lastStrategyReceivedDays: number | null;
  /** Calendar days since profile.created_at. Shown when no strategy has been received. */
  profileCreatedDays: number | null;
  status: "idle" | "loading" | "done" | "error";
  error?: string;
  engine1Total: number | null;
  engine1Pnl: number | null;
  engine1EquityPnl: number | null;
  engine1MfPnl: number | null;
  engine2: PnlSummary | null;
  margin: LiveMargin | null;
};

type MarginFilter = "" | "25L" | "50L" | "75L";
type ReadyForTradeFilter = "" | "true" | "false";

const MARGIN_FILTER_THRESHOLDS: Record<Exclude<MarginFilter, "">, number> = {
  "25L": 2_500_000,
  "50L": 5_000_000,
  "75L": 7_500_000,
};

const BROKER_FILTER_OPTIONS = [
  { value: "", label: "All brokers" },
  { value: "SHOONYA", label: "Shoonya" },
  { value: "ZERODHA", label: "Zerodha" },
  { value: "KOTAKNEO", label: "Kotak Neo" },
  { value: "IIFLCAPITAL", label: "IIFL Capital" },
  { value: "PROSTOCKS", label: "ProStocks" },
  { value: "SHAREINDIA", label: "Share India" },
  { value: "PAPER", label: "Paper" },
] as const;

const PLAN_FILTER_OPTIONS = [
  { value: "", label: "All plans" },
  { value: "FREE", label: "Free" },
  { value: "BASIC", label: "Basic" },
  { value: "MASTERS", label: "Masters" },
  { value: "LEGENDS", label: "Legends" },
] as const;

type SortKey =
  | "clientId"
  | "risk"
  | "lastTradeDays"
  | "strategiesRunning"
  | "lastStrategyReceivedDays"
  | "utilisedMargin"
  | "engine1Total"
  | "availableCash"
  | "totalAc"
  | "engine1Pnl"
  | "e2Ytd"
  | "e2Quarter"
  | "e2Month"
  | "availableMargin";

type SortDir = "asc" | "desc";

const RISK_SORT_ORDER: Record<string, number> = {
  LOW: 0,
  MEDIUM: 1,
  HIGH: 2,
};

const ALL_RISKS = new Set<Engine1Risk>(ENGINE1_RISKS);

function asRisk(value: string | null | undefined): Engine1Risk | null {
  const upper = (value || "").trim().toUpperCase();
  if (upper === "LOW" || upper === "MEDIUM" || upper === "HIGH") return upper;
  return null;
}

function riskBadgeClass(risk: Engine1Risk | null): string {
  if (risk === "HIGH") return "badge-error";
  if (risk === "MEDIUM") return "badge-warning";
  if (risk === "LOW") return "badge-success";
  return "badge-ghost";
}

function sortValue(row: ClientPnlRow, key: SortKey): number | string | null {
  switch (key) {
    case "clientId":
      return row.clientId.toLowerCase();
    case "risk": {
      const risk = asRisk(row.riskProfile);
      return risk != null ? RISK_SORT_ORDER[risk] : null;
    }
    case "lastTradeDays":
      return row.lastTradeDays;
    case "strategiesRunning":
      return row.strategiesRunning;
    case "lastStrategyReceivedDays":
      return lastRecvDays(row);
    case "utilisedMargin":
      return row.margin?.utilised_total ?? null;
    case "engine1Total":
      return row.engine1Total;
    case "availableCash":
      return totalAcCashAddend(row.margin);
    case "totalAc":
      return totalAcValue(row.engine1Total, totalAcCashAddend(row.margin));
    case "engine1Pnl":
      return e1PnlSum(row.engine1Pnl, row.engine2?.e1_all_time_realised);
    case "e2Ytd":
      return row.engine2?.ytd_pnl ?? null;
    case "e2Quarter":
      return row.engine2?.quarter_pnl ?? null;
    case "e2Month":
      return row.engine2?.pnl ?? null;
    case "availableMargin":
      return availableMarginValue(row.margin);
  }
}

function compareRows(a: ClientPnlRow, b: ClientPnlRow, key: SortKey, dir: SortDir): number {
  const av = sortValue(a, key);
  const bv = sortValue(b, key);
  const aNull = av == null || (typeof av === "number" && Number.isNaN(av));
  const bNull = bv == null || (typeof bv === "number" && Number.isNaN(bv));
  if (aNull && bNull) return 0;
  if (aNull) return 1;
  if (bNull) return -1;

  let cmp = 0;
  if (typeof av === "string" && typeof bv === "string") {
    cmp = av.localeCompare(bv);
  } else {
    cmp = Number(av) - Number(bv);
  }
  return dir === "asc" ? cmp : -cmp;
}

const FETCH_CONCURRENCY = 4;
const MAX_ROW_ATTEMPTS = 3;
const LAST_TRADE_STALE_DAYS = 20;
const STICKY_CLIENT_INFO_COL =
  "sticky left-0 z-20 border-r border-base-300/80 bg-base-100";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function signedClass(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return "text-base-content/60";
  if (value > 0) return "text-success font-medium tabular-nums";
  if (value < 0) return "text-error font-medium tabular-nums";
  return "text-base-content/75 tabular-nums";
}

function formatCell(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return "—";
  return formatMoneyIN(value);
}

function formatTotalCell(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return "—";
  return formatMoneyIN(value, { decimals: 0, minDecimals: 0 });
}

function formatInceptionDate(value: string | null | undefined): string {
  if (!value) return "—";
  const [y, m, d] = value.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return "—";
  return new Date(y, m - 1, d).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function lastTradeDaysClass(days: number | null | undefined): string {
  if (days == null || Number.isNaN(days)) return "text-base-content/60";
  if (days > LAST_TRADE_STALE_DAYS) return "text-error font-medium tabular-nums";
  return "tabular-nums";
}

/** IST calendar days, matching backend last_strategy_received_days. */
function calendarDaysSinceIst(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const created = new Date(iso);
  if (Number.isNaN(created.getTime())) return null;
  const dayKey = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const [cy, cm, cd] = dayKey(created).split("-").map(Number);
  const [ty, tm, td] = dayKey(new Date()).split("-").map(Number);
  if (!cy || !cm || !cd || !ty || !tm || !td) return null;
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(cy, cm - 1, cd)) / 86_400_000);
}

function lastRecvDays(row: ClientPnlRow): number | null {
  if (row.lastStrategyReceivedDays != null && !Number.isNaN(row.lastStrategyReceivedDays)) {
    return row.lastStrategyReceivedDays;
  }
  return row.profileCreatedDays;
}

function e1PnlSum(
  mtm: number | null | undefined,
  realised: number | null | undefined
): number | null {
  const hasMtm = mtm != null && !Number.isNaN(mtm);
  const hasRealised = realised != null && !Number.isNaN(realised);
  if (hasMtm && hasRealised) return mtm + realised;
  if (hasMtm) return mtm;
  if (hasRealised) return realised;
  return null;
}

function E1PnlCell({
  pnl,
  equityMtm,
  mfMtm,
  realised,
  compact,
}: {
  pnl: number | null | undefined;
  equityMtm?: number | null;
  mfMtm?: number | null;
  realised: number | null | undefined;
  compact?: boolean;
}) {
  const format = compact ? formatTotalCell : formatCell;
  const sum = e1PnlSum(pnl, realised);
  const hasBreakdown =
    (pnl != null && !Number.isNaN(pnl)) || (realised != null && !Number.isNaN(realised));

  return (
    <span className={`inline-flex items-center justify-end gap-0.5 ${signedClass(sum)}`}>
      {format(sum)}
      {hasBreakdown ? (
        <div className="dropdown dropdown-hover dropdown-start dropdown-right">
          <button
            type="button"
            tabIndex={0}
            className="inline-flex cursor-pointer text-base-content/45 hover:text-base-content/70"
            aria-label="E1 PnL breakdown"
          >
            <Info className="h-3 w-3" strokeWidth={2.5} aria-hidden />
          </button>
          <div
            tabIndex={0}
            className="dropdown-content z-50 w-44 rounded-lg border border-base-300 bg-base-100 p-2 text-left text-xs"
          >
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-base-content/55">Equity MTM</span>
              <span className={`tabular-nums ${signedClass(equityMtm ?? pnl ?? null)}`}>
                {formatCell(equityMtm ?? pnl)}
              </span>
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-3">
              <span className="text-base-content/55">MF MTM</span>
              <span className={`tabular-nums ${signedClass(mfMtm ?? null)}`}>
                {formatCell(mfMtm)}
              </span>
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-3">
              <span className="text-base-content/55">Realised</span>
              <span className={`tabular-nums ${signedClass(realised ?? null)}`}>
                {formatCell(realised)}
              </span>
            </div>
          </div>
        </div>
      ) : null}
    </span>
  );
}

function totalAcValue(
  engine1Total: number | null,
  cashAddend: number | null | undefined
): number | null {
  if (engine1Total == null || cashAddend == null || Number.isNaN(cashAddend)) return null;
  return engine1Total + cashAddend;
}

function totalAcCashAddend(margin: LiveMargin | null | undefined): number | null {
  if (!margin) return null;
  const addend = margin.total_account_cash ?? margin.available_cash;
  if (addend == null || Number.isNaN(Number(addend))) return null;
  return Number(addend);
}

/** Free margin the broker will still let you use. Same figure as the live profile header. */
function availableMarginValue(margin: LiveMargin | null | undefined): number | null {
  if (!margin || margin.net == null || Number.isNaN(Number(margin.net))) return null;
  return Number(margin.net);
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const i = nextIndex++;
      results[i] = await fn(items[i], i);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

function isMutualFundHolding(holding: LiveHolding): boolean {
  return (
    String(holding.instrument_type || "")
      .trim()
      .toLowerCase() === "mutual fund"
  );
}

function sumHoldingsMetrics(holdings: LiveHolding[]): {
  engine1Total: number;
  engine1Pnl: number;
  engine1EquityPnl: number;
  engine1MfPnl: number;
} {
  let engine1Total = 0;
  let engine1EquityPnl = 0;
  let engine1MfPnl = 0;
  for (const holding of holdings) {
    engine1Total += holding.current_value ?? 0;
    if (isMutualFundHolding(holding)) {
      engine1MfPnl += holding.pnl ?? 0;
    } else {
      engine1EquityPnl += holding.pnl ?? 0;
    }
  }
  return {
    engine1Total,
    engine1Pnl: engine1EquityPnl + engine1MfPnl,
    engine1EquityPnl,
    engine1MfPnl,
  };
}

async function fetchRowMetrics(
  profile: Profile
): Promise<
  Pick<
    ClientPnlRow,
    | "engine1Total"
    | "engine1Pnl"
    | "engine1EquityPnl"
    | "engine1MfPnl"
    | "engine2"
    | "margin"
    | "error"
  >
> {
  const brokerLoggedIn = profile.broker_logged_in;

  const [holdingsRes, pnlRes, marginRes] = await Promise.allSettled([
    brokerLoggedIn
      ? authFetch(`positions/live/holdings/${profile.id}/`)
      : Promise.resolve(null),
    authFetch(`positions/pnl/summary/${profile.id}/`),
    authFetch(`profiles/live/margin/${profile.id}/`),
  ]);

  let engine1Total: number | null = null;
  let engine1Pnl: number | null = null;
  let engine1EquityPnl: number | null = null;
  let engine1MfPnl: number | null = null;
  let engine2: PnlSummary | null = null;
  let margin: LiveMargin | null = null;
  const errors: string[] = [];

  if (brokerLoggedIn) {
    if (holdingsRes.status === "fulfilled" && holdingsRes.value?.ok) {
      const holdingsData = await holdingsRes.value.json();
      if (holdingsData.status === "success") {
        const holdings: LiveHolding[] = Array.isArray(holdingsData.data) ? holdingsData.data : [];
        const e1 = sumHoldingsMetrics(holdings);
        engine1Total = e1.engine1Total;
        engine1Pnl = e1.engine1Pnl;
        engine1EquityPnl = e1.engine1EquityPnl;
        engine1MfPnl = e1.engine1MfPnl;
      } else {
        errors.push("holdings");
      }
    } else {
      errors.push("holdings");
    }
  }

  if (pnlRes.status === "fulfilled" && pnlRes.value.ok) {
    engine2 = (await pnlRes.value.json()) as PnlSummary;
  } else {
    errors.push("engine 2");
  }

  if (marginRes.status === "fulfilled" && marginRes.value.ok) {
    const marginData = await marginRes.value.json();
    if (marginData.status === "success") {
      margin = {
        available_cash: marginData.available_cash,
        utilised_total: marginData.utilised_total,
        net: marginData.net,
        total_account_cash:
          marginData.total_account_cash != null ? Number(marginData.total_account_cash) : null,
      };
    } else {
      errors.push("margin");
    }
  } else {
    errors.push("margin");
  }

  return {
    engine1Total,
    engine1Pnl,
    engine1EquityPnl,
    engine1MfPnl,
    engine2,
    margin,
    error: errors.length > 0 ? `Failed: ${errors.join(", ")}` : undefined,
  };
}

type ClientPnlTotals = {
  engine1Total: number;
  availableCash: number;
  totalAcValue: number;
  engine1Pnl: number;
  engine1EquityPnl: number;
  engine1MfPnl: number;
  engine1Realised: number;
  engine1RealisedCount: number;
  e2YtdGross: number;
  e2YtdCharges: number;
  e2QuarterGross: number;
  e2QuarterCharges: number;
  e2MonthGross: number;
  e2MonthCharges: number;
  availableMargin: number;
  utilisedMargin: number;
  clientsIncluded: number;
};

function computeTotals(rows: ClientPnlRow[]): ClientPnlTotals {
  const totals: ClientPnlTotals = {
    engine1Total: 0,
    availableCash: 0,
    totalAcValue: 0,
    engine1Pnl: 0,
    engine1EquityPnl: 0,
    engine1MfPnl: 0,
    engine1Realised: 0,
    engine1RealisedCount: 0,
    e2YtdGross: 0,
    e2YtdCharges: 0,
    e2QuarterGross: 0,
    e2QuarterCharges: 0,
    e2MonthGross: 0,
    e2MonthCharges: 0,
    availableMargin: 0,
    utilisedMargin: 0,
    clientsIncluded: 0,
  };

  for (const row of rows) {
    if (row.status === "loading") continue;

    let included = false;
    if (row.engine1Total != null) {
      totals.engine1Total += row.engine1Total;
      included = true;
    }
    const avlCash = totalAcCashAddend(row.margin);
    if (avlCash != null) {
      totals.availableCash += avlCash;
      included = true;
    }
    const rowTotalAc = totalAcValue(row.engine1Total, avlCash);
    if (rowTotalAc != null) {
      totals.totalAcValue += rowTotalAc;
      included = true;
    }
    if (row.engine1Pnl != null) {
      totals.engine1Pnl += row.engine1Pnl;
      included = true;
    }
    if (row.engine1EquityPnl != null) {
      totals.engine1EquityPnl += row.engine1EquityPnl;
    }
    if (row.engine1MfPnl != null) {
      totals.engine1MfPnl += row.engine1MfPnl;
    }
    const e1Realised = row.engine2?.e1_all_time_realised;
    if (e1Realised != null && !Number.isNaN(e1Realised)) {
      totals.engine1Realised += e1Realised;
      totals.engine1RealisedCount += 1;
      included = true;
    }
    if (row.engine2?.ytd_pnl != null) {
      totals.e2YtdGross += row.engine2.ytd_pnl;
      totals.e2YtdCharges += row.engine2.ytd_charges ?? 0;
      included = true;
    }
    if (row.engine2?.quarter_pnl != null) {
      totals.e2QuarterGross += row.engine2.quarter_pnl;
      totals.e2QuarterCharges += row.engine2.quarter_charges ?? 0;
      included = true;
    }
    if (row.engine2?.pnl != null) {
      totals.e2MonthGross += row.engine2.pnl;
      totals.e2MonthCharges += row.engine2.charges ?? 0;
      included = true;
    }
    const availableMargin = availableMarginValue(row.margin);
    if (availableMargin != null) {
      totals.availableMargin += availableMargin;
      included = true;
    }
    if (row.margin?.utilised_total != null) {
      totals.utilisedMargin += row.margin.utilised_total;
      included = true;
    }
    if (included) totals.clientsIncluded += 1;
  }

  return totals;
}

function profileToRow(profile: Profile, partial?: Partial<ClientPnlRow>): ClientPnlRow {
  return {
    profileId: profile.id,
    clientId: profile.broker_user_id || "—",
    userEmail: profile.user?.email ?? "—",
    userRole: profile.user?.role ?? null,
    brokerName: profile.broker_name,
    brokerLoggedIn: profile.broker_logged_in,
    readyForTrade: profile.ready_for_trade ?? false,
    riskProfile: profile.risk_profile ?? null,
    pnlInceptionDate: profile.pnl_inception_date ?? null,
    e2PnlInceptionDate: profile.e2_pnl_inception_date ?? null,
    lastTradeDays: profile.last_trade_days ?? null,
    marginEquity:
      profile.margin_equity != null && !Number.isNaN(Number(profile.margin_equity))
        ? Number(profile.margin_equity)
        : null,
    strategiesRunning: profile.strategies_running ?? 0,
    strategiesTotal: profile.strategies_total ?? 0,
    lastStrategyReceivedDays: profile.last_strategy_received_days ?? null,
    profileCreatedDays: calendarDaysSinceIst(profile.created_at),
    status: "idle",
    engine1Total: null,
    engine1Pnl: null,
    engine1EquityPnl: null,
    engine1MfPnl: null,
    engine2: null,
    margin: null,
    ...partial,
  };
}

function SortableTh({
  label,
  sortKey,
  activeKey,
  dir,
  onSort,
  className = "text-right",
}: {
  label: string;
  sortKey: SortKey;
  activeKey: SortKey | null;
  dir: SortDir;
  onSort: (key: SortKey) => void;
  className?: string;
}) {
  const active = activeKey === sortKey;
  const Icon = active ? (dir === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
  return (
    <th className={`bg-base-100 ${className}`}>
      <button
        type="button"
        className={`inline-flex items-center gap-1 uppercase tracking-wide ${
          active ? "text-base-content" : "text-base-content/60"
        } hover:text-base-content`}
        onClick={() => onSort(sortKey)}
        aria-label={`Sort by ${label}`}
      >
        {label}
        <Icon className="h-3 w-3 shrink-0 opacity-70" aria-hidden />
      </button>
    </th>
  );
}

export default function AdminClientPnlPage() {
  const alert = useAlert();
  const alertRef = useRef(alert);
  alertRef.current = alert;

  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [rows, setRows] = useState<ClientPnlRow[]>([]);
  const [loadingProfiles, setLoadingProfiles] = useState(true);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<string>("client");
  const [brokerFilter, setBrokerFilter] = useState<string>("");
  const [planFilter, setPlanFilter] = useState<string>("");
  const [readyForTradeFilter, setReadyForTradeFilter] = useState<ReadyForTradeFilter>("");
  const [riskFilters, setRiskFilters] = useState<Set<Engine1Risk>>(() => new Set(ALL_RISKS));
  const [marginFilter, setMarginFilter] = useState<MarginFilter>("");
  const [zeroRunningOnly, setZeroRunningOnly] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [activeTab, setActiveTab] = useState<ClientPnlTab>("clients");
  const [engine2Period, setEngine2Period] = useState<{ month: string; quarter: string } | null>(
    null
  );
  const [addToStrategyTarget, setAddToStrategyTarget] = useState<AddToStrategyTarget | null>(
    null
  );
  const refreshGen = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchQuery), 400);
    return () => clearTimeout(t);
  }, [searchQuery]);

  const refreshRows = useCallback(async (profileList: Profile[]) => {
    if (profileList.length === 0) return;

    const gen = ++refreshGen.current;
    setRefreshingAll(true);

    setRows((prev) =>
      prev.map((r) =>
        profileList.some((p) => p.id === r.profileId)
          ? { ...r, status: "loading" as const, error: undefined }
          : r
      )
    );

    await mapWithConcurrency(profileList, FETCH_CONCURRENCY, async (profile) => {
      let metrics = await fetchRowMetrics(profile);
      for (let attempt = 1; attempt < MAX_ROW_ATTEMPTS && metrics.error; attempt++) {
        if (refreshGen.current !== gen) return;
        await sleep(400 * attempt);
        metrics = await fetchRowMetrics(profile);
      }
      if (refreshGen.current !== gen) return;

      setRows((prev) =>
        prev.map((r) =>
          r.profileId === profile.id
            ? {
                ...r,
                status: metrics.error ? "error" : "done",
                error: metrics.error,
                engine1Total: metrics.engine1Total,
                engine1Pnl: metrics.engine1Pnl,
                engine1EquityPnl: metrics.engine1EquityPnl,
                engine1MfPnl: metrics.engine1MfPnl,
                engine2: metrics.engine2,
                margin: metrics.margin,
              }
            : r
        )
      );

      if (metrics.engine2?.month && metrics.engine2?.quarter) {
        setEngine2Period((prev) =>
          prev ?? { month: metrics.engine2!.month, quarter: metrics.engine2!.quarter }
        );
      }
    });

    if (refreshGen.current === gen) {
      setRefreshingAll(false);
    }
  }, []);

  const loadProfilesAndMetrics = useCallback(async () => {
    setLoadingProfiles(true);
    setEngine2Period(null);
    try {
      const params = new URLSearchParams();
      params.set("page_size", "200");
      if (debouncedSearch) params.set("search", debouncedSearch);
      if (roleFilter) params.set("user_role", roleFilter);
      if (brokerFilter) params.set("broker_name", brokerFilter);
      if (planFilter) params.set("subscription_plan", planFilter);

      const res = await authFetch(`profiles/?${params.toString()}`);
      if (!res.ok) throw new Error("Failed to load profiles");
      const data = await res.json();
      const list: Profile[] = (data.results || []).filter((p: Profile) => p.is_active);
      setProfiles(list);
      setRows(list.map((p) => profileToRow(p)));
      setLoadingProfiles(false);
      await refreshRows(list);
    } catch (e) {
      console.error(e);
      alertRef.current.error("Failed to load profiles");
      setProfiles([]);
      setRows([]);
      setLoadingProfiles(false);
    }
  }, [debouncedSearch, roleFilter, brokerFilter, planFilter, refreshRows]);

  useEffect(() => {
    void loadProfilesAndMetrics();
  }, [loadProfilesAndMetrics]);

  const handleRefreshAll = () => {
    void refreshRows(profiles);
  };

  const handleRefreshRow = async (profileId: number) => {
    const profile = profiles.find((p) => p.id === profileId);
    if (!profile) return;
    await refreshRows([profile]);
  };

  const handleAddedToStrategy = (profileId: number) => {
    setRows((prev) =>
      prev.map((r) =>
        r.profileId === profileId
          ? {
              ...r,
              strategiesTotal: r.strategiesTotal + 1,
              lastStrategyReceivedDays: 0,
            }
          : r
      )
    );
  };

  const anyLoading = rows.some((r) => r.status === "loading");

  const toggleRiskFilter = (risk: Engine1Risk) => {
    setRiskFilters((prev) => {
      const next = new Set(prev);
      if (next.has(risk)) next.delete(risk);
      else next.add(risk);
      return next;
    });
  };

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "clientId" || key === "risk" ? "asc" : "desc");
    }
  };

  const visibleRows = useMemo(() => {
    const filtered = rows.filter((row) => {
      const risk = asRisk(row.riskProfile);
      if (risk == null) {
        if (riskFilters.size !== ALL_RISKS.size) return false;
      } else if (!riskFilters.has(risk)) {
        return false;
      }
      if (marginFilter) {
        const threshold = MARGIN_FILTER_THRESHOLDS[marginFilter];
        if (row.marginEquity == null || row.marginEquity <= threshold) return false;
      }
      if (zeroRunningOnly && row.strategiesRunning > 0) return false;
      if (readyForTradeFilter === "true" && !row.readyForTrade) return false;
      if (readyForTradeFilter === "false" && row.readyForTrade) return false;
      return true;
    });
    if (!sortKey) return filtered;
    return [...filtered].sort((a, b) => compareRows(a, b, sortKey, sortDir));
  }, [rows, riskFilters, marginFilter, zeroRunningOnly, readyForTradeFilter, sortKey, sortDir]);

  const totals = useMemo(() => computeTotals(visibleRows), [visibleRows]);
  const showTotals = !loadingProfiles && visibleRows.length > 0;

  return (
    <div
      className={`px-4 pt-4 pb-1 md:px-6 md:pt-6 md:pb-2 lg:px-8 lg:pt-8 lg:pb-2 ${
        activeTab === "clients" ? "flex h-[100dvh] flex-col overflow-hidden" : ""
      }`}
    >
      <h1 className="sr-only">Client PnL</h1>

      <div
        className="mb-5 inline-flex w-full shrink-0 flex-col gap-1 rounded-xl border border-base-300/80 bg-base-200/40 p-1 sm:w-auto sm:flex-row"
        role="tablist"
        aria-label="Client PnL views"
      >
        {CLIENT_PNL_TABS.map((tab) => {
          const Icon = tab.icon;
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              id={`client-pnl-tab-${tab.id}`}
              aria-controls={`client-pnl-panel-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-2 rounded-lg px-4 py-2.5 text-left text-sm font-medium transition-colors sm:min-w-[11rem] ${
                selected
                  ? "bg-base-100 text-base-content shadow-sm ring-1 ring-base-300/60"
                  : "text-base-content/65 cursor-pointer hover:bg-base-100/60 hover:text-base-content"
              }`}
            >
              <Icon className="size-4 shrink-0 opacity-80" aria-hidden />
              {tab.label}
            </button>
          );
        })}
      </div>

      {activeTab === "performance" ? (
        <section
          id="client-pnl-panel-performance"
          role="tabpanel"
          aria-labelledby="client-pnl-tab-performance"
        >
          <FirmRoiPanel />
        </section>
      ) : activeTab === "cashflow" ? (
        <section
          id="client-pnl-panel-cashflow"
          role="tabpanel"
          aria-labelledby="client-pnl-tab-cashflow"
        >
          <CashFlowPanel />
        </section>
      ) : (
      <section
        id="client-pnl-panel-clients"
        role="tabpanel"
        aria-labelledby="client-pnl-tab-clients"
        className="flex min-h-0 flex-1 flex-col"
      >
      <div className="mb-4 flex shrink-0 flex-wrap items-center gap-2">
        <label className="input input-bordered input-sm flex w-full items-center gap-2 sm:w-64">
          <Search className="h-4 w-4 shrink-0 opacity-50" aria-hidden />
          <input
            type="search"
            className="min-w-0 grow"
            placeholder="Search client / email"
            aria-label="Search client or email"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </label>

        <select
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          className="select select-bordered select-sm h-9 w-28"
          aria-label="Filter by user role"
        >
          {USER_ROLE_FILTER_OPTIONS.map((opt) => (
            <option key={opt.value || "all"} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        <select
          value={brokerFilter}
          onChange={(e) => setBrokerFilter(e.target.value)}
          className="select select-bordered select-sm h-9 w-36"
          aria-label="Filter by broker"
        >
          {BROKER_FILTER_OPTIONS.map((opt) => (
            <option key={opt.value || "all"} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        <select
          value={planFilter}
          onChange={(e) => setPlanFilter(e.target.value)}
          className="select select-bordered select-sm h-9 w-32"
          aria-label="Filter by plan type"
        >
          {PLAN_FILTER_OPTIONS.map((opt) => (
            <option key={opt.value || "all"} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        <select
          value={readyForTradeFilter}
          onChange={(e) => setReadyForTradeFilter(e.target.value as ReadyForTradeFilter)}
          className="select select-bordered select-sm h-9 w-40"
          aria-label="Filter by ready for trade"
        >
          <option value="">Ready: Any</option>
          <option value="true">Ready for trade</option>
          <option value="false">Not ready</option>
        </select>

        <fieldset className="flex items-center gap-2 rounded-lg border border-base-300 bg-base-100 px-2.5 py-1">
          <legend className="sr-only">Filter by risk category</legend>
          <span className="text-xs font-medium text-base-content/55">Risk</span>
          {([...ENGINE1_RISKS].reverse() as Engine1Risk[]).map((risk) => (
            <label key={risk} className="flex cursor-pointer items-center gap-1 text-xs">
              <input
                type="checkbox"
                className="checkbox checkbox-xs"
                checked={riskFilters.has(risk)}
                onChange={() => toggleRiskFilter(risk)}
              />
              {ENGINE1_RISK_LABELS[risk]}
            </label>
          ))}
        </fieldset>

        <select
          value={marginFilter}
          onChange={(e) => setMarginFilter(e.target.value as MarginFilter)}
          className="select select-bordered select-sm h-9 w-36"
          aria-label="Filter by stored margin available"
        >
          <option value="">Margin: Any</option>
          <option value="25L">Margin &gt;25L</option>
          <option value="50L">Margin &gt;50L</option>
          <option value="75L">Margin &gt;75L</option>
        </select>

        <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-base-300 bg-base-100 px-2.5 py-1 text-xs">
          <input
            type="checkbox"
            className="checkbox checkbox-xs"
            checked={zeroRunningOnly}
            onChange={(e) => setZeroRunningOnly(e.target.checked)}
          />
          Zero running
        </label>

        <button
          type="button"
          className="btn btn-primary btn-sm gap-2"
          onClick={() => void handleRefreshAll()}
          disabled={refreshingAll || loadingProfiles || profiles.length === 0}
        >
          <RefreshCw
            className={`h-4 w-4 ${refreshingAll || anyLoading ? "animate-spin" : ""}`}
            aria-hidden
          />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-base-300 bg-base-100 shadow-sm">
        <table className="table table-zebra table-sm md:table-md">
          <thead className="sticky top-0 z-40">
            {showTotals ? (
              <tr className="border-b border-primary/25 bg-primary/5 text-sm normal-case [&>th]:bg-[color-mix(in_oklab,var(--color-primary)_5%,var(--color-base-100))]">
                <th className={`min-w-[12rem] text-left align-middle font-semibold text-base-content ${STICKY_CLIENT_INFO_COL} bg-[color-mix(in_oklab,var(--color-primary)_5%,var(--color-base-100))]`}>
                  <span>All clients total</span>
                  <span className="mt-0.5 block text-[10px] font-normal text-base-content/50">
                    {anyLoading
                      ? `Updating… (${totals.clientsIncluded} of ${visibleRows.length})`
                      : `${totals.clientsIncluded} of ${visibleRows.length} clients`}
                    {engine2Period
                      ? ` · E2 ${engine2Period.month} / ${engine2Period.quarter}`
                      : null}
                  </span>
                </th>
                <th className="text-right align-middle" aria-label="Risk" />
                <th className="text-right align-middle" aria-label="Last trade days" />
                <th className="text-right align-middle" aria-label="Strategies" />
                <th className="text-right align-middle" aria-label="Last strategy received" />
                <th className="text-right align-middle tabular-nums font-semibold text-base-content">
                  {anyLoading && totals.clientsIncluded === 0 ? "…" : formatTotalCell(totals.availableMargin)}
                </th>
                <th className="text-right align-middle tabular-nums font-semibold text-base-content">
                  {anyLoading && totals.clientsIncluded === 0 ? "…" : formatTotalCell(totals.utilisedMargin)}
                </th>
                <th className="text-right align-middle tabular-nums font-semibold text-base-content">
                  {anyLoading && totals.clientsIncluded === 0 ? "…" : formatTotalCell(totals.engine1Total)}
                </th>
                <th className="text-right align-middle tabular-nums font-semibold text-base-content">
                  {anyLoading && totals.clientsIncluded === 0 ? "…" : formatTotalCell(totals.availableCash)}
                </th>
                <th className="text-right align-middle tabular-nums font-semibold text-base-content">
                  {anyLoading && totals.clientsIncluded === 0 ? "…" : formatTotalCell(totals.totalAcValue)}
                </th>
                <th className="relative z-0 text-right align-middle hover:z-20 focus-within:z-20">
                  {anyLoading && totals.clientsIncluded === 0 ? (
                    "…"
                  ) : (
                    <E1PnlCell
                      compact
                      pnl={totals.engine1Pnl}
                      equityMtm={totals.engine1EquityPnl}
                      mfMtm={totals.engine1MfPnl}
                      realised={
                        totals.engine1RealisedCount > 0 ? totals.engine1Realised : null
                      }
                    />
                  )}
                </th>
                <th className="relative z-0 text-right align-middle font-semibold hover:z-20 focus-within:z-20">
                  {anyLoading && totals.clientsIncluded === 0 ? (
                    "…"
                  ) : (
                    <NetPnlWithCosts
                      compact
                      className="font-semibold"
                      gross={totals.e2YtdGross}
                      charges={totals.e2YtdCharges}
                    />
                  )}
                </th>
                <th className="relative z-0 text-right align-middle font-semibold hover:z-20 focus-within:z-20">
                  {anyLoading && totals.clientsIncluded === 0 ? (
                    "…"
                  ) : (
                    <NetPnlWithCosts
                      compact
                      className="font-semibold"
                      gross={totals.e2QuarterGross}
                      charges={totals.e2QuarterCharges}
                    />
                  )}
                </th>
                <th className="relative z-0 text-right align-middle font-semibold hover:z-20 focus-within:z-20">
                  {anyLoading && totals.clientsIncluded === 0 ? (
                    "…"
                  ) : (
                    <NetPnlWithCosts
                      compact
                      className="font-semibold"
                      gross={totals.e2MonthGross}
                      charges={totals.e2MonthCharges}
                    />
                  )}
                </th>
                <th className="w-12" aria-hidden />
              </tr>
            ) : null}
            <tr className="text-xs uppercase tracking-wide text-base-content/60 [&>th]:bg-base-100">
              <SortableTh
                label="Client info"
                sortKey="clientId"
                activeKey={sortKey}
                dir={sortDir}
                onSort={handleSort}
                className={`min-w-[12rem] text-left ${STICKY_CLIENT_INFO_COL}`}
              />
              <SortableTh
                label="Risk"
                sortKey="risk"
                activeKey={sortKey}
                dir={sortDir}
                onSort={handleSort}
                className="text-left"
              />
              <SortableTh
                label="Last trade"
                sortKey="lastTradeDays"
                activeKey={sortKey}
                dir={sortDir}
                onSort={handleSort}
              />
              <SortableTh
                label="Strategies"
                sortKey="strategiesRunning"
                activeKey={sortKey}
                dir={sortDir}
                onSort={handleSort}
              />
              <SortableTh
                label="Last recv"
                sortKey="lastStrategyReceivedDays"
                activeKey={sortKey}
                dir={sortDir}
                onSort={handleSort}
              />
              <SortableTh
                label="Avl margin"
                sortKey="availableMargin"
                activeKey={sortKey}
                dir={sortDir}
                onSort={handleSort}
              />
              <SortableTh
                label="Util margin"
                sortKey="utilisedMargin"
                activeKey={sortKey}
                dir={sortDir}
                onSort={handleSort}
              />
              <SortableTh
                label="E1 Total"
                sortKey="engine1Total"
                activeKey={sortKey}
                dir={sortDir}
                onSort={handleSort}
              />
              <SortableTh
                label="Avl cash"
                sortKey="availableCash"
                activeKey={sortKey}
                dir={sortDir}
                onSort={handleSort}
              />
              <SortableTh
                label="Total AC"
                sortKey="totalAc"
                activeKey={sortKey}
                dir={sortDir}
                onSort={handleSort}
              />
              <SortableTh
                label="E1 PnL"
                sortKey="engine1Pnl"
                activeKey={sortKey}
                dir={sortDir}
                onSort={handleSort}
              />
              <SortableTh
                label="E2 YTD"
                sortKey="e2Ytd"
                activeKey={sortKey}
                dir={sortDir}
                onSort={handleSort}
              />
              <SortableTh
                label="E2 Quarterly"
                sortKey="e2Quarter"
                activeKey={sortKey}
                dir={sortDir}
                onSort={handleSort}
              />
              <SortableTh
                label="E2 Monthly"
                sortKey="e2Month"
                activeKey={sortKey}
                dir={sortDir}
                onSort={handleSort}
              />
              <th className="w-12 bg-base-100" />
            </tr>
          </thead>
          <tbody>
            {loadingProfiles ? (
              [...Array(5)].map((_, i) => (
                <tr key={i}>
                  <td colSpan={15}>
                    <div className="h-8 animate-pulse rounded bg-base-300/40" />
                  </td>
                </tr>
              ))
            ) : visibleRows.length === 0 ? (
              <tr>
                <td colSpan={15} className="py-12 text-center text-base-content/55">
                  {rows.length === 0
                    ? "No active profiles found."
                    : "No clients match the selected filters."}
                </td>
              </tr>
            ) : (
              visibleRows.map((row) => {
                const risk = asRisk(row.riskProfile);
                return (
                <tr key={row.profileId} className="group">
                  <td className={`min-w-[12rem] max-w-[18rem] ${STICKY_CLIENT_INFO_COL} group-even:bg-base-200`}>
                    <div className="flex flex-col gap-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {row.readyForTrade ? (
                          <Check className="h-3.5 w-3.5 shrink-0 text-success" aria-label="Ready for trade" />
                        ) : null}
                        <Link
                          href={`/admin/profiles/${row.profileId}/live`}
                          className="link link-primary font-mono text-sm font-medium"
                        >
                          {row.clientId} <span className="text-xs text-base-content/55">{row.brokerName}</span>
                        </Link>
                        <Link
                          href={`/admin/profiles/${row.profileId}/reports`}
                          className="btn btn-ghost btn-xs gap-1 px-1.5"
                          title="E2 reports"
                        >
                          <BarChart3 className="h-3.5 w-3.5" aria-hidden />
                          <span className="hidden sm:inline">Reports</span>
                        </Link>
                        {!row.brokerLoggedIn ? (
                          <span className="badge badge-warning badge-xs">offline</span>
                        ) : null}
                      </div>
                      <p className="truncate text-sm text-base-content/80" title={row.userEmail}>
                        {row.userEmail}
                      </p>
                      {row.userRole ? (
                        <span className="text-xs">
                          E1 {formatInceptionDate(row.pnlInceptionDate)}
                          {" · "}
                          E2 {formatInceptionDate(row.e2PnlInceptionDate)}
                        <span className="badge badge-outline badge-xs ml-2 w-fit">
                         {userRoleLabel(row.userRole)}
                        </span>
                        </span>
                      ) : null}
                      
                    </div>
                  </td>
                  <td>
                    <span className={`badge badge-xs ${riskBadgeClass(risk)}`}>
                      {risk ? ENGINE1_RISK_LABELS[risk] : "—"}
                    </span>
                  </td>
                  <td className={`text-right ${lastTradeDaysClass(row.lastTradeDays)}`}>
                    {row.lastTradeDays == null || Number.isNaN(row.lastTradeDays)
                      ? "—"
                      : row.lastTradeDays}
                  </td>
                  <td className="text-right tabular-nums">
                    {row.strategiesRunning}/{row.strategiesTotal}
                  </td>
                  <td className={`text-right ${lastTradeDaysClass(lastRecvDays(row))}`}>
                    <span
                      className="inline-flex items-center justify-end gap-0.5"
                      title={
                        row.lastStrategyReceivedDays == null ||
                        Number.isNaN(row.lastStrategyReceivedDays)
                          ? "Days since profile created"
                          : "Days since last strategy"
                      }
                    >
                      {lastRecvDays(row) == null ? "—" : lastRecvDays(row)}
                      <button
                        type="button"
                        className="btn btn-ghost btn-xs btn-square"
                        title="Add to strategy"
                        aria-label={`Add ${row.clientId} to strategy`}
                        onClick={() =>
                          setAddToStrategyTarget({
                            profileId: row.profileId,
                            clientId: row.clientId,
                            userEmail: row.userEmail,
                            marginEquity: row.marginEquity,
                            readyForTrade: row.readyForTrade,
                          })
                        }
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>
                    </span>
                  </td>
                  <td className="text-right tabular-nums">
                    {row.status === "loading" ? "…" : formatCell(availableMarginValue(row.margin))}
                  </td>
                  <td className="text-right tabular-nums">
                    {row.status === "loading" ? "…" : formatCell(row.margin?.utilised_total ?? null)}
                  </td>
                  <td className="text-right tabular-nums">
                    {row.status === "loading" ? (
                      <span className="loading loading-dots loading-xs" />
                    ) : (
                      formatCell(row.engine1Total)
                    )}
                  </td>
                  <td className="text-right tabular-nums">
                    {row.status === "loading"
                      ? "…"
                      : formatCell(totalAcCashAddend(row.margin))}
                  </td>
                  <td className="text-right tabular-nums">
                    {row.status === "loading"
                      ? "…"
                      : formatCell(totalAcValue(row.engine1Total, totalAcCashAddend(row.margin)))}
                  </td>
                  <td className="relative z-0 text-right hover:z-20 focus-within:z-20">
                    {row.status === "loading" ? (
                      "…"
                    ) : (
                      <E1PnlCell
                        pnl={row.engine1Pnl}
                        equityMtm={row.engine1EquityPnl}
                        mfMtm={row.engine1MfPnl}
                        realised={row.engine2?.e1_all_time_realised}
                      />
                    )}
                  </td>
                  <td className="relative z-0 text-right hover:z-20 focus-within:z-20">
                    {row.status === "loading" ? (
                      "…"
                    ) : (
                      <NetPnlWithCosts
                        className="font-medium"
                        gross={row.engine2?.ytd_pnl}
                        charges={row.engine2?.ytd_charges}
                      />
                    )}
                  </td>
                  <td className="relative z-0 text-right hover:z-20 focus-within:z-20">
                    {row.status === "loading" ? (
                      "…"
                    ) : (
                      <NetPnlWithCosts
                        className="font-medium"
                        gross={row.engine2?.quarter_pnl}
                        charges={row.engine2?.quarter_charges}
                      />
                    )}
                  </td>
                  <td className="relative z-0 text-right hover:z-20 focus-within:z-20">
                    {row.status === "loading" ? (
                      "…"
                    ) : (
                      <NetPnlWithCosts
                        className="font-medium"
                        gross={row.engine2?.pnl}
                        charges={row.engine2?.charges}
                      />
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-ghost btn-xs btn-square"
                      title="Refresh row"
                      aria-label={`Refresh ${row.clientId}`}
                      onClick={() => void handleRefreshRow(row.profileId)}
                      disabled={row.status === "loading"}
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${row.status === "loading" ? "animate-spin" : ""}`}
                      />
                    </button>
                  </td>
                </tr>
              );
              })
            )}
          </tbody>
        </table>
      </div>

      {rows.some((r) => r.status === "error") ? (
        <p className="mt-2 shrink-0 text-xs text-warning">
          Some rows could not load all metrics (broker session, API limits, or missing data). Use per-row refresh to retry.
        </p>
      ) : null}

      {addToStrategyTarget ? (
        <AddToStrategyModal
          target={addToStrategyTarget}
          onClose={() => setAddToStrategyTarget(null)}
          onSuccess={handleAddedToStrategy}
        />
      ) : null}
      </section>
      )}
    </div>
  );
}
