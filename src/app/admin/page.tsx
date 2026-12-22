"use client";

import { authFetch } from "@/utils/api";
import Link from "next/link";
import React from "react";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import { CandlestickChart, Check, Edit2, Info, LayoutList, LineChart, ListRestart, RefreshCw, Search, X } from "lucide-react";
import { formatLakhsIN, formatMoneyIN } from "@/utils/formatNumber";
import { waitForCeleryTaskComplete } from "@/utils/celeryTask";

import useAlert from "@/hooks/useAlert";
import { useVisibilityAwareInterval } from "@/hooks/useVisibilityAwareInterval";
import ResearchReportNameAffordance from "@/components/admin/ResearchReportNameAffordance";
import ExitTaskControl from "@/components/admin/builder/ExitTaskControl";

const OverallPnlSummary = dynamic(
  () => import("@/components/admin/OverallPnlSummary"),
  {
    ssr: false,
    loading: () => (
      <div className="mb-3 flex h-8 items-center rounded-lg border border-base-300 bg-base-100 px-3">
        <span className="loading loading-spinner loading-xs text-primary" />
      </div>
    ),
  }
);

const ResearchReportHtmlModal = dynamic(
  () => import("@/components/admin/ResearchReportHtmlModal"),
  { ssr: false }
);

const StrategyDailyReportModal = dynamic(
  () => import("@/components/admin/StrategyDailyReportModal"),
  { ssr: false }
);

const StrategyBuilderEditModal = dynamic(
  () => import("@/components/admin/StrategyBuilderEditModal"),
  { ssr: false }
);

const BuilderSpreadChartsModal = dynamic(
  () => import("@/components/admin/builder/BuilderSpreadChartsModal"),
  { ssr: false, loading: () => null }
);

const StrategyUnderlyingPriceModal = dynamic(
  () => import("@/components/admin/strategy/StrategyUnderlyingPriceModal"),
  { ssr: false, loading: () => null }
);

const REFRESH_ACTIVE_STRATEGY_TASKS = [
  "refresh-pnl-active-strategies",
  "refresh-wpnl-active-strategies",
  "refresh-worst-spread-active-strategies",
  "refresh-margin-active-strategies",
] as const;

interface Version {
  version: number;
  approved: boolean;
}

/** Symbol -> LTP at last metric cache update (from backend JSON fields). */
type SpotByUnderlying = Record<string, number>;

interface PremiumNotionalAmounts {
  call_premium: number;
  put_premium: number;
  call_notional: number;
  put_notional: number;
  /** qty > 0. Short fields are signed (qty < 0), so buy + short = net. */
  buy_call_premium?: number;
  buy_put_premium?: number;
  buy_call_notional?: number;
  buy_put_notional?: number;
  short_call_premium?: number;
  short_put_premium?: number;
  short_call_notional?: number;
  short_put_notional?: number;
}

interface ExpiryPremiumNotional extends PremiumNotionalAmounts {
  expiry: string;
}

interface StrategyPremiumNotional {
  strategy_id: number;
  master_trade_cycle_id: number | null;
  spot_by_underlying: SpotByUnderlying;
  by_expiry: ExpiryPremiumNotional[];
  totals: PremiumNotionalAmounts;
}

interface PositionMismatchDetail {
  trade_cycle_id: number;
  client_name: string;
  missing: number;
  extra: number;
  buy_mismatch: number;
  sell_mismatch: number;
}

interface StrategyCounts {
  strategy_id: number;
  pending_orders_count: number;
  open_orders_count: number;
  trade_cycle_count: number;
}

interface Strategy {
  id: number;
  name: string;
  exchange?: string;
  created_at: string;
  wpnl_total: number | string | null;
  mid_wpnl_total: number | string | null;
  atm_spread: number | string | null;
  atm_strike_spread: number | string | null;
  famous_strike_spread: number | string | null;
  straddle_level: number | string | null;
  wpnl_updated_at: string | null;
  spread_updated_at: string | null;
  pnl_total: number | string | null;
  pnl_updated_at: string | null;
  margin_span: number | string | null;
  margin_exposure: number | string | null;
  margin_premium: number | string | null;
  margin_total: number | string | null;
  margin_blocked: number | string | null;
  margin_updated_at: string | null;
  greek_delta: number | string | null;
  greek_gamma: number | string | null;
  greek_updated_at: string | null;
  greek_spot_by_underlying: SpotByUnderlying | null;
  greek_delta_by_underlying: SpotByUnderlying | null;
  wpnl_spot_by_underlying: SpotByUnderlying | null;
  spread_spot_by_underlying: SpotByUnderlying | null;
  underlying_names?: string[];
  builder_id: number | null;
  builder_status?: string | null;
  delta_band_min?: number | string | null;
  delta_band_max?: number | string | null;
  completed: boolean;
  completed_at: string | null;
  auto_match_count: number;
  auto_match_max: number | null;
  auto_approve_count: number;
  auto_approve_max: number | null;
  master_role?: string | null;
  last_version: number | null;
  last_approved: boolean | null;
  last_completed: boolean | null;
  position_mismatch_count: number;
  position_mismatch_details: PositionMismatchDetail[];
  position_mismatch_at: string | null;
}

const ORDER_OPTIONS = [
  { value: "-created_at", label: "Created (newest)" },
  { value: "created_at", label: "Created (oldest)" },
  { value: "-pnl_total", label: "Total PnL (best first)" },
  { value: "pnl_total", label: "Total PnL (worst first)" },
  { value: "name", label: "Name (A–Z)" },
  { value: "-name", label: "Name (Z–A)" },
] as const;

const STRATEGY_EXCHANGE_OPTIONS = [
  "NFO",
  "BFO",
  "NFO_BFO",
  "MCX",
  "NCO",
  "MCX_NCO",
  "NSE",
  "BSE",
] as const;

/** Matches backend get_system_config("ONE_DAY_VAR_PCT_OF_SPAN", default=30). */
const DEFAULT_ONE_DAY_VAR_PCT = 30;

function oneDayVarFromSpan(
  span: number | null,
  pct: number
): number | null {
  if (span == null) return null;
  return (span * pct) / 100;
}

function buildStrategiesUrl(params: {
  completed: string;
  orderBy: string;
  startDate: string;
  endDate: string;
  search: string;
  exchange: string;
}): string {
  const search = new URLSearchParams();
  search.set("page", "1");
  search.set("page_size", params.completed === "false" ? "1000" : "20");
  if (params.completed) search.set("completed", params.completed);
  if (params.orderBy) search.set("order_by", params.orderBy);
  if (params.startDate) search.set("start_date", params.startDate);
  if (params.endDate) search.set("end_date", params.endDate);
  if (params.search) search.set("search", params.search);
  if (params.exchange) search.set("exchange", params.exchange);
  return `myadmin/strategies/?${search.toString()}`;
}

export default function Page() {
  const alert = useAlert();
  /** useAlert returns a new function each render — keep a ref so intervals don't reset. */
  const alertRef = React.useRef(alert);
  alertRef.current = alert;

  const [strategies, setStrategies] = React.useState<Strategy[]>([]);
  const [next, setNext] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [refreshingMetrics, setRefreshingMetrics] = React.useState(false);
  const [refreshingStrategyId, setRefreshingStrategyId] = React.useState<
    number | null
  >(null);
  const [orderBy, setOrderBy] = React.useState("-created_at");
  const [completed, setCompleted] = React.useState("false");
  const [startDate, setStartDate] = React.useState("");
  const [endDate, setEndDate] = React.useState("");
  const [searchQuery, setSearchQuery] = React.useState("");
  const [debouncedSearch, setDebouncedSearch] = React.useState("");
  const [exchangeFilter, setExchangeFilter] = React.useState("");
  const [premiumNotionalByStrategy, setPremiumNotionalByStrategy] =
    React.useState<Record<number, StrategyPremiumNotional>>({});
  const [loadingPremiumNotional, setLoadingPremiumNotional] =
    React.useState(false);
  const [countsByStrategy, setCountsByStrategy] = React.useState<
    Record<number, StrategyCounts>
  >({});
  const [loadingCounts, setLoadingCounts] = React.useState(false);
  const [spotsByStrategy, setSpotsByStrategy] = React.useState<
    Record<number, SpotByUnderlying>
  >({});
  const [dayChangeByStrategy, setDayChangeByStrategy] = React.useState<
    Record<number, SpotByUnderlying>
  >({});
  const [overallPnlRefreshKey, setOverallPnlRefreshKey] = React.useState(0);
  const [reportSymbols, setReportSymbols] = React.useState<Set<string>>(
    () => new Set()
  );
  const [reportModalSymbols, setReportModalSymbols] = React.useState<
    string[] | null
  >(null);
  const [strategyReportOpen, setStrategyReportOpen] = React.useState(false);
  const [spreadCharts, setSpreadCharts] = React.useState<{
    builderId: number;
    name: string;
  } | null>(null);
  const [underlyingPrice, setUnderlyingPrice] = React.useState<{
    strategyId: number;
    name: string;
  } | null>(null);
  const [editingBuilderId, setEditingBuilderId] = React.useState<number | null>(
    null
  );
  const [oneDayVarPct, setOneDayVarPct] = React.useState(
    DEFAULT_ONE_DAY_VAR_PCT
  );

  const STRATEGIES_POLL_MS = 25_000;

  const refreshMetricsInFlightRef = React.useRef(false);

  const fetchPremiumNotional = React.useCallback(
    async (strategyList: Strategy[]) => {
      if (strategyList.length === 0) {
        setPremiumNotionalByStrategy({});
        return;
      }
      const ids = strategyList.map((s) => s.id).join(",");
      setLoadingPremiumNotional(true);
      try {
        const res = await authFetch(
          `myadmin/strategies/premium-notional/?strategy_ids=${encodeURIComponent(ids)}`
        );
        if (!res.ok) {
          console.error("premium-notional fetch failed", res.status);
          return;
        }
        const data = (await res.json()) as {
          strategies?: StrategyPremiumNotional[];
        };
        const map: Record<number, StrategyPremiumNotional> = {};
        for (const row of data.strategies ?? []) {
          map[row.strategy_id] = row;
        }
        setPremiumNotionalByStrategy(map);
      } catch (e) {
        console.error(e);
      } finally {
        setLoadingPremiumNotional(false);
      }
    },
    []
  );

  const fetchStrategyCounts = React.useCallback(async (strategyList: Strategy[]) => {
    if (strategyList.length === 0) {
      setCountsByStrategy({});
      return;
    }
    const ids = strategyList.map((s) => s.id).join(",");
    setLoadingCounts(true);
    try {
      const res = await authFetch(
        `myadmin/strategies/counts/?strategy_ids=${encodeURIComponent(ids)}`
      );
      if (!res.ok) {
        console.error("strategy counts fetch failed", res.status);
        return;
      }
      const data = (await res.json()) as { strategies?: StrategyCounts[] };
      const map: Record<number, StrategyCounts> = {};
      for (const row of data.strategies ?? []) {
        map[row.strategy_id] = row;
      }
      setCountsByStrategy(map);
    } catch (e) {
      console.error(e);
    } finally {
      setLoadingCounts(false);
    }
  }, []);

  const spotsFetchGenRef = React.useRef(0);

  const fetchStrategySpots = React.useCallback(async (strategyList: Strategy[]) => {
    const gen = ++spotsFetchGenRef.current;
    if (strategyList.length === 0) {
      if (gen === spotsFetchGenRef.current) {
        setSpotsByStrategy({});
        setDayChangeByStrategy({});
      }
      return;
    }
    const ids = strategyList.map((s) => s.id).join(",");
    try {
      const res = await authFetch(
        `myadmin/strategies/spots/?strategy_ids=${encodeURIComponent(ids)}`
      );
      if (gen !== spotsFetchGenRef.current) return;
      if (!res.ok) {
        console.error("strategy spots fetch failed", res.status);
        return;
      }
      const data = (await res.json()) as {
        strategies?: {
          strategy_id: number;
          spots?: SpotByUnderlying;
          day_change_pct?: SpotByUnderlying;
        }[];
      };
      if (gen !== spotsFetchGenRef.current) return;
      const map: Record<number, SpotByUnderlying> = {};
      const changeMap: Record<number, SpotByUnderlying> = {};
      for (const row of data.strategies ?? []) {
        const sid = Number(row.strategy_id);
        if (!Number.isFinite(sid)) continue;
        map[sid] =
          row.spots && typeof row.spots === "object" ? row.spots : {};
        changeMap[sid] =
          row.day_change_pct && typeof row.day_change_pct === "object"
            ? row.day_change_pct
            : {};
      }
      setSpotsByStrategy(map);
      setDayChangeByStrategy(changeMap);
    } catch (e) {
      console.error(e);
    }
  }, []);

  const fetchStrategies = React.useCallback(
    async (options?: { background?: boolean }) => {
      const background = options?.background ?? false;
      if (!background) {
        setLoading(true);
        setStrategies([]);
        // Keep prior spots until the new spots response arrives (avoids blank first paint).
      }
      const url = buildStrategiesUrl({
        completed,
        orderBy,
        startDate,
        endDate,
        search: debouncedSearch,
        exchange: exchangeFilter,
      });
      try {
        const res = await authFetch(url);
        const data = await res.json();
        if (data.next) {
          setNext(
            data.next.includes("api/") ? data.next.split("api/")[1] : data.next
          );
        } else {
          setNext(null);
        }
        const results: Strategy[] = data.results ?? [];
        setStrategies(results);
        void fetchPremiumNotional(results);
        void fetchStrategyCounts(results);
        void fetchStrategySpots(results);
        setOverallPnlRefreshKey((k) => k + 1);
      } catch (e) {
        console.error(e);
        if (!background) setStrategies([]);
      } finally {
        if (!background) setLoading(false);
      }
    },
    [
      completed,
      orderBy,
      startDate,
      endDate,
      debouncedSearch,
      exchangeFilter,
      fetchPremiumNotional,
      fetchStrategyCounts,
      fetchStrategySpots,
    ]
  );

  React.useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 350);
    return () => clearTimeout(t);
  }, [searchQuery]);

  React.useEffect(() => {
    void fetchStrategies();
  }, [fetchStrategies]);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await authFetch("market/research-reports/symbols/");
        if (!res.ok) return;
        const data = (await res.json()) as { symbols?: string[] };
        if (cancelled) return;
        setReportSymbols(
          new Set(
            (data.symbols ?? [])
              .map((s) => (s || "").trim().toUpperCase())
              .filter(Boolean)
          )
        );
      } catch (e) {
        console.error(e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const params = new URLSearchParams({
          page_size: "5",
          search: "ONE_DAY_VAR_PCT_OF_SPAN",
        });
        const res = await authFetch(
          `core/system-config/?${params.toString()}`
        );
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          results?: { key: string; value: string }[];
        };
        const row = (data.results ?? []).find(
          (r) => r.key === "ONE_DAY_VAR_PCT_OF_SPAN"
        );
        if (!row) return;
        const n = Number(row.value);
        if (!cancelled && Number.isFinite(n)) setOneDayVarPct(n);
      } catch (e) {
        console.error(e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const filtersAreDefault =
    orderBy === "-created_at" &&
    completed === "false" &&
    !startDate &&
    !endDate &&
    !debouncedSearch &&
    !exchangeFilter;

  useVisibilityAwareInterval(
    () => fetchStrategies({ background: true }),
    STRATEGIES_POLL_MS,
    { runImmediately: false, enabled: filtersAreDefault }
  );

  const runRefreshActiveStrategyTasks = React.useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = options?.silent ?? false;
      if (refreshMetricsInFlightRef.current) return;
      refreshMetricsInFlightRef.current = true;
      setRefreshingMetrics(true);
      const a = alertRef.current;
      if (!silent) {
        a.info("Running PnL, WPNL, spread, and margin refresh tasks…");
      }

      const listOpts = silent ? ({ background: true } as const) : undefined;

      try {
        const ids: string[] = [];
        for (const taskName of REFRESH_ACTIVE_STRATEGY_TASKS) {
          const response = await authFetch(
            `core/tasks/run/?task_name=${encodeURIComponent(taskName)}`,
            { method: "POST" }
          );
          const data = await response.json().catch(() => ({}));
          if (!response.ok) {
            if (!silent) {
              a.error(
                typeof data.error === "string"
                  ? data.error
                  : `Failed to enqueue: ${taskName}`
              );
            } else {
              console.error(
                "Scheduled metrics refresh: enqueue failed",
                taskName,
                data
              );
            }
            return;
          }
          if (data.task_id) ids.push(data.task_id);
        }

        if (ids.length !== REFRESH_ACTIVE_STRATEGY_TASKS.length) {
          if (!silent) {
            a.error("Could not queue all refresh tasks (missing task ids)");
          } else {
            console.error("Scheduled metrics refresh: missing task ids");
          }
          return;
        }

        const statuses = await Promise.all(
          ids.map((id) => waitForCeleryTaskComplete(id))
        );
        const allOk = statuses.every((s) => s === "SUCCESS");
        if (allOk) {
          if (!silent) {
            a.success("PnL, WPNL, spread, and margin refresh finished");
          }
        } else if (!silent) {
          a.error(
            `One or more refresh tasks finished with errors (${statuses.join(", ")})`
          );
        } else {
          console.error(
            "Scheduled metrics refresh: non-success statuses",
            statuses.join(", ")
          );
        }
        await fetchStrategies(listOpts);
      } catch (e) {
        console.error(e);
        if (!silent) {
          a.error(
            e instanceof Error
              ? e.message
              : "Failed to run or wait for refresh tasks"
          );
        }
        await fetchStrategies(listOpts);
      } finally {
        setRefreshingMetrics(false);
        refreshMetricsInFlightRef.current = false;
      }
    },
    [fetchStrategies]
  );

  const runRefreshStrategyMetrics = React.useCallback(
    async (strategyId: number) => {
      if (refreshingStrategyId != null || refreshingMetrics) return;
      setRefreshingStrategyId(strategyId);
      const a = alertRef.current;
      a.info(`Refreshing metrics for strategy ${strategyId}…`);
      try {
        const response = await authFetch(
          `myadmin/strategies/${strategyId}/refresh-metrics/`,
          { method: "POST" }
        );
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          a.error(
            typeof data.message === "string"
              ? data.message
              : typeof data.error === "string"
                ? data.error
                : "Failed to queue strategy metrics refresh"
          );
          return;
        }
        const taskId = data.task_id as string | undefined;
        if (!taskId) {
          a.error("Could not queue strategy metrics refresh (missing task id)");
          return;
        }
        const status = await waitForCeleryTaskComplete(taskId);
        if (status === "SUCCESS") {
          a.success(`Strategy ${strategyId} metrics refreshed`);
        } else {
          a.error(`Strategy metrics refresh finished with status ${status}`);
        }
        await fetchStrategies({ background: true });
      } catch (e) {
        console.error(e);
        a.error(
          e instanceof Error
            ? e.message
            : "Failed to run or wait for strategy metrics refresh"
        );
        await fetchStrategies({ background: true });
      } finally {
        setRefreshingStrategyId(null);
      }
    },
    [fetchStrategies, refreshingStrategyId, refreshingMetrics]
  );

  async function loadMoreStrategies() {
    if (!next) return;
    setLoading(true);
    const res = await authFetch(next);
    const data = await res.json();
    if (data.next) {
      setNext(data.next.includes("api/") ? data.next.split("api/")[1] : data.next);
    } else {
      setNext(null);
    }
    const added: Strategy[] = data.results ?? [];
    setStrategies((prev) => {
      const merged = [...prev, ...added];
      void fetchPremiumNotional(merged);
      void fetchStrategyCounts(merged);
      void fetchStrategySpots(merged);
      return merged;
    });
    setLoading(false);
  }

  const lastAdjustment = (s: Strategy): Version | null =>
    s.last_version != null
      ? { version: s.last_version, approved: Boolean(s.last_approved) }
      : null;

  const MismatchInfo = ({
    strategyId,
    details,
    checkedAt,
  }: {
    strategyId: number;
    details: PositionMismatchDetail[];
    checkedAt: string | null;
  }) => {
    const btnRef = React.useRef<HTMLButtonElement>(null);
    const [open, setOpen] = React.useState(false);
    const [pos, setPos] = React.useState<{ top: number; left: number } | null>(
      null
    );

    const toggle = () => {
      const el = btnRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const width = 320;
      const left = Math.min(
        Math.max(8, r.right - width),
        window.innerWidth - width - 8
      );
      setPos({ top: r.bottom + 4, left });
      setOpen((prev) => !prev);
    };

    return (
      <>
        <button
          ref={btnRef}
          type="button"
          className="btn btn-ghost btn-xs btn-square text-warning"
          aria-label="Position mismatches versus master"
          title="Follower cycles that did not match the master on the last auto-match check"
          aria-expanded={open}
          onClick={toggle}
        >
          <Info className="size-3.5" />
        </button>
        {open &&
          pos &&
          createPortal(
            <>
              <div
                className="fixed inset-0 z-[99]"
                onClick={() => setOpen(false)}
              />
              <div
                className="fixed z-[100] w-80 rounded-lg border border-base-300 bg-base-100 p-2 text-left shadow-xl"
                style={{ top: pos.top, left: pos.left }}
                role="dialog"
                aria-label="Position mismatches"
              >
                <div className="mb-1.5 text-[10px] font-medium text-base-content/60">
                  Vs master
                  {checkedAt ? ` · ${formatSnapshotAt(checkedAt)}` : ""}
                </div>
                <ul className="flex flex-col gap-1">
                  {details.map((row) => (
                    <li key={row.trade_cycle_id}>
                      <Link
                        href={`/admin/strategy/${strategyId}`}
                        className="block rounded-md px-1 py-0.5 text-[11px] leading-tight hover:bg-base-200"
                        onClick={() => setOpen(false)}
                      >
                        <span className="font-medium text-base-content/90">
                          {row.client_name || "Cycle"} #{row.trade_cycle_id}
                        </span>
                        <span className="mt-0.5 block tabular-nums text-base-content/60">
                          missing {row.missing} · extra {row.extra} · buy{" "}
                          {row.buy_mismatch} · sell {row.sell_mismatch}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            </>,
            document.body
          )}
      </>
    );
  };

  const pnlColor = (val: number | null) => {
    if (val == null) return "";
    return val > 0 ? "text-emerald-600 dark:text-emerald-400" : val < 0 ? "text-red-600 dark:text-red-400" : "";
  };

  const toNum = (v: number | string | null | undefined): number | null => {
    if (v == null || v === "") return null;
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) ? n : null;
  };

  const formatSnapshotAt = (iso: string | null) => {
    if (!iso) return null;
    try {
      return new Date(iso).toLocaleString(undefined, {
        dateStyle: "short",
        timeStyle: "short",
      });
    } catch {
      return iso;
    }
  };

  /** Display net Greeks (backend stores Δ to 4 dp). */
  const formatGreek = (v: number | string | null | undefined) => {
    const n = toNum(v);
    if (n == null) return "—";
    return n.toLocaleString(undefined, {
      minimumFractionDigits: 0,
      maximumFractionDigits: 4,
    });
  };

  /** Builder absolute-delta band in lakhs (e.g. 2 = ₹2L). Avoid en-dash — looks like minus. */
  const formatDeltaBandLakhs = (
    min: number | string | null | undefined,
    max: number | string | null | undefined
  ) => {
    const lo = toNum(min);
    const hi = toNum(max);
    if (lo == null && hi == null) return "—";
    const fmt = (n: number) =>
      `${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}L`;
    if (lo != null && hi != null) return `${fmt(lo)} to ${fmt(hi)}`;
    if (lo != null) return `≥ ${fmt(lo)}`;
    return `≤ ${fmt(hi!)}`;
  };

  /** Combined absolute delta = Σ (Δ × spot) across underlyings. */
  const combinedAbsDelta = (strategy: Strategy): number | null => {
    const deltas = strategy.greek_delta_by_underlying;
    const spots = strategy.greek_spot_by_underlying;
    if (!deltas && !spots) return null;
    const symbols = new Set([
      ...Object.keys(deltas || {}),
      ...Object.keys(spots || {}),
    ]);
    let sum = 0;
    let any = false;
    for (const sym of symbols) {
      if (!sym) continue;
      const delta = toNum(deltas?.[sym] ?? null);
      const spot = toNum(spots?.[sym] ?? null);
      if (delta == null || spot == null || spot <= 0) continue;
      sum += delta * spot;
      any = true;
    }
    return any ? sum : null;
  };

  const formatSpotPrice = (v: number | string) => {
    const n = typeof v === "number" ? v : Number(v);
    if (!Number.isFinite(n)) return String(v);
    return n.toLocaleString(undefined, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });
  };

  const formatSpotByUnderlying = (
    spots: SpotByUnderlying | null | undefined
  ): string[] => {
    if (!spots || typeof spots !== "object") return [];
    return Object.entries(spots)
      .filter(([sym]) => sym)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([sym, price]) => `${sym} ${formatSpotPrice(price)}`);
  };

  const formatDayChangePct = (v: number | string | undefined) => {
    const n = typeof v === "number" ? v : Number(v);
    if (!Number.isFinite(n)) return null;
    const sign = n > 0 ? "+" : "";
    return `${sign}${n.toFixed(2)}%`;
  };

  const SpotAtCalcLines = ({
    spots,
    title,
  }: {
    spots: SpotByUnderlying | null | undefined;
    title: string;
  }) => {
    const lines = formatSpotByUnderlying(spots);
    if (lines.length === 0) return null;
    return (
      <span
        className="text-[10px] text-base-content/55 tabular-nums leading-tight"
        title={title}
      >
        {lines.map((line) => (
          <span key={line} className="block whitespace-nowrap">
            @ {line}
          </span>
        ))}
      </span>
    );
  };

  const PremiumSplitCell = ({
    net,
    buy,
    short,
    last,
    emphasize,
  }: {
    net: number;
    buy?: number;
    short?: number;
    last?: boolean;
    emphasize?: boolean;
  }) => (
    <td
      className={`text-right py-0.5 align-top bg-base-100 leading-tight ${
        emphasize ? "font-medium" : ""
      }`}
    >
      <div
        className={`block w-full font-semibold px-1 ${
          net > 0
            ? "bg-emerald-500/15"
            : net < 0
              ? "bg-red-500/15"
              : "bg-base-content/10"
        } ${pnlColor(net)}`}
      >
        {formatLakhsIN(net)}
      </div>
      <div
        className={`text-[9px] font-normal ${last ? "" : "pr-1"} ${pnlColor(buy ?? null)}`}
      >
        <span className="text-base-content/40">B </span>
        {formatLakhsIN(buy)}
      </div>
      <div
        className={`text-[9px] font-normal ${last ? "" : "pr-1"} ${pnlColor(short ?? null)}`}
      >
        <span className="text-base-content/40">S </span>
        {formatLakhsIN(short)}
      </div>
    </td>
  );

  const formatExpiryLabel = (iso: string) => {
    try {
      const d = new Date(`${iso}T00:00:00`);
      return d.toLocaleDateString(undefined, {
        day: "2-digit",
        month: "short",
        year: "2-digit",
      });
    } catch {
      return iso;
    }
  };

  const PremiumNotionalInfo = ({ strategyId }: { strategyId: number }) => {
    const row = premiumNotionalByStrategy[strategyId];
    const hasData = Boolean(row && row.by_expiry.length > 0);
    const btnRef = React.useRef<HTMLButtonElement>(null);
    const [open, setOpen] = React.useState(false);
    const [pos, setPos] = React.useState<{ top: number; left: number } | null>(
      null
    );

    const show = React.useCallback(() => {
      if (!hasData || !row) return;
      const el = btnRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const width = 448; // 28rem
      const left = Math.min(
        Math.max(8, r.right - width),
        window.innerWidth - width - 8
      );
      const height = 88 + (row.by_expiry.length + 1) * 52;
      const below = r.bottom + 4;
      const top =
        below + height <= window.innerHeight - 8
          ? below
          : Math.max(8, r.top - height - 4);
      setPos({ top, left });
      setOpen(true);
    }, [hasData, row]);

    const hide = React.useCallback(() => setOpen(false), []);

    return (
      <>
        <button
          ref={btnRef}
          type="button"
          className={`btn btn-ghost btn-xs btn-square ${
            hasData ? "text-base-content/60" : "text-base-content/30"
          }`}
          aria-label="Premium and notional by expiry, split into buy and short"
          title={
            loadingPremiumNotional && !row
              ? "Loading premium / notional…"
              : hasData
                ? "Premium & notional by expiry, buy and short"
                : "No premium / notional data"
          }
          onMouseEnter={show}
          onMouseLeave={hide}
          onFocus={show}
          onBlur={hide}
        >
          {loadingPremiumNotional && !row ? (
            <span className="loading loading-spinner loading-xs" />
          ) : (
            <Info className="size-3.5" />
          )}
        </button>
        {open &&
          hasData &&
          row &&
          pos &&
          createPortal(
            <div
              className="pointer-events-none fixed z-[100] w-[28rem] rounded-lg border border-base-300 bg-base-100 p-2 shadow-xl text-left"
              style={{ top: pos.top, left: pos.left }}
              role="tooltip"
            >
              <div className="text-[10px] font-medium text-base-content/60 mb-1.5 leading-snug">
                Net, then B (long) and S (short). Premium = qty×LTP, notional = qty×spot.
              </div>
              <table className="w-full text-[11px] tabular-nums leading-tight bg-base-100">
                <thead>
                  <tr className="text-base-content/50 text-left bg-base-100">
                    <th className="font-medium pr-1 pb-0.5 bg-base-100">Exp</th>
                    <th className="font-medium text-right pr-1 pb-0.5 bg-base-100">
                      CE Prem
                    </th>
                    <th className="font-medium text-right pr-1 pb-0.5 bg-base-100">
                      PE Prem
                    </th>
                    <th className="font-medium text-right pr-1 pb-0.5 bg-base-100">
                      CE Not
                    </th>
                    <th className="font-medium text-right pb-0.5 bg-base-100">
                      PE Not
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-base-100">
                  {row.by_expiry.map((exp) => (
                    <tr
                      key={exp.expiry}
                      className="border-t border-base-300/40 bg-base-100"
                    >
                      <td className="pr-1 py-0.5 whitespace-nowrap text-base-content/70 bg-base-100 align-top">
                        {formatExpiryLabel(exp.expiry)}
                      </td>
                      <PremiumSplitCell
                        net={exp.call_premium}
                        buy={exp.buy_call_premium}
                        short={exp.short_call_premium}
                      />
                      <PremiumSplitCell
                        net={exp.put_premium}
                        buy={exp.buy_put_premium}
                        short={exp.short_put_premium}
                      />
                      <PremiumSplitCell
                        net={exp.call_notional}
                        buy={exp.buy_call_notional}
                        short={exp.short_call_notional}
                      />
                      <PremiumSplitCell
                        net={exp.put_notional}
                        buy={exp.buy_put_notional}
                        short={exp.short_put_notional}
                        last
                      />
                    </tr>
                  ))}

                  <tr className="border-t border-base-300 bg-base-100">
                    <td className="pr-1 py-0.5 whitespace-nowrap text-base-content/70 bg-base-100 align-top font-medium">
                      Net
                    </td>
                    <PremiumSplitCell
                      net={row.totals.call_premium}
                      buy={row.totals.buy_call_premium}
                      short={row.totals.short_call_premium}
                      emphasize
                    />
                    <PremiumSplitCell
                      net={row.totals.put_premium}
                      buy={row.totals.buy_put_premium}
                      short={row.totals.short_put_premium}
                      emphasize
                    />
                    <PremiumSplitCell
                      net={row.totals.call_notional}
                      buy={row.totals.buy_call_notional}
                      short={row.totals.short_call_notional}
                      emphasize
                    />
                    <PremiumSplitCell
                      net={row.totals.put_notional}
                      buy={row.totals.buy_put_notional}
                      short={row.totals.short_put_notional}
                      emphasize
                      last
                    />
                  </tr>
                </tbody>
              </table>
            </div>,
            document.body
          )}
      </>
    );
  };

  const AbsoluteDeltaInfo = ({ strategy }: { strategy: Strategy }) => {
    const deltas = strategy.greek_delta_by_underlying;
    const spots = strategy.greek_spot_by_underlying;
    const symbols = Array.from(
      new Set([
        ...Object.keys(deltas || {}),
        ...Object.keys(spots || {}),
      ])
    )
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));

    const rows = symbols.map((sym) => {
      const delta = toNum(deltas?.[sym] ?? null);
      const spot = toNum(spots?.[sym] ?? null);
      const abs =
        delta != null && spot != null && spot > 0 ? delta * spot : null;
      return { sym, delta, spot, abs };
    });
    const hasData = rows.some((r) => r.delta != null || r.spot != null);
    const combinedAbs = rows.reduce(
      (sum, r) => (r.abs != null ? sum + r.abs : sum),
      0
    );
    const hasCombined = rows.some((r) => r.abs != null);

    const btnRef = React.useRef<HTMLButtonElement>(null);
    const [open, setOpen] = React.useState(false);
    const [pos, setPos] = React.useState<{ top: number; left: number } | null>(
      null
    );

    const show = React.useCallback(() => {
      if (!hasData) return;
      const el = btnRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const width = 320;
      const left = Math.min(
        Math.max(8, r.right - width),
        window.innerWidth - width - 8
      );
      setPos({ top: r.bottom + 4, left });
      setOpen(true);
    }, [hasData]);

    const hide = React.useCallback(() => setOpen(false), []);

    return (
      <>
        <button
          ref={btnRef}
          type="button"
          className={`btn btn-ghost btn-xs btn-square ${
            hasData ? "text-base-content/60" : "text-base-content/30"
          }`}
          aria-label="Absolute delta by spot"
          title={
            hasData
              ? "Absolute delta (Δ × spot) by underlying"
              : "No per-underlying delta / spot"
          }
          onMouseEnter={show}
          onMouseLeave={hide}
          onFocus={show}
          onBlur={hide}
        >
          <Info className="size-3.5" />
        </button>
        {open &&
          hasData &&
          pos &&
          createPortal(
            <div
              className="pointer-events-none fixed z-[100] w-[20rem] rounded-lg border border-base-300 bg-base-100 p-2 shadow-xl text-left"
              style={{ top: pos.top, left: pos.left }}
              role="tooltip"
            >
              <div className="text-[10px] font-medium text-base-content/60 mb-1.5">
                Absolute delta = Δ × spot (lakhs)
              </div>
              <table className="w-full text-[11px] tabular-nums leading-tight bg-base-100">
                <thead>
                  <tr className="text-base-content/50 text-left bg-base-100">
                    <th className="font-medium pr-1 pb-0.5 bg-base-100">Und</th>
                    <th className="font-medium text-right pr-1 pb-0.5 bg-base-100">
                      Δ
                    </th>
                    <th className="font-medium text-right pr-1 pb-0.5 bg-base-100">
                      Spot
                    </th>
                    <th className="font-medium text-right pb-0.5 bg-base-100">
                      Abs Δ
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-base-100">
                  {rows.map((r) => (
                    <tr
                      key={r.sym}
                      className="border-t border-base-300/40 bg-base-100"
                    >
                      <td className="pr-1 py-0.5 whitespace-nowrap text-base-content/70 bg-base-100">
                        {r.sym}
                      </td>
                      <td
                        className={`text-right pr-1 py-0.5 bg-base-100 ${pnlColor(r.delta)}`}
                      >
                        {r.delta != null ? formatGreek(r.delta) : "—"}
                      </td>
                      <td className="text-right pr-1 py-0.5 bg-base-100 text-base-content/70">
                        {r.spot != null ? formatSpotPrice(r.spot) : "—"}
                      </td>
                      <td
                        className={`text-right py-0.5 bg-base-100 ${pnlColor(r.abs)}`}
                      >
                        {r.abs != null ? formatLakhsIN(r.abs) : "—"}
                      </td>
                    </tr>
                  ))}
                  {hasCombined ? (
                    <tr className="border-t border-base-300 bg-base-100 font-medium">
                      <td className="pr-1 py-0.5 whitespace-nowrap text-base-content/70 bg-base-100">
                        Combined
                      </td>
                      <td className="text-right pr-1 py-0.5 bg-base-100 text-base-content/50">
                        —
                      </td>
                      <td className="text-right pr-1 py-0.5 bg-base-100 text-base-content/50">
                        —
                      </td>
                      <td
                        className={`text-right py-0.5 bg-base-100 ${pnlColor(combinedAbs)}`}
                      >
                        {formatLakhsIN(combinedAbs)}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>,
            document.body
          )}
      </>
    );
  };

  const MarginUtilisedInfo = ({
    strategy,
    varPct,
  }: {
    strategy: Strategy;
    varPct: number;
  }) => {
    const span = toNum(strategy.margin_span);
    const exposure = toNum(strategy.margin_exposure);
    const premium = toNum(strategy.margin_premium);
    const total = toNum(strategy.margin_total);
    const blocked = toNum(strategy.margin_blocked);
    const oneDayVar = oneDayVarFromSpan(span, varPct);
    const hasData = strategy.margin_updated_at != null;

    const btnRef = React.useRef<HTMLButtonElement>(null);
    const [open, setOpen] = React.useState(false);
    const [pos, setPos] = React.useState<{ top: number; left: number } | null>(
      null
    );

    const show = React.useCallback(() => {
      if (!hasData) return;
      const el = btnRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const width = 240;
      const left = Math.min(
        Math.max(8, r.right - width),
        window.innerWidth - width - 8
      );
      setPos({ top: r.bottom + 4, left });
      setOpen(true);
    }, [hasData]);

    const hide = React.useCallback(() => setOpen(false), []);

    return (
      <>
        <button
          ref={btnRef}
          type="button"
          className={`btn btn-ghost btn-xs btn-square ${
            hasData ? "text-base-content/60" : "text-base-content/30"
          }`}
          aria-label="Margin breakdown"
          title={
            hasData
              ? "SPAN, exposure, premium (Kite basket, master book)"
              : "No basket margin yet — refresh metrics"
          }
          onMouseEnter={show}
          onMouseLeave={hide}
          onFocus={show}
          onBlur={hide}
        >
          <Info className="size-3.5" />
        </button>
        {open &&
          hasData &&
          pos &&
          createPortal(
            <div
              className="pointer-events-none fixed z-[100] w-[15rem] rounded-lg border border-base-300 bg-base-100 p-2 shadow-xl text-left"
              style={{ top: pos.top, left: pos.left }}
              role="tooltip"
            >
              <div className="text-[10px] font-medium text-base-content/60 mb-1.5">
                Master book · Kite SPAN calculator
              </div>
              <table className="w-full text-[11px] tabular-nums leading-tight bg-base-100">
                <tbody className="bg-base-100">
                  <tr className="bg-base-100">
                    <td className="pr-2 py-0.5 text-base-content/70">SPAN</td>
                    <td className="text-right py-0.5">
                      {span != null ? formatLakhsIN(span) : "—"}
                    </td>
                  </tr>
                  <tr className="border-t border-base-300/40 bg-base-100">
                    <td className="pr-2 py-0.5 text-base-content/70">Exposure</td>
                    <td className="text-right py-0.5">
                      {exposure != null ? formatLakhsIN(exposure) : "—"}
                    </td>
                  </tr>
                  <tr className="border-t border-base-300/40 bg-base-100">
                    <td className="pr-2 py-0.5 text-base-content/70">Premium</td>
                    <td className={`text-right py-0.5 ${pnlColor(premium)}`}>
                      {premium != null ? formatLakhsIN(premium) : "—"}
                    </td>
                  </tr>
                  <tr className="border-t border-base-300 bg-base-100 font-medium">
                    <td className="pr-2 py-0.5 text-base-content/70">Blocked</td>
                    <td className="text-right py-0.5">
                      {blocked != null ? formatLakhsIN(blocked) : "—"}
                    </td>
                  </tr>
                  <tr className="border-t border-base-300/40 bg-base-100">
                    <td className="pr-2 py-0.5 text-base-content/70">
                      1D VaR ({varPct}% SPAN)
                    </td>
                    <td className="text-right py-0.5">
                      {oneDayVar != null ? formatLakhsIN(oneDayVar) : "—"}
                    </td>
                  </tr>
                  <tr className="border-t border-base-300/40 bg-base-100">
                    <td className="pr-2 py-0.5 text-base-content/70">Kite total</td>
                    <td className="text-right py-0.5">
                      {total != null ? formatLakhsIN(total) : "—"}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>,
            document.body
          )}
      </>
    );
  };

  return (
    <div className="min-h-screen bg-base-200">
      <div className="max-w-10xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-4">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-primary/10">
              <LayoutList className="size-6 text-primary" />
            </div>
            <div>
              <h1 className="text-2xl font-semibold tracking-tight">Strategies</h1>
              <p className="text-sm text-base-content/60 mt-0.5">
                Manage and monitor deployed strategies
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[12rem] flex-1 sm:flex-none sm:w-56">
              <Search className="absolute z-10 left-3 top-1/2 -translate-y-1/2 size-4 opacity-50" />
              <input
                type="search"
                placeholder="Search strategy name"
                aria-label="Search strategies by name"
                className="input input-bordered input-sm w-full pl-9"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            <select
              value={exchangeFilter}
              onChange={(e) => setExchangeFilter(e.target.value)}
              className="select select-bordered select-sm w-auto min-w-[130px]"
              aria-label="Filter by exchange"
            >
              <option value="">All exchanges</option>
              {STRATEGY_EXCHANGE_OPTIONS.map((ex) => (
                <option key={ex} value={ex}>
                  {ex}
                </option>
              ))}
            </select>
            <select
              value={orderBy}
              onChange={(e) => setOrderBy(e.target.value)}
              className="select select-bordered select-sm w-auto min-w-[160px]"
            >
              {ORDER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <select
              value={completed}
              onChange={(e) => setCompleted(e.target.value)}
              className="select select-bordered select-sm w-auto min-w-[110px]"
            >
              <option value="">All</option>
              <option value="true">Completed</option>
              <option value="false">Not completed</option>
            </select>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="input input-bordered input-sm w-auto"
              title="Start date"
              aria-label="Start date"
            />
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="input input-bordered input-sm w-auto"
              title="End date"
              aria-label="End date"
            />
          </div>
        </header>



        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
          
          <div>
        <OverallPnlSummary
          startDate={startDate}
          endDate={endDate}
          completed={completed}
          refreshKey={overallPnlRefreshKey}
        />
        </div>


          <div className="flex items-center justify-end gap-1 shrink-0">
            <ExitTaskControl compact />
            <button
              type="button"
              onClick={() => setStrategyReportOpen(true)}
              className="btn btn-ghost btn-sm"
              title="View today's strategy report"
              aria-label="View today's strategy report"
            >
              📊 Report
            </button>
            <button
              type="button"
              onClick={() => void fetchStrategies()}
              disabled={loading}
              className="btn btn-ghost btn-sm btn-square"
              title="Reload strategies list"
              aria-label="Reload strategies list"
            >
              <ListRestart
                className={`size-4 ${loading ? "animate-spin" : ""}`}
              />
            </button>
            <button
              type="button"
              onClick={() => void runRefreshActiveStrategyTasks()}
              disabled={
                refreshingMetrics ||
                loading ||
                refreshingStrategyId != null
              }
              className="btn btn-ghost btn-sm btn-square"
              title="Queue PnL, WPNL, spread, and margin refresh jobs"
              aria-label="Queue PnL, WPNL, spread, and margin refresh jobs"
            >
              <RefreshCw
                className={`size-4 ${refreshingMetrics ? "animate-spin" : ""}`}
              />
            </button>
          </div>


        </div>

        <div className="rounded-xl border border-base-300/50 bg-base-100 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="table table-fixed" style={{ width: "max-content" }}>
              <colgroup>
                <col className="w-[11.5rem]" />
                <col className="w-[14rem]" />
                <col className="w-[5.75rem]" />
                <col className="w-[6.5rem]" />
                <col className="w-[7.5rem]" />
                <col className="w-[7rem]" />
                <col className="w-[7.25rem]" />
                <col className="w-[9.5rem]" />
                <col className="w-[9.75rem]" />
                <col className="w-[8.75rem]" />
                <col className="w-[5.75rem]" />
                <col className="w-[9.25rem]" />
              </colgroup>
              <thead>
                <tr className="border-b border-base-300/50">
                  <th className="font-medium text-base-content/70 px-2!">ID</th>
                  <th className="font-medium text-base-content/70 px-2!">
                    Name
                  </th>
                  <th className="font-medium text-base-content/70 text-right px-2!">
                    Status
                  </th>
                  <th className="font-medium text-base-content/70 text-right whitespace-nowrap px-2!">
                    Orders
                  </th>
                  <th className="font-medium text-base-content/70 text-right whitespace-nowrap">
                    <span className="block whitespace-nowrap">Greeks</span>
                    <span className="block text-[10px] font-normal leading-tight text-base-content/50">
                      Abs Δ / Δ band
                    </span>
                  </th>
                  <th className="font-medium text-base-content/70 text-right whitespace-nowrap">
                    Total PnL
                  </th>
                  <th className="font-medium text-base-content/70 text-right">
                    <span className="block whitespace-nowrap">Margin</span>
                    <span className="block text-[10px] font-normal leading-tight text-base-content/50">
                      Blocked / 1D VaR
                    </span>
                  </th>
                  <th className="font-medium text-base-content/70 text-right">
                    <span className="block whitespace-nowrap">Spread</span>
                    <span className="block text-[10px] font-normal leading-tight text-base-content/50">
                      Builder/ATM/Famous/Straddle
                    </span>
                  </th>
                  <th className="font-medium text-base-content/70 text-right whitespace-nowrap">
                    WPNL &amp; Mid WPNL
                  </th>
                  <th className="font-medium text-base-content/70 whitespace-nowrap">
                    Last adjustment
                  </th>
                  <th className="font-medium text-base-content/70">Allocated</th>
                  <th className="font-medium text-base-content/70 whitespace-nowrap">
                    Created At
                  </th>
                </tr>
              </thead>
              <tbody>
                {strategies.length === 0 && !loading && (
                  <tr>
                    <td colSpan={12} className="text-center py-16">
                      <p className="text-base-content/60">No strategies found.</p>
                      <p className="text-sm text-base-content/50 mt-1">
                        Try changing filters or create a new strategy.
                      </p>
                    </td>
                  </tr>
                )}

                {strategies.map((strategy) => {
                  const last = lastAdjustment(strategy);
                  const counts = countsByStrategy[strategy.id];
                  const pendingOrders = counts?.pending_orders_count;
                  const openOrders = counts?.open_orders_count;
                  const allocated = counts?.trade_cycle_count;
                  const mismatchCount = strategy.position_mismatch_count ?? 0;
                  const mismatchDetails = strategy.position_mismatch_details ?? [];
                  const matchingReportSymbols = (strategy.underlying_names ?? [])
                    .map((s) => s.trim().toUpperCase())
                    .filter((s) => s && reportSymbols.has(s))
                    .sort();
                  const oneDayVar =
                    strategy.margin_updated_at != null
                      ? oneDayVarFromSpan(
                          toNum(strategy.margin_span),
                          oneDayVarPct
                        )
                      : null;
                  return (
                    <tr
                      key={strategy.id}
                      className="hover:bg-base-200/50 transition-colors border-b border-base-300/30 last:border-0"
                    >
                      <td className="align-top px-2! font-mono text-sm text-base-content/70">
                        <div className="flex flex-col items-start gap-0.5">
                          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                            <Link
                              href={`/admin/strategy/${strategy.id}`}
                              className="link link-hover link-primary font-medium"
                            >
                              {strategy.id}
                            </Link>
                            {strategy.master_role ? (
                              <span
                                className={`badge badge-xs badge-soft w-fit ${
                                  strategy.master_role === "client"
                                    ? "badge-success"
                                    : "badge-info"
                                }`}
                              >
                                {strategy.master_role === "client"
                                  ? "Client"
                                  : "Internal"}
                              </span>
                            ) : null}
                          </div>
                          {(() => {
                            const live = spotsByStrategy[strategy.id];
                            const liveReady = Boolean(
                              live && Object.keys(live).length > 0
                            );
                            const spots = liveReady
                              ? live
                              : strategy.greek_spot_by_underlying;
                            if (!spots || typeof spots !== "object") return null;
                            const dayChange = liveReady
                              ? dayChangeByStrategy[strategy.id]
                              : undefined;
                            return Object.entries(spots)
                              .filter(([sym]) => sym)
                              .sort(([a], [b]) => a.localeCompare(b))
                              .map(([sym, price]) => {
                                const pctLabel = formatDayChangePct(
                                  dayChange?.[sym]
                                );
                                const pctNum = Number(dayChange?.[sym]);
                                return (
                                  <span
                                    key={sym}
                                    className="text-[11px] text-base-content/65 tabular-nums whitespace-nowrap"
                                    title={
                                      liveReady
                                        ? "Live underlying spot and day change vs previous close"
                                        : "Spot at last Greeks calc (live pending)"
                                    }
                                  >
                                    {sym} {formatSpotPrice(price)}
                                    {pctLabel ? (
                                      <span
                                        className={
                                          pctNum > 0
                                            ? "text-success"
                                            : pctNum < 0
                                              ? "text-error"
                                              : "text-base-content/55"
                                        }
                                      >
                                        {" "}
                                        {pctLabel}
                                      </span>
                                    ) : null}
                                  </span>
                                );
                              });
                          })()}
                          <div className="flex items-center">
                            <button
                              type="button"
                              className="btn btn-ghost btn-xs btn-square shrink-0 relative z-10"
                              disabled={
                                refreshingStrategyId != null ||
                                refreshingMetrics ||
                                loading
                              }
                              title="Refresh PnL, WPNL, spread, and margin for this strategy"
                              aria-label={`Refresh metrics for ${strategy.name}`}
                              onClick={() => {
                                void runRefreshStrategyMetrics(strategy.id);
                              }}
                            >
                              <RefreshCw
                                className={`size-3.5 ${
                                  refreshingStrategyId === strategy.id
                                    ? "animate-spin"
                                    : ""
                                }`}
                              />
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-xs btn-square shrink-0 relative z-10"
                              disabled={!strategy.builder_id}
                              title={
                                strategy.builder_id
                                  ? "Spread charts"
                                  : "No linked builder"
                              }
                              aria-label={
                                strategy.builder_id
                                  ? `Spread charts for ${strategy.name}`
                                  : "No linked builder"
                              }
                              onClick={() => {
                                if (strategy.builder_id) {
                                  setSpreadCharts({
                                    builderId: strategy.builder_id,
                                    name: strategy.name,
                                  });
                                }
                              }}
                            >
                              <LineChart className="size-3.5" />
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost btn-xs btn-square shrink-0 relative z-10"
                              disabled={!strategy.builder_id}
                              title={
                                strategy.builder_id
                                  ? "Edit builder"
                                  : "No linked builder"
                              }
                              aria-label={
                                strategy.builder_id
                                  ? `Edit builder for ${strategy.name}`
                                  : "No linked builder"
                              }
                              onClick={() => {
                                if (strategy.builder_id) {
                                  setEditingBuilderId(strategy.builder_id);
                                }
                              }}
                            >
                              <Edit2 className="size-3.5" />
                            </button>
                          </div>
                        </div>
                      </td>
                      <td className="align-top px-2! overflow-hidden">
                        <div className="flex flex-col items-start gap-0.5 min-w-0 w-full">
                          <div className="flex items-start gap-0.5 min-w-0 w-full">
                            <Link
                              href={`/admin/strategy/${strategy.id}`}
                              className="link link-hover link-primary font-medium wrap-anywhere whitespace-normal leading-snug min-w-0"
                            >
                              {strategy.name}
                            </Link>
                            <button
                              type="button"
                              className="btn btn-ghost btn-xs btn-square shrink-0 relative z-10 mt-0.5"
                              disabled={(strategy.underlying_names ?? []).length === 0}
                              title={
                                (strategy.underlying_names ?? []).length > 0
                                  ? "Underlying price (last 30 min)"
                                  : "No underlyings"
                              }
                              aria-label={
                                (strategy.underlying_names ?? []).length > 0
                                  ? `Underlying price chart for ${strategy.name}`
                                  : "No underlyings"
                              }
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                if ((strategy.underlying_names ?? []).length > 0) {
                                  setUnderlyingPrice({
                                    strategyId: strategy.id,
                                    name: strategy.name,
                                  });
                                }
                              }}
                            >
                              <CandlestickChart className="size-3.5" />
                            </button>
                          </div>
                          {strategy.exchange ? (
                            <span className="badge badge-ghost badge-xs">
                              {strategy.exchange}
                            </span>
                          ) : null}
                          <ResearchReportNameAffordance
                            symbols={matchingReportSymbols}
                            onOpen={setReportModalSymbols}
                          />
                        </div>
                      </td>
                      <td className="text-right align-top px-2!">
                        <div className="flex flex-col items-end gap-1">
                          {strategy.builder_status ? (
                            <span
                              title="Builder status"
                              className={`inline-flex px-1 py-0 rounded-md text-xs font-medium border ${
                                strategy.builder_status === "ACTIVE"
                                  ? "border-success/40 bg-success/10 text-success"
                                  : strategy.builder_status === "INACTIVE"
                                    ? "border-error/40 bg-error/10 text-error"
                                    : strategy.builder_status === "EXITED"
                                      ? "border-base-content/25 bg-base-300/40 text-base-content/70"
                                      : strategy.builder_status.startsWith("EXIT")
                                        ? "border-warning/40 bg-warning/10 text-warning"
                                        : "border-base-content/25 bg-base-300/40 text-base-content/80"
                              }`}
                            >
                              {strategy.builder_status}
                            </span>
                          ) : (
                            <span className="inline-flex px-2 py-0.5 rounded-md bg-base-300/50 text-base-content/60 text-xs font-medium">
                              No builder
                            </span>
                          )}
                          <span
                            title="Auto-match runs used / max allowed"
                            className={`text-[13px] tabular-nums font-medium whitespace-nowrap ${
                              strategy.auto_match_max != null &&
                              (strategy.auto_match_count ?? 0) >= strategy.auto_match_max
                                ? "text-warning"
                                : "text-base-content/70"
                            }`}
                          >
                            Match{" "}
                            {strategy.auto_match_count ?? 0}
                            {strategy.auto_match_max != null
                              ? `/${strategy.auto_match_max}`
                              : ""}
                          </span>
                          <span
                            title="Auto-approve runs used / max allowed"
                            className={`text-[13px] tabular-nums font-medium whitespace-nowrap ${
                              strategy.auto_approve_max != null &&
                              (strategy.auto_approve_count ?? 0) >=
                                strategy.auto_approve_max
                                ? "text-warning"
                                : "text-base-content/70"
                            }`}
                          >
                            Adj{" "}
                            {strategy.auto_approve_count ?? 0}
                            {strategy.auto_approve_max != null
                              ? `/${strategy.auto_approve_max}`
                              : ""}
                          </span>
                        </div>
                      </td>
                      <td className="text-right align-top px-2!">
                        <div className="flex flex-col items-end gap-0.5 tabular-nums text-sm whitespace-nowrap">
                          <span
                            title={
                              loadingCounts && pendingOrders == null
                                ? "Loading order counts"
                                : "Pending orders"
                            }
                            className={`font-medium ${
                              (pendingOrders ?? 0) > 0
                                ? "text-warning"
                                : "text-base-content/90"
                            }`}
                          >
                            Pend {pendingOrders == null ? "—" : pendingOrders}
                          </span>
                          <span
                            title="Open orders at broker"
                            className={`font-medium text-[13px] ${
                              (openOrders ?? 0) > 0
                                ? "text-warning"
                                : "text-base-content/70"
                            }`}
                          >
                            Open {openOrders == null ? "—" : openOrders}
                          </span>
                          {strategy.last_version != null && (
                            <span
                              title={
                                strategy.last_completed
                                  ? "Latest adjustment complete"
                                  : "Latest adjustment not complete"
                              }
                              className="inline-flex items-center justify-end gap-1 font-medium text-[13px] text-base-content/70"
                            >
                              Last
                              {strategy.last_completed ? (
                                <Check className="size-3.5 text-success" aria-hidden />
                              ) : (
                                <X className="size-3.5 text-error" aria-hidden />
                              )}
                            </span>
                          )}
                          {mismatchCount > 0 ? (
                            <span className="inline-flex items-center justify-end gap-0.5 font-medium text-warning">
                              <span title="Follower cycles that did not match the master on the last auto-match check">
                                Mis {mismatchCount}
                              </span>
                              <MismatchInfo
                                strategyId={strategy.id}
                                details={mismatchDetails}
                                checkedAt={strategy.position_mismatch_at}
                              />
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className="text-right align-top">
                        <div className="flex flex-col items-end gap-0.5 tabular-nums text-sm whitespace-nowrap">
                          <span className="inline-flex items-center justify-end gap-0.5">
                            <span
                              title="Combined absolute delta (Δ × spot)"
                              className={`font-medium text-base-content/90 ${pnlColor(
                                combinedAbsDelta(strategy)
                              )}`}
                            >
                              {formatLakhsIN(combinedAbsDelta(strategy))}
                            </span>
                            <AbsoluteDeltaInfo strategy={strategy} />
                          </span>
                          <span
                            title="Builder absolute-delta band (lakhs)"
                            className="font-medium text-base-content/70 text-[13px]"
                          >
                            {formatDeltaBandLakhs(
                              strategy.delta_band_min,
                              strategy.delta_band_max
                            )}
                          </span>
                          <span className="text-[10px] text-base-content/60 tabular-nums leading-tight whitespace-nowrap">
                            {formatSnapshotAt(strategy.greek_updated_at) ?? "—"}
                          </span>
                          <SpotAtCalcLines
                            spots={strategy.greek_spot_by_underlying}
                            title="Spot when Greeks were calculated"
                          />
                        </div>
                      </td>
                      <td className="text-right align-top">
                        <div className="flex flex-col items-end gap-1">
                          <span className="inline-flex items-center justify-end gap-0.5">
                            <span
                              className={`font-semibold tabular-nums text-sm whitespace-nowrap ${pnlColor(
                                toNum(strategy.pnl_total)
                              )}`}
                            >
                              {toNum(strategy.pnl_total) != null
                                ? formatMoneyIN(toNum(strategy.pnl_total)!)
                                : "—"}
                            </span>
                            <PremiumNotionalInfo strategyId={strategy.id} />
                          </span>
                          <span className="text-[10px] text-base-content/60 tabular-nums leading-tight whitespace-nowrap">
                            {formatSnapshotAt(strategy.pnl_updated_at) ?? "—"}
                          </span>
                        </div>
                      </td>
                      <td className="text-right align-top">
                        <div className="flex flex-col items-end gap-0.5">
                          <span className="inline-flex items-center justify-end gap-0.5">
                            <span
                              className="font-semibold tabular-nums text-sm whitespace-nowrap"
                              title="Blocked margin (SPAN + exposure)"
                            >
                              {strategy.margin_updated_at != null &&
                              toNum(strategy.margin_blocked) != null
                                ? formatLakhsIN(toNum(strategy.margin_blocked))
                                : "—"}
                            </span>
                            <MarginUtilisedInfo
                              strategy={strategy}
                              varPct={oneDayVarPct}
                            />
                          </span>
                          <span
                            className="font-medium text-base-content/70 text-[13px] tabular-nums whitespace-nowrap"
                            title={`1D VaR = ${oneDayVarPct}% of SPAN`}
                          >
                            {oneDayVar != null
                              ? formatLakhsIN(oneDayVar)
                              : "—"}
                          </span>
                          <span className="text-[10px] text-base-content/60 tabular-nums leading-tight whitespace-nowrap">
                            {formatSnapshotAt(strategy.margin_updated_at) ?? "—"}
                          </span>
                        </div>
                      </td>
                      <td className="text-right align-top">
                        <div className="flex flex-col items-end gap-0.5">
                          {(
                            [
                              [
                                ["Builder", strategy.atm_spread],
                                ["ATM", strategy.atm_strike_spread],
                              ],
                              [
                                ["Famous", strategy.famous_strike_spread],
                                ["Straddle", strategy.straddle_level],
                              ],
                            ] as const
                          ).map((pair, i) => (
                            <span
                              key={i}
                              className="inline-flex items-baseline justify-end gap-2.5 whitespace-nowrap"
                            >
                              {pair.map(([label, value]) => (
                                <span
                                  key={label}
                                  className="inline-flex items-baseline gap-1"
                                >
                                  <span className="text-[10px] font-medium text-base-content/50">
                                    {label}
                                  </span>
                                  <span className="font-semibold tabular-nums text-sm">
                                    {toNum(value) != null
                                      ? `${toNum(value)!.toFixed(2)}%`
                                      : "—"}
                                  </span>
                                </span>
                              ))}
                            </span>
                          ))}
                          <span className="text-[10px] text-base-content/60 tabular-nums leading-tight whitespace-nowrap">
                            {formatSnapshotAt(strategy.spread_updated_at) ?? "—"}
                          </span>
                          <SpotAtCalcLines
                            spots={strategy.spread_spot_by_underlying}
                            title="Spot when spread was calculated"
                          />
                        </div>
                      </td>
                      <td className="text-right">
                        <div className="flex flex-col items-end gap-1 text-sm">
                          <span
                            className={`font-semibold tabular-nums ${pnlColor(
                              toNum(strategy.wpnl_total)
                            )}`}
                          >
                            {toNum(strategy.wpnl_total) != null
                              ? formatMoneyIN(toNum(strategy.wpnl_total)!)
                              : "—"}
                          </span>
                          <span
                            className={`font-semibold tabular-nums ${pnlColor(
                              toNum(strategy.mid_wpnl_total)
                            )}`}
                          >
                            {toNum(strategy.mid_wpnl_total) != null
                              ? formatMoneyIN(toNum(strategy.mid_wpnl_total)!)
                              : "—"}
                          </span>
                          <span className="text-[10px] text-base-content/60 tabular-nums leading-tight">
                            {formatSnapshotAt(strategy.wpnl_updated_at) ?? "—"}
                          </span>
                          <SpotAtCalcLines
                            spots={strategy.wpnl_spot_by_underlying}
                            title="Spot when WPNL was calculated"
                          />
                        </div>
                      </td>
                      <td className="align-top">
                        {last ? (
                          <span className="inline-flex items-center gap-1.5">
                            <span className="font-medium text-base-content/90">
                              v{last.version}
                            </span>
                            <span
                              className={`badge badge-sm ${
                                last.approved
                                  ? "badge-success"
                                  : "badge-error badge-outline"
                              }`}
                            >
                              {last.approved ? "Approved" : "Pending"}
                            </span>
                          </span>
                        ) : (
                          <span className="text-base-content/50">—</span>
                        )}
                      </td>
                      <td className="align-top">
                        {allocated == null ? "—" : allocated}
                      </td>
                      <td className="align-top text-xs text-base-content/70 tabular-nums whitespace-nowrap">
                        {formatSnapshotAt(strategy.created_at) ?? "—"}
                      </td>
                    </tr>
                  );
                })}

                {loading && strategies.length === 0 &&
                  Array.from({ length: 3 }).map((_, i) => (
                    <tr key={`skeleton-${i}`} className="border-b border-base-300/30">
                      {Array.from({ length: 12 }).map((_, j) => (
                        <td key={j}>
                          <div className="h-5 bg-base-300/40 rounded animate-pulse" />
                        </td>
                      ))}
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>

        {next && !loading && (
          <div className="mt-6 flex justify-center">
            <button
              onClick={loadMoreStrategies}
              className="btn btn-outline btn-sm"
            >
              Load more
            </button>
          </div>
        )}
      </div>

      <br />
      <br />

      {reportModalSymbols && reportModalSymbols.length > 0 && (
        <ResearchReportHtmlModal
          symbols={reportModalSymbols}
          onClose={() => setReportModalSymbols(null)}
        />
      )}

      {strategyReportOpen && (
        <StrategyDailyReportModal
          onClose={() => setStrategyReportOpen(false)}
        />
      )}

      {editingBuilderId != null && (
        <StrategyBuilderEditModal
          builderId={editingBuilderId}
          onClose={() => setEditingBuilderId(null)}
          onSaved={() => void fetchStrategies({ background: true })}
        />
      )}

      {spreadCharts != null && (
        <BuilderSpreadChartsModal
          builderId={spreadCharts.builderId}
          builderName={spreadCharts.name}
          onClose={() => setSpreadCharts(null)}
        />
      )}

      {underlyingPrice != null && (
        <StrategyUnderlyingPriceModal
          strategyId={underlyingPrice.strategyId}
          name={underlyingPrice.name}
          onClose={() => setUnderlyingPrice(null)}
        />
      )}
    </div>
  );
}
