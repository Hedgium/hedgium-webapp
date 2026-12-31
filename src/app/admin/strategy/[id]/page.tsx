"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { useParams } from "next/navigation";
import { authFetch } from "@/utils/api";
import { waitForCeleryTaskComplete } from "@/utils/celeryTask";
import Adjustments, { type AdjustmentData } from "@/components/admin/Adjustments";
import Link from "next/link";
import TradeCycles, { type TradeCycle } from "@/components/admin/TradeCycles";
import { formatDateTimeMinutes } from "@/utils/formatDate";
import { formatLakhsIN, formatMoneyIN } from "@/utils/formatNumber";
import useAlert from "@/hooks/useAlert";
import { useVisibilityAwareInterval } from "@/hooks/useVisibilityAwareInterval";
import {
  CheckCircle,
  ChevronLeft,
  ClipboardList,
  Database,
  History,
  Layers,
  LineChart,
  Table2,
  Activity,
  RotateCcw,
  RotateCw,
  SlidersHorizontal,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import StrategyAdjustmentsSkeleton from "@/components/skeletons/StrategyAdjustmentsSkeleton";
import StrategyTradeCyclesSkeleton from "@/components/skeletons/StrategyTradeCyclesSkeleton";
import TradeCycleDetailsModalSkeleton from "@/components/skeletons/TradeCycleDetailsModalSkeleton";
import ManualAdjustmentModal, {
  type ManualAdjustmentInitialValues,
} from "@/components/admin/strategy/ManualAdjustmentModal";
import AdjustmentTriggerMenu from "@/components/admin/strategy/AdjustmentTriggerMenu";

const StrategyMetricSnapshotsModal = dynamic(
  () => import("@/components/admin/strategy/StrategyMetricSnapshots"),
  { ssr: false, loading: () => null }
);

const StrategyOptionChainModal = dynamic(
  () => import("@/components/admin/strategy/StrategyOptionChainModal"),
  { ssr: false, loading: () => null }
);

const BuilderSpreadChartsModal = dynamic(
  () => import("@/components/admin/builder/BuilderSpreadChartsModal"),
  { ssr: false, loading: () => null }
);

const TradeCycleDetailsModal = dynamic(
  () => import("@/components/admin/TradeCycleDetailsModal"),
  { ssr: false, loading: () => null }
);

type StrategyTab =
  | "positions"
  | "orders"
  | "stored"
  | "cycles"
  | "adjustments"
  | "snapshots";

const STRATEGY_TABS: {
  id: StrategyTab;
  label: string;
  icon: LucideIcon;
}[] = [
  { id: "positions", label: "Live positions", icon: Wallet },
  { id: "orders", label: "Live orders", icon: ClipboardList },
  { id: "stored", label: "All positions", icon: Database },
  { id: "cycles", label: "Trade cycles", icon: Layers },
  { id: "adjustments", label: "Adjustments", icon: SlidersHorizontal },
  { id: "snapshots", label: "Spot snapshot history", icon: History },
];


interface SpotSnapshot {
  underlying: string;
  spot_price: number | string;
  quoted_spot?: number | string | null;
  captured_at: string;
}

interface StrategyDetail {
  id: number;
  name: string;
  description?: string | null;
  margin_required: number;
  exchange?: string;
  underlying_names?: string[];
  created_at: string;
  source?: string | null;
  is_active: boolean;
  builder_id?: number | null;
  completed: boolean;
  completed_at?: string | null;
  trade_cycle_count: number;
  wpnl_total?: number | string | null;
  mid_wpnl_total?: number | string | null;
  atm_spread?: number | string | null;
  atm_strike_spread?: number | string | null;
  famous_strike_spread?: number | string | null;
  straddle_level?: number | string | null;
  wpnl_updated_at?: string | null;
  spread_updated_at?: string | null;
  pnl_total?: number | string | null;
  pnl_updated_at?: string | null;
  adjustment_count: number;
  leg_count: number;
  multiplier_allowed?: boolean;
  /** Uppercase symbol -> Zerodha underlying instrument_token from builder legs */
  underlying_instrument_tokens?: Record<string, number>;
  latest_spot_snapshots?: SpotSnapshot[];
  recent_spot_snapshots?: SpotSnapshot[];
}

type SpotByUnderlying = Record<string, number>;

const LIVE_SPOTS_POLL_MS = 5_000;

function formatDayChangePct(v: number | string | undefined): string | null {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return null;
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(2)}%`;
}

function formatSnapshotAt(iso: string | null | undefined): string | null {
  if (!iso) return null;
  try {
    return new Date(iso).toLocaleString(undefined, {
      dateStyle: "short",
      timeStyle: "short",
    });
  } catch {
    return iso;
  }
}

function Metric({
  label,
  value,
  title,
  valueClassName = "text-base-content",
}: {
  label: string;
  value: React.ReactNode;
  title?: string;
  valueClassName?: string;
}) {
  return (
    <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap" title={title}>
      <span className="text-[10px] font-semibold uppercase tracking-wide text-base-content/45">
        {label}
      </span>
      <span className={`text-sm font-semibold tabular-nums ${valueClassName}`}>{value}</span>
    </span>
  );
}

function mapAdjustmentToInitial(adj: AdjustmentData): ManualAdjustmentInitialValues {
  return {
    heading: "Duplicate Adjustment",
    title: adj.title ? `Copy of ${adj.title}` : `Copy of v${adj.version}`,
    notes: adj.notes ?? "",
    autoTrade: adj.auto_trade ?? false,
    requireEntrySpread: adj.require_entry_spread === true || adj.version === 1,
    exchange: adj.legs[0]?.exchange ?? "NFO",
    legs: adj.legs.map((leg) => ({
      leg_index: leg.leg_index,
      action: leg.action,
      instrument: leg.instrument,
      quantity: leg.quantity,
      price: leg.price ?? null,
      order_type: leg.order_type,
      exchange: leg.exchange ?? "NFO",
      lot_size: leg.lot_size ?? 75,
      token: leg.token ?? "",
    })),
  };
}

export default function StrategyDetailPage() {
  const [strategy, setStrategy] = useState<StrategyDetail | null>(null);
  const [trade_cycles, setTradeCycles] = useState<TradeCycle[]>([]);
  const [loading, setLoading] = useState(true);
  const [tradeCyclesLoading, setTradeCyclesLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<StrategyTab>("positions");
  const [bookCounts, setBookCounts] = useState<{
    positions: number | null;
    orders: number | null;
  }>({ positions: null, orders: null });
  const [completingStrategy, setCompletingStrategy] = useState(false);
  const [uncompletingStrategy, setUncompletingStrategy] = useState(false);
  const [manualAdjustmentInitial, setManualAdjustmentInitial] =
    useState<ManualAdjustmentInitialValues | null>(null);
  const [showOptionChainModal, setShowOptionChainModal] = useState(false);
  const [showMetricSnapshotsModal, setShowMetricSnapshotsModal] = useState(false);
  const [showSpreadCharts, setShowSpreadCharts] = useState(false);
  const [strategyRefreshing, setStrategyRefreshing] = useState(false);
  const [adjustmentsRefreshVersion, setAdjustmentsRefreshVersion] = useState(0);
  const [liveSpots, setLiveSpots] = useState<SpotByUnderlying>({});
  const [dayChangePct, setDayChangePct] = useState<SpotByUnderlying>({});
  const alert = useAlert();

  const params = useParams<{ id: string }>();
  const { id } = params;
  const strategyId = Number(id);

  function refreshStrategyAndAdjustments(opts?: { silent?: boolean }) {
    void fetchStrategyData(opts);
    setAdjustmentsRefreshVersion((v) => v + 1);
  }

  async function fetchStrategyData(opts?: { silent?: boolean }) {
    const silent = opts?.silent ?? false;
    if (silent) {
      setStrategyRefreshing(true);
    } else {
      setLoading(true);
    }
    try {
      const res = await authFetch(`myadmin/strategies/${id}/`);
      const data = await res.json();
      // console.log(data);
      setStrategy(data);
    } catch (error) {
      console.error("Error fetching strategy data:", error);
    } finally {
      if (silent) {
        setStrategyRefreshing(false);
      } else {
        setLoading(false);
      }
    }
  }

  async function refreshStrategyMetrics() {
    if (strategyRefreshing || !Number.isFinite(strategyId)) return;
    setStrategyRefreshing(true);
    alert.info("Refreshing PnL, WPNL, spread, and margin…");
    try {
      const response = await authFetch(
        `myadmin/strategies/${strategyId}/refresh-metrics/`,
        { method: "POST" }
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        alert.error(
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
        alert.error("Could not queue strategy metrics refresh (missing task id)");
        return;
      }
      const status = await waitForCeleryTaskComplete(taskId);
      if (status === "SUCCESS") {
        alert.success("Strategy metrics refreshed");
      } else {
        alert.error(`Strategy metrics refresh finished with status ${status}`);
      }
      const res = await authFetch(`myadmin/strategies/${id}/`);
      setStrategy(await res.json());
      setAdjustmentsRefreshVersion((v) => v + 1);
      await fetchTradeCycles();
    } catch (e) {
      console.error(e);
      alert.error(
        e instanceof Error
          ? e.message
          : "Failed to run or wait for strategy metrics refresh"
      );
      try {
        const res = await authFetch(`myadmin/strategies/${id}/`);
        setStrategy(await res.json());
        await fetchTradeCycles();
      } catch {
        /* ignore refetch error */
      }
    } finally {
      setStrategyRefreshing(false);
    }
  }

  async function fetchTradeCycles() {
    try {
      setTradeCyclesLoading(true);
      const res = await authFetch(`myadmin/trade-cycles/${id}/?page=1&page_size=100`);
      const data = await res.json();
      const results = (data.results ?? []) as TradeCycle[];
      setTradeCycles(results);
      return results;
    } catch (error) {
      console.error("Error fetching trade cycles:", error);
      return [];
    } finally {
      setTradeCyclesLoading(false);
    }
  }

  async function completeStrategy() {
    if (
      !confirm(
        "Are you sure you want to mark this strategy as completed? This will close all associated trade cycles."
      )
    ) {
      return;
    }

    setCompletingStrategy(true);
    try {
      const res = await authFetch(`myadmin/strategies/${id}/complete/`, {
        method: "POST",
      });
      const data = await res.json();

      if (res.ok && data.status === "success") {
        alert.success(data.message || "Strategy marked as completed successfully");
        await fetchStrategyData({ silent: true });
        await fetchTradeCycles();
      } else {
        alert.error(data.message || "Failed to complete strategy");
      }
    } catch (error) {
      console.error("Error completing strategy:", error);
      alert.error("Error completing strategy");
    } finally {
      setCompletingStrategy(false);
    }
  }

  async function uncompleteStrategy() {
    if (
      !confirm(
        "Undo “mark complete” for this strategy?\n\n" +
          "The strategy will show as active again and a linked builder (if any) will return from Exited to Active. " +
          "Trade cycles that were closed together with that completion (same time window) will be reopened; " +
          "cycles that were already closed before that stay closed."
      )
    ) {
      return;
    }

    setUncompletingStrategy(true);
    try {
      const res = await authFetch(`myadmin/strategies/${id}/uncomplete/`, {
        method: "POST",
      });
      const data = await res.json();

      if (res.ok && data.status === "success") {
        alert.success(data.message || "Strategy is active again");
        await fetchStrategyData({ silent: true });
        await fetchTradeCycles();
      } else {
        alert.error(data.message || "Failed to undo completion");
      }
    } catch (error) {
      console.error("Error undoing strategy completion:", error);
      alert.error("Error undoing strategy completion");
    } finally {
      setUncompletingStrategy(false);
    }
  }

  const fetchLiveSpots = useCallback(async () => {
    if (!Number.isFinite(strategyId)) return;
    try {
      const res = await authFetch(
        `myadmin/strategies/spots/?strategy_ids=${encodeURIComponent(String(strategyId))}`
      );
      if (!res.ok) return;
      const data = (await res.json()) as {
        strategies?: {
          strategy_id: number;
          spots?: SpotByUnderlying;
          day_change_pct?: SpotByUnderlying;
        }[];
      };
      const row = (data.strategies ?? []).find(
        (item) => Number(item.strategy_id) === strategyId
      );
      setLiveSpots(row?.spots && typeof row.spots === "object" ? row.spots : {});
      setDayChangePct(
        row?.day_change_pct && typeof row.day_change_pct === "object"
          ? row.day_change_pct
          : {}
      );
    } catch (error) {
      console.error("Error fetching live spots:", error);
    }
  }, [strategyId]);

  useEffect(() => {
    fetchStrategyData();
    fetchTradeCycles();
    void fetchLiveSpots();
  }, [id, fetchLiveSpots]);

  useVisibilityAwareInterval(() => fetchLiveSpots(), LIVE_SPOTS_POLL_MS, {
    runImmediately: false,
    enabled: Number.isFinite(strategyId),
  });

  const pnlColor = (val: number | null) => {
    if (val == null) return "";
    return val > 0
      ? "text-emerald-600 dark:text-emerald-400"
      : val < 0
        ? "text-red-600 dark:text-red-400"
        : "";
  };

  const toNum = (v: number | string | null | undefined): number | null => {
    if (v == null || v === "") return null;
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) ? n : null;
  };

  const masterCycle = useMemo(
    () => trade_cycles.find((cycle) => cycle.is_master) ?? null,
    [trade_cycles]
  );
  const cycleSection =
    activeTab === "positions" || activeTab === "orders" || activeTab === "stored"
      ? activeTab
      : null;
  const tabCount = (id: StrategyTab): number | null => {
    if (id === "positions") return bookCounts.positions;
    if (id === "orders") return bookCounts.orders;
    if (id === "stored") return masterCycle?.no_of_positions ?? null;
    if (id === "cycles") return trade_cycles.length;
    if (id === "adjustments") return strategy?.adjustment_count ?? 0;
    if (id === "snapshots") return strategy?.recent_spot_snapshots?.length ?? 0;
    return null;
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-base-200">
        <div className="w-full px-3 py-3 sm:px-4">
          <div className="h-6 bg-base-300/60 rounded w-24 mb-3 animate-pulse" />
          <div className="h-8 bg-base-300/60 rounded w-72 mb-2 animate-pulse" />
          <div className="h-4 bg-base-300/60 rounded w-40 mb-3 animate-pulse" />
          <StrategyAdjustmentsSkeleton />
          <StrategyTradeCyclesSkeleton />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-base-200 overflow-y-auto">
      <div className="w-full px-3 py-3 sm:px-4">
        <Link
          href="/admin"
          className="mb-2 inline-flex items-center gap-1 text-xs text-base-content/70 hover:text-primary transition-colors"
        >
          <ChevronLeft className="size-3.5" />
          Back to strategies
        </Link>

        <header className="mb-3 rounded-xl border border-base-300/70 bg-base-100/70">
          <div className="flex flex-col gap-2 px-3 py-2 lg:flex-row lg:items-center lg:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h1 className="truncate text-lg font-semibold tracking-tight">
                  {strategy?.name}
                </h1>
                {strategy?.completed ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                    <CheckCircle className="size-3" />
                    Completed
                  </span>
                ) : (
                  <span className="inline-flex rounded-md bg-base-300/50 px-1.5 py-0.5 text-[11px] font-medium text-base-content/80">
                    Active
                  </span>
                )}
                <span className="font-mono text-[11px] text-base-content/50">#{strategy?.id}</span>
                {strategy?.exchange ? (
                  <span className="text-[11px] text-base-content/55">{strategy.exchange}</span>
                ) : null}
                {strategy?.source ? (
                  <span className="text-[11px] text-base-content/55">{strategy.source}</span>
                ) : null}
                {!!strategy?.underlying_names?.length && (
                  <span className="text-[11px] text-base-content/55">
                    {strategy.underlying_names.join(", ")}
                  </span>
                )}
                <span className="text-[11px] text-base-content/45">
                  {strategy?.created_at ? formatDateTimeMinutes(strategy.created_at) : "—"}
                </span>
              </div>
              {strategy?.description ? (
                <p className="mt-0.5 truncate text-xs text-base-content/55">
                  {strategy.description}
                </p>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-1 shrink-0 lg:justify-end">
              <button
                type="button"
                onClick={() => void refreshStrategyMetrics()}
                disabled={strategyRefreshing}
                className={`btn btn-ghost btn-xs btn-square ${strategyRefreshing ? "animate-spin" : ""}`}
                title="Refresh PnL, WPNL, spread, and margin for this strategy"
              >
                <RotateCw className="size-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setShowOptionChainModal(true)}
                disabled={!strategy?.underlying_names?.length}
                title={
                  strategy?.underlying_names?.length
                    ? "Live option chain and Greeks"
                    : "No underlyings on this strategy"
                }
                className="btn btn-outline btn-xs gap-1 border-base-content/20"
              >
                <Table2 className="size-3.5" />
                Option chains
              </button>
              <button
                type="button"
                onClick={() => setShowSpreadCharts(true)}
                disabled={!strategy?.builder_id}
                title={
                  strategy?.builder_id
                    ? "Spread charts from builder metric snapshots"
                    : "No linked builder"
                }
                className="btn btn-outline btn-xs gap-1 border-base-content/20"
              >
                <LineChart className="size-3.5" />
                Spreads
              </button>
              <button
                type="button"
                onClick={() => setShowMetricSnapshotsModal(true)}
                title="5-minute builder metric snapshots (ACTIVE, Precheck, or Checking)"
                className="btn btn-outline btn-xs gap-1 border-base-content/20"
              >
                <Activity className="size-3.5" />
                Metrics
              </button>
              {strategy?.completed ? (
                <button
                  type="button"
                  onClick={uncompleteStrategy}
                  disabled={uncompletingStrategy}
                  className="btn btn-outline btn-xs gap-1"
                  title="Clear completed flag; reopens cycles closed in that completion window"
                >
                  {uncompletingStrategy ? (
                    <span className="loading loading-spinner size-3.5" />
                  ) : (
                    <RotateCcw className="size-3.5" />
                  )}
                  Undo complete
                </button>
              ) : (
                <button
                  onClick={completeStrategy}
                  disabled={completingStrategy}
                  className="btn btn-primary btn-xs gap-1"
                  title="Mark strategy as completed and close all trade cycles"
                >
                  {completingStrategy ? (
                    <span className="loading loading-spinner size-3.5" />
                  ) : (
                    <CheckCircle className="size-3.5" />
                  )}
                  Mark complete
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-base-300/60 px-3 py-1.5">
            <Metric
              label="PnL"
              value={
                toNum(strategy?.pnl_total) != null
                  ? formatMoneyIN(toNum(strategy!.pnl_total)!)
                  : "—"
              }
              title={formatSnapshotAt(strategy?.pnl_updated_at ?? null) ?? "Not updated"}
              valueClassName={pnlColor(toNum(strategy?.pnl_total)) || "text-base-content"}
            />
            <Metric
              label="WPNL"
              value={
                toNum(strategy?.wpnl_total) != null
                  ? formatMoneyIN(toNum(strategy!.wpnl_total)!)
                  : "—"
              }
              title={formatSnapshotAt(strategy?.wpnl_updated_at ?? null) ?? "Not updated"}
              valueClassName={pnlColor(toNum(strategy?.wpnl_total)) || "text-base-content"}
            />
            <Metric
              label="Mid"
              value={
                toNum(strategy?.mid_wpnl_total) != null
                  ? formatMoneyIN(toNum(strategy!.mid_wpnl_total)!)
                  : "—"
              }
              title={formatSnapshotAt(strategy?.wpnl_updated_at ?? null) ?? "Not updated"}
              valueClassName={pnlColor(toNum(strategy?.mid_wpnl_total)) || "text-base-content"}
            />
            <span
              className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-0.5"
              title={formatSnapshotAt(strategy?.spread_updated_at ?? null) ?? "Not updated"}
            >
              {(
                [
                  ["Builder", strategy?.atm_spread],
                  ["ATM", strategy?.atm_strike_spread],
                  ["Famous", strategy?.famous_strike_spread],
                  ["Straddle", strategy?.straddle_level],
                ] as const
              ).map(([rowLabel, value]) => (
                <span key={rowLabel} className="inline-flex items-baseline gap-1 whitespace-nowrap">
                  <span className="text-[10px] font-medium uppercase tracking-wide text-base-content/45">
                    {rowLabel}
                  </span>
                  <span className="text-sm font-semibold tabular-nums text-base-content">
                    {toNum(value) != null ? `${toNum(value)!.toFixed(2)}%` : "—"}
                  </span>
                </span>
              ))}
            </span>
            {(Object.keys(liveSpots).length > 0
              ? Object.entries(liveSpots)
                  .filter(([sym]) => sym)
                  .sort(([a], [b]) => a.localeCompare(b))
                  .map(([underlying, price]) => ({
                    underlying,
                    price: toNum(price),
                    pct: dayChangePct[underlying],
                    title: "Live underlying spot and day change vs previous close",
                  }))
              : (strategy?.latest_spot_snapshots ?? []).map((s) => ({
                  underlying: s.underlying,
                  price: toNum(s.spot_price),
                  pct: undefined as number | undefined,
                  title: [
                    formatDateTimeMinutes(s.captured_at),
                    toNum(s.quoted_spot) != null
                      ? `Quoted cash ${toNum(s.quoted_spot)!.toFixed(2)}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · "),
                }))
            ).map((s) => {
              const pctLabel = formatDayChangePct(s.pct);
              const pctNum = Number(s.pct);
              return (
                <span
                  key={s.underlying}
                  className="inline-flex items-baseline gap-1.5 whitespace-nowrap text-xs"
                  title={s.title}
                >
                  <span className="font-semibold text-base-content/80">{s.underlying}</span>
                  <span className="tabular-nums font-medium">
                    {s.price != null ? s.price.toFixed(2) : "—"}
                  </span>
                  {pctLabel ? (
                    <span
                      className={`tabular-nums font-medium ${
                        pctNum > 0
                          ? "text-success"
                          : pctNum < 0
                            ? "text-error"
                            : "text-base-content/55"
                      }`}
                    >
                      {pctLabel}
                    </span>
                  ) : null}
                </span>
              );
            })}
          </div>
        </header>

        <div
          role="tablist"
          aria-label="Strategy sections"
          className="mb-3 flex gap-0 overflow-x-auto border-b border-base-300 bg-base-100"
        >
          {STRATEGY_TABS.map(({ id, label, icon: Icon }) => {
            const selected = activeTab === id;
            const count = tabCount(id);
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={selected}
                className={`relative shrink-0 cursor-pointer px-3 py-2 text-base font-medium outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                  selected ? "text-base-content" : "text-base-content/50 hover:text-base-content/85"
                }`}
                onClick={() => setActiveTab(id)}
              >
                <span className="flex items-center gap-2">
                  <Icon className={`size-[18px] ${selected ? "text-primary" : ""}`} />
                  {label}
                  {count != null ? (
                    <span
                      className={`rounded-md px-1.5 py-0.5 text-xs font-semibold tabular-nums ${
                        selected ? "bg-primary/12 text-primary" : "bg-base-200 text-base-content/55"
                      }`}
                    >
                      {count}
                    </span>
                  ) : null}
                </span>
                <span
                  className={`absolute inset-x-3 bottom-0 h-0.5 rounded-full ${
                    selected ? "bg-primary" : "bg-transparent"
                  }`}
                />
              </button>
            );
          })}
        </div>

        {tradeCyclesLoading && cycleSection ? (
          <div className="mb-6">
            <TradeCycleDetailsModalSkeleton
              showTabs={false}
              showPnl={activeTab === "stored"}
            />
          </div>
        ) : masterCycle ? (
          <div
            className={
              cycleSection
                ? "mb-3 rounded-xl border border-base-300/70 bg-base-100/70 p-3"
                : "hidden"
            }
            aria-hidden={!cycleSection}
          >
            <TradeCycleDetailsModal
              tradeCycleId={masterCycle.id}
              tradeCycle={{
                id: masterCycle.id,
                profile_id: masterCycle.profile?.id,
              }}
              onClose={() => {}}
              embedded={true}
              section={cycleSection ?? "positions"}
              onLiveCounts={setBookCounts}
            />
          </div>
        ) : cycleSection ? (
          <div className="mb-6 rounded-xl border border-dashed border-base-300/70 p-8 text-center text-sm text-base-content/60">
            No master trade cycle is assigned to this strategy yet. Set a master in the Trade cycles tab to view live positions, orders, and all positions.
          </div>
        ) : null}

        {activeTab === "adjustments" ? (
        <div className="mb-6">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3 mb-2">
            <h2 className="text-lg font-semibold min-w-0 shrink sm:pr-2">
              Strategy adjustments ({strategy?.adjustment_count ?? 0})
            </h2>
            <div className="flex flex-wrap items-center gap-1 shrink-0">
              {!strategy?.completed && (
                <AdjustmentTriggerMenu
                  strategyId={strategyId}
                  onManual={(expiry) =>
                    setManualAdjustmentInitial(expiry ? { expiry } : {})
                  }
                  onProposed={(values) => setManualAdjustmentInitial(values)}
                />
              )}
              <button
                type="button"
                onClick={() => refreshStrategyAndAdjustments({ silent: true })}
                disabled={strategyRefreshing}
                className={`btn btn-ghost btn-sm ${strategyRefreshing ? "animate-spin" : ""}`}
                title="Refresh strategy & adjustments"
              >
                <RotateCw size={18} />
              </button>

            </div>
          </div>
          <Adjustments
            strategyId={strategyId}
            refreshVersion={adjustmentsRefreshVersion}
            onRefresh={() => fetchStrategyData({ silent: true })}
            canDuplicate={!strategy?.completed}
            onDuplicate={(adj) => setManualAdjustmentInitial(mapAdjustmentToInitial(adj))}
          />
        </div>
        ) : null}

        {activeTab === "snapshots" ? (
          strategy?.recent_spot_snapshots?.length ? (
            <div className="rounded-lg border border-base-300/70 bg-base-100/70 overflow-x-auto">
              <table className="table table-sm">
                <thead>
                  <tr>
                    <th>Captured At</th>
                    <th>Underlying</th>
                    <th className="text-right">Spot Price</th>
                    <th className="text-right" title="Raw cash/index LTP from the broker">
                      Quoted Spot
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {strategy.recent_spot_snapshots.map((row, idx) => (
                    <tr key={`${row.underlying}-${row.captured_at}-${idx}`}>
                      <td className="text-xs text-base-content/70">
                        {formatDateTimeMinutes(row.captured_at)}
                      </td>
                      <td className="font-medium">{row.underlying}</td>
                      <td className="text-right tabular-nums">
                        {toNum(row.spot_price) != null
                          ? toNum(row.spot_price)!.toFixed(2)
                          : "—"}
                      </td>
                      <td className="text-right tabular-nums">
                        {toNum(row.quoted_spot) != null
                          ? toNum(row.quoted_spot)!.toFixed(2)
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-base-300/70 p-8 text-center text-sm text-base-content/60">
              No spot snapshots recorded for this strategy yet.
            </div>
          )
        ) : null}

        {activeTab === "cycles" ? (
        <div>
          {tradeCyclesLoading ? (
            <StrategyTradeCyclesSkeleton />
          ) : (
            <TradeCycles
              id={strategyId}
              trade_cycles={trade_cycles}
              fetchTradeCycles={fetchTradeCycles}
              multiplierAllowed={strategy?.multiplier_allowed}
              strategyCompleted={strategy?.completed}
            />
          )}
        </div>
        ) : null}

        {manualAdjustmentInitial !== null && (
          <ManualAdjustmentModal
            strategyId={strategyId}
            underlyings={strategy?.underlying_names ?? []}
            underlyingTokens={strategy?.underlying_instrument_tokens ?? {}}
            initialValues={manualAdjustmentInitial}
            onClose={() => setManualAdjustmentInitial(null)}
            onSuccess={() => refreshStrategyAndAdjustments({ silent: true })}
          />
        )}

        {showOptionChainModal && strategy && (
          <StrategyOptionChainModal
            strategyId={strategyId}
            strategyName={strategy.name}
            exchange={strategy.exchange ?? "NFO"}
            underlyingNames={strategy.underlying_names ?? []}
            underlyingInstrumentTokens={strategy.underlying_instrument_tokens ?? {}}
            onClose={() => setShowOptionChainModal(false)}
          />
        )}

        {showMetricSnapshotsModal && strategy && (
          <StrategyMetricSnapshotsModal
            strategyId={strategyId}
            strategyName={strategy.name}
            onClose={() => setShowMetricSnapshotsModal(false)}
          />
        )}

        {showSpreadCharts && strategy?.builder_id != null && (
          <BuilderSpreadChartsModal
            builderId={strategy.builder_id}
            builderName={strategy.name}
            onClose={() => setShowSpreadCharts(false)}
          />
        )}
      </div>
    </div>
  );
}
