"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  Activity,
  CheckCircle,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Crosshair,
  Database,
  Layers,
  RotateCw,
  SlidersHorizontal,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import { formatDateTimeMinutes } from "@/utils/formatDate";
import {
  completeTraderStrategy,
  getTraderStrategy,
  getTraderStrategySpotSnapshots,
  getTraderStrategyTradeCycles,
} from "@/services/trader";
import useAlert from "@/hooks/useAlert";
import type { TraderSpotSnapshot, TraderStrategyDetail } from "@/types/trader";
import Adjustments, { type AdjustmentData } from "@/components/trader/adjustments/Adjustments";
import TradeCycles, { type TradeCycle } from "@/components/trader/cycles/TradeCycles";
import AdjustmentTriggerMenu from "@/components/trader/adjustments/AdjustmentTriggerMenu";
import ManualAdjustmentModal, {
  type ManualAdjustmentInitialValues,
} from "@/components/trader/adjustments/ManualAdjustmentModal";
import TradeCycleDetailsModal from "@/components/trader/cycles/TradeCycleDetailsModal";
import { toNum } from "./strategyDisplay";
import TradeCycleDetailsModalSkeleton from "@/components/skeletons/TradeCycleDetailsModalSkeleton";

const StrategyMetricSnapshotsModal = dynamic(
  () => import("@/components/trader/strategy/StrategyMetricSnapshots"),
  { ssr: false }
);

type ModalTab = "positions" | "orders" | "stored" | "cycles" | "adjustments";

const STRATEGY_TABS: {
  id: ModalTab;
  label: string;
  icon: LucideIcon;
}[] = [
  { id: "positions", label: "Live positions", icon: Wallet },
  { id: "orders", label: "Live orders", icon: ClipboardList },
  { id: "stored", label: "All positions", icon: Database },
  { id: "cycles", label: "Trade cycles", icon: Layers },
  { id: "adjustments", label: "Adjustments", icon: SlidersHorizontal },
];

const SPOT_PAGE_SIZE = 25;

function mapAdjustmentToInitial(adj: AdjustmentData): ManualAdjustmentInitialValues {
  return {
    title: adj.title ?? "",
    notes: adj.notes ?? "",
    autoTrade: adj.auto_trade ?? false,
    exchange: adj.legs?.[0]?.exchange ?? "NFO",
    legs: (adj.legs ?? []).map((leg, i) => ({
      leg_index: leg.leg_index || i + 1,
      action: leg.action,
      instrument: leg.instrument,
      quantity: leg.quantity,
      price: leg.price ?? null,
      order_type: leg.order_type || "LIMIT",
      exchange: leg.exchange || "NFO",
      lot_size: leg.lot_size || 75,
      token: leg.token != null ? String(leg.token) : "",
    })),
  };
}

function SpotSnapshotsModal({
  strategyId,
  strategyName,
  onClose,
}: {
  strategyId: number;
  strategyName: string;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<TraderSpotSnapshot[]>([]);
  const [count, setCount] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadPage = useCallback(
    async (pageNum: number) => {
      setLoading(true);
      setError(null);
      try {
        const data = await getTraderStrategySpotSnapshots(strategyId, pageNum, SPOT_PAGE_SIZE);
        setRows(data.results ?? []);
        setCount(data.count ?? 0);
        setPage(pageNum);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load spot snapshots");
        setRows([]);
      } finally {
        setLoading(false);
      }
    },
    [strategyId]
  );

  useEffect(() => {
    void loadPage(1);
  }, [loadPage]);

  const totalPages = Math.max(1, Math.ceil(count / SPOT_PAGE_SIZE));

  return (
    <dialog className="modal modal-open z-[1100]">
      <div className="modal-box flex max-h-[88vh] w-11/12 max-w-4xl flex-col p-0">
        <div className="flex items-center justify-between border-b border-base-300 px-5 py-3.5">
          <div className="min-w-0">
            <h3 className="truncate text-base font-semibold">Spot snapshots</h3>
            <p className="truncate text-xs text-base-content/60">
              {strategyName} · {count} total
            </p>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              className="btn btn-ghost btn-sm btn-square"
              onClick={() => void loadPage(page)}
              disabled={loading}
              title="Refresh"
            >
              <RotateCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm btn-square"
              onClick={onClose}
              aria-label="Close"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {error ? (
            <div className="alert alert-error text-sm">{error}</div>
          ) : loading && rows.length === 0 ? (
            <div className="flex justify-center py-12">
              <span className="loading loading-spinner loading-md" />
            </div>
          ) : rows.length === 0 ? (
            <p className="py-10 text-center text-sm text-base-content/50">No spot snapshots yet.</p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-base-300/70">
              <table className="table table-sm">
                <thead>
                  <tr>
                    <th>Captured At</th>
                    <th>Underlying</th>
                    <th className="text-right">Spot Price</th>
                    <th className="text-right">Quoted Spot</th>
                    <th className="text-right">Future Price</th>
                    <th>Future Expiry</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, idx) => (
                    <tr key={`${row.underlying}-${row.captured_at}-${idx}`}>
                      <td className="text-xs text-base-content/70">
                        {formatDateTimeMinutes(row.captured_at)}
                      </td>
                      <td className="font-medium">{row.underlying}</td>
                      <td className="text-right tabular-nums">
                        {toNum(row.spot_price) != null ? toNum(row.spot_price)!.toFixed(2) : "—"}
                      </td>
                      <td className="text-right tabular-nums">
                        {toNum(row.quoted_spot) != null ? toNum(row.quoted_spot)!.toFixed(2) : "—"}
                      </td>
                      <td className="text-right tabular-nums">
                        {toNum(row.future_price) != null ? toNum(row.future_price)!.toFixed(2) : "—"}
                      </td>
                      <td className="text-xs tabular-nums text-base-content/70">
                        {row.future_expiry || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-base-300 px-5 py-3 text-xs">
          <span className="text-base-content/60 tabular-nums">
            Page {page} of {totalPages}
          </span>
          <div className="join">
            <button
              type="button"
              className="btn btn-sm join-item"
              disabled={page <= 1 || loading}
              onClick={() => void loadPage(page - 1)}
            >
              <ChevronLeft className="size-4" />
            </button>
            <button
              type="button"
              className="btn btn-sm join-item"
              disabled={page >= totalPages || loading}
              onClick={() => void loadPage(page + 1)}
            >
              <ChevronRight className="size-4" />
            </button>
          </div>
        </div>
      </div>
      <form method="dialog" className="modal-backdrop">
        <button type="button" onClick={onClose}>
          close
        </button>
      </form>
    </dialog>
  );
}

export default function TraderStrategyDetailModal({
  strategyId,
  onClose,
  onRefresh,
}: {
  strategyId: number;
  onClose: () => void;
  onRefresh?: () => void;
}) {
  const [strategy, setStrategy] = useState<TraderStrategyDetail | null>(null);
  const [cycles, setCycles] = useState<TradeCycle[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [completing, setCompleting] = useState(false);
  const alert = useAlert();
  const [activeTab, setActiveTab] = useState<ModalTab>("positions");
  const [adjustmentsRefreshVersion, setAdjustmentsRefreshVersion] = useState(0);
  const [manualAdjustmentInitial, setManualAdjustmentInitial] =
    useState<ManualAdjustmentInitialValues | null>(null);
  const [showMetricSnapshots, setShowMetricSnapshots] = useState(false);
  const [showSpotSnapshots, setShowSpotSnapshots] = useState(false);
  const [bookCounts, setBookCounts] = useState<{
    positions: number | null;
    orders: number | null;
  }>({ positions: null, orders: null });

  const onRefreshRef = useRef(onRefresh);
  useEffect(() => {
    onRefreshRef.current = onRefresh;
  }, [onRefresh]);

  const fetchStrategy = useCallback(async () => {
    const meta = await getTraderStrategy(strategyId);
    setStrategy(meta);
    return meta;
  }, [strategyId]);

  const fetchCycles = useCallback(async () => {
    const page = await getTraderStrategyTradeCycles(strategyId, 1, 100);
    const list = (page.results ?? []) as unknown as TradeCycle[];
    setCycles(list);
    return list;
  }, [strategyId]);

  const refreshAll = useCallback(
    async (silent = false, notifyParent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        await Promise.all([fetchStrategy(), fetchCycles()]);
        if (silent) {
          setAdjustmentsRefreshVersion((v) => v + 1);
        }
        if (notifyParent) {
          onRefreshRef.current?.();
        }
      } finally {
        if (silent) setRefreshing(false);
        else setLoading(false);
      }
    },
    [fetchStrategy, fetchCycles]
  );

  useEffect(() => {
    setBookCounts({ positions: null, orders: null });
    void refreshAll(false, false);
  }, [refreshAll]);

  async function markComplete() {
    if (
      !window.confirm(
        "Mark this strategy as completed? This closes every open trade cycle on it."
      )
    ) {
      return;
    }
    setCompleting(true);
    try {
      const data = await completeTraderStrategy(strategyId);
      alert.success(data.message || "Strategy marked as completed");
      await refreshAll(true, true);
    } catch (err) {
      alert.error(err instanceof Error ? err.message : "Failed to complete strategy");
    } finally {
      setCompleting(false);
    }
  }

  const handleLiveCounts = useCallback(
    (counts: { positions: number | null; orders: number | null }) => {
      setBookCounts((prev) =>
        prev.positions === counts.positions && prev.orders === counts.orders ? prev : counts
      );
    },
    []
  );

  const masterCycle = useMemo(
    () => cycles.find((c) => c.is_master) ?? null,
    [cycles]
  );

  const masterPositionCount = masterCycle?.no_of_positions ?? 0;
  const cycleCount = strategy?.trade_cycle_count ?? cycles.length;
  const adjustmentCount = strategy?.adjustment_count ?? 0;

  const latestSpotSummary = useMemo(() => {
    const latest = strategy?.latest_spot_snapshots ?? [];
    if (!latest.length) return null;
    return latest
      .map((s) => {
        const spot = toNum(s.spot_price);
        const fut = toNum(s.future_price);
        const parts = [s.underlying, spot != null ? spot.toFixed(2) : "—"];
        if (fut != null) parts.push(`F ${fut.toFixed(2)}`);
        return parts.join(" ");
      })
      .join(" · ");
  }, [strategy?.latest_spot_snapshots]);

  const cycleSection =
    activeTab === "positions" || activeTab === "orders" || activeTab === "stored"
      ? activeTab
      : null;

  const tabCount = (id: ModalTab): number | null => {
    if (id === "positions") return bookCounts.positions;
    if (id === "orders") return bookCounts.orders;
    if (id === "stored") return masterPositionCount;
    if (id === "cycles") return cycleCount;
    if (id === "adjustments") return adjustmentCount;
    return null;
  };

  return (
    <dialog
      className="modal modal-open"
      aria-labelledby="trader-strategy-title"
    >
      <div className="modal-box flex h-[94vh] w-[calc(100vw-1rem)] max-w-none flex-col overflow-hidden p-0 sm:w-[calc(100vw-2rem)]">
        <header className="flex shrink-0 items-center gap-3 border-b border-base-300 bg-base-100 px-4 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h2 id="trader-strategy-title" className="truncate text-base font-semibold tracking-tight">
                {strategy?.name || `Strategy #${strategyId}`}
              </h2>
              {strategy?.completed ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-success/30 bg-success/10 px-1.5 py-0.5 text-[11px] font-medium text-success">
                  <CheckCircle className="size-3" />
                  Completed
                </span>
              ) : (
                <span className="inline-flex rounded-md border border-base-300 bg-base-200/80 px-1.5 py-0.5 text-[11px] font-medium text-base-content/70">
                  Active
                </span>
              )}
              <span className="font-mono text-[11px] text-base-content/45">#{strategyId}</span>
              {strategy?.exchange ? (
                <span className="text-[11px] text-base-content/55">{strategy.exchange}</span>
              ) : null}
              {!!strategy?.underlying_names?.length && (
                <span className="truncate text-[11px] text-base-content/55">
                  {strategy.underlying_names.join(", ")}
                </span>
              )}
              <span className="text-[11px] text-base-content/40">
                {strategy?.created_at ? formatDateTimeMinutes(strategy.created_at) : ""}
              </span>
            </div>
            {strategy?.description ? (
              <p className="mt-0.5 truncate text-xs text-base-content/55">{strategy.description}</p>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setShowMetricSnapshots(true)}
              className="btn btn-ghost btn-sm gap-1.5 border border-base-300/70"
              title="Metric snapshots history"
            >
              <Activity className="size-3.5" />
              <span className="hidden sm:inline">Metrics</span>
            </button>
            <button
              type="button"
              onClick={() => setShowSpotSnapshots(true)}
              className="btn btn-ghost btn-sm gap-1.5 border border-base-300/70"
              title={latestSpotSummary ? `Spot snapshots · ${latestSpotSummary}` : "Spot snapshot history"}
            >
              <Crosshair className="size-3.5" />
              <span className="hidden sm:inline">Spot</span>
              {latestSpotSummary ? (
                <span className="hidden max-w-56 truncate text-xs font-normal tabular-nums text-base-content/60 lg:inline">
                  {latestSpotSummary}
                </span>
              ) : null}
            </button>
            {strategy && !strategy.completed ? (
              <button
                type="button"
                onClick={() => void markComplete()}
                disabled={completing}
                className="btn btn-ghost btn-sm gap-1.5 border border-base-300/70"
                title="Mark strategy as completed and close all trade cycles"
              >
                {completing ? (
                  <span className="loading loading-spinner size-3.5" />
                ) : (
                  <CheckCircle className="size-3.5" />
                )}
                <span className="hidden sm:inline">Mark complete</span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => void refreshAll(true, true)}
              disabled={refreshing}
              className="btn btn-ghost btn-sm btn-square border border-base-300/70"
              title="Refresh strategy"
            >
              <RotateCw className={`size-4 ${refreshing ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm btn-square border border-base-300/70"
              onClick={onClose}
              aria-label="Close strategy"
            >
              <X className="size-4" />
            </button>
          </div>
        </header>

        <div
          role="tablist"
          aria-label="Strategy sections"
          className="flex shrink-0 gap-0 overflow-x-auto border-b border-base-300 bg-base-100 px-2"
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
                className={`relative shrink-0 cursor-pointer px-3 py-2.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                  selected ? "text-base-content" : "text-base-content/50 hover:text-base-content/85"
                }`}
                onClick={() => setActiveTab(id)}
              >
                <span className="flex items-center gap-1.5">
                  <Icon className={`size-4 ${selected ? "text-primary" : ""}`} />
                  {label}
                  {count != null ? (
                    <span
                      className={`rounded-md px-1.5 py-px text-[11px] font-semibold tabular-nums ${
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

        <div className="min-h-0 flex-1 overflow-y-auto bg-base-100">
          {loading ? (
            <div className="p-4" aria-busy="true" aria-label="Loading strategy">
              {activeTab === "positions" || activeTab === "stored" ? (
                <TradeCycleDetailsModalSkeleton showTabs={false} showPnl={activeTab === "stored"} />
              ) : (
                <div className="space-y-3">
                  <div className="h-8 w-48 animate-pulse rounded-md bg-base-300/70" />
                  <div className="h-40 animate-pulse rounded-xl border border-base-300/50 bg-base-200/60" />
                </div>
              )}
            </div>
          ) : (
            <>
              {masterCycle ? (
                <div className={cycleSection ? "p-4" : "hidden"} aria-hidden={!cycleSection}>
                  <TradeCycleDetailsModal
                    tradeCycleId={masterCycle.id}
                    tradeCycle={{
                      id: masterCycle.id,
                      profile_id: masterCycle.profile?.id,
                    }}
                    onClose={() => {}}
                    embedded={true}
                    section={cycleSection ?? "positions"}
                    apiScope="trader"
                    strategyId={strategyId}
                    onLiveCounts={handleLiveCounts}
                  />
                </div>
              ) : cycleSection ? (
                <div className="m-4 rounded-xl border border-dashed border-base-300/70 p-8 text-center text-sm text-base-content/60">
                  No master trade cycle is assigned to this strategy yet. Set a master in the Trade cycles tab to view live positions, orders, and all positions.
                </div>
              ) : null}

              {activeTab === "cycles" && (
                <div className="p-4">
                  <TradeCycles
                    id={strategyId}
                    trade_cycles={cycles}
                    fetchTradeCycles={async () => {
                      const list = await fetchCycles();
                      await fetchStrategy();
                      onRefresh?.();
                      return list;
                    }}
                    multiplierAllowed={strategy?.multiplier_allowed}
                    apiScope="trader"
                  />
                </div>
              )}

              {activeTab === "adjustments" && (
                <div className="p-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold">
                      Strategy adjustments
                      <span className="ml-2 tabular-nums text-base-content/50">{adjustmentCount}</span>
                    </h3>
                    <div className="flex items-center gap-1">
                      {!strategy?.completed && (
                        <AdjustmentTriggerMenu
                          strategyId={strategyId}
                          apiScope="trader"
                          onManual={(expiry) =>
                            setManualAdjustmentInitial(expiry ? { expiry } : {})
                          }
                          onProposed={(values) => setManualAdjustmentInitial(values)}
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => void refreshAll(true, true)}
                        disabled={refreshing}
                        className="btn btn-ghost btn-sm btn-square border border-base-300/70"
                        title="Refresh adjustments"
                      >
                        <RotateCw className={`size-4 ${refreshing ? "animate-spin" : ""}`} />
                      </button>
                    </div>
                  </div>
                  <Adjustments
                    strategyId={strategyId}
                    apiScope="trader"
                    refreshVersion={adjustmentsRefreshVersion}
                    onRefresh={() => {
                      void fetchStrategy();
                      onRefresh?.();
                    }}
                    canDuplicate={!strategy?.completed}
                    onDuplicate={(adj) =>
                      setManualAdjustmentInitial(mapAdjustmentToInitial(adj))
                    }
                  />
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <form method="dialog" className="modal-backdrop">
        <button type="button" onClick={onClose}>
          close
        </button>
      </form>

      {manualAdjustmentInitial !== null && (
        <ManualAdjustmentModal
          strategyId={strategyId}
          apiScope="trader"
          underlyings={strategy?.underlying_names ?? []}
          underlyingTokens={strategy?.underlying_instrument_tokens ?? {}}
          initialValues={manualAdjustmentInitial}
          onClose={() => setManualAdjustmentInitial(null)}
          onSuccess={() => void refreshAll(true, true)}
        />
      )}

      {showMetricSnapshots && (
        <StrategyMetricSnapshotsModal
          strategyId={strategyId}
          strategyName={strategy?.name || `Strategy #${strategyId}`}
          endpointBase={`trader/strategies/${strategyId}/metric-snapshots/`}
          onClose={() => setShowMetricSnapshots(false)}
        />
      )}

      {showSpotSnapshots && (
        <SpotSnapshotsModal
          strategyId={strategyId}
          strategyName={strategy?.name || `Strategy #${strategyId}`}
          onClose={() => setShowSpotSnapshots(false)}
        />
      )}
    </dialog>
  );
}
