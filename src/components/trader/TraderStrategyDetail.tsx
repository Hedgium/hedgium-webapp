"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  Activity,
  CheckCircle,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Layers,
  RotateCw,
  X,
} from "lucide-react";
import { formatDateTimeMinutes } from "@/utils/formatDate";
import {
  getTraderStrategy,
  getTraderStrategySpotSnapshots,
  getTraderStrategyTradeCycles,
} from "@/services/trader";
import type { TraderSpotSnapshot, TraderStrategyDetail } from "@/types/trader";
import Adjustments, { type AdjustmentData } from "@/components/admin/Adjustments";
import TradeCycles, { type TradeCycle } from "@/components/admin/TradeCycles";
import AdjustmentTriggerMenu from "@/components/admin/strategy/AdjustmentTriggerMenu";
import ManualAdjustmentModal, {
  type ManualAdjustmentInitialValues,
} from "@/components/admin/strategy/ManualAdjustmentModal";
import TradeCycleDetailsModal from "@/components/admin/TradeCycleDetailsModal";
import { toNum } from "./strategyDisplay";

const StrategyMetricSnapshotsModal = dynamic(
  () => import("@/components/admin/strategy/StrategyMetricSnapshots"),
  { ssr: false }
);

type ModalTab = "positions" | "cycles" | "adjustments";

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
  const [activeTab, setActiveTab] = useState<ModalTab>("positions");
  const [adjustmentsRefreshVersion, setAdjustmentsRefreshVersion] = useState(0);
  const [manualAdjustmentInitial, setManualAdjustmentInitial] =
    useState<ManualAdjustmentInitialValues | null>(null);
  const [showMetricSnapshots, setShowMetricSnapshots] = useState(false);
  const [showSpotSnapshots, setShowSpotSnapshots] = useState(false);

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
    void refreshAll(false, false);
  }, [refreshAll]);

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

  return (
    <dialog className="modal modal-open">
      <div className="modal-box flex h-[94vh] w-[calc(100vw-1rem)] max-w-none flex-col p-0 sm:w-[calc(100vw-2rem)]">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-base-300 px-5 py-4">
          <div className="flex min-w-0 items-start gap-3">
            <div className="shrink-0 rounded-xl bg-primary/10 p-2.5">
              <Layers className="size-5 text-primary" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="truncate text-lg font-semibold">
                  {strategy?.name || `Strategy #${strategyId}`}
                </h3>
                {strategy?.completed ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                    <CheckCircle className="size-3.5" />
                    Completed
                  </span>
                ) : (
                  <span className="inline-flex rounded-md bg-base-300/50 px-2 py-0.5 text-xs font-medium">
                    Active
                  </span>
                )}
              </div>
              {strategy?.description ? (
                <p className="mt-1 text-sm text-base-content/70">{strategy.description}</p>
              ) : null}
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-base-content/70">
                <span className="rounded-md bg-base-200 px-2 py-0.5 font-mono">
                  #{strategyId}
                </span>
                {strategy?.exchange ? (
                  <span className="rounded-md bg-base-200 px-2 py-0.5">{strategy.exchange}</span>
                ) : null}
                {!!strategy?.underlying_names?.length && (
                  <span className="rounded-md bg-base-200 px-2 py-0.5">
                    {strategy.underlying_names.join(", ")}
                  </span>
                )}
                <span className="text-base-content/50">
                  Created{" "}
                  {strategy?.created_at ? formatDateTimeMinutes(strategy.created_at) : "—"}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowMetricSnapshots(true)}
              className="btn btn-outline btn-sm gap-1.5 border-base-content/20"
              title="Metric snapshots history"
            >
              <Activity className="size-4" />
              Metric snapshots
            </button>
            <button
              type="button"
              onClick={() => setShowSpotSnapshots(true)}
              className="btn btn-outline btn-sm gap-1.5 border-base-content/20"
              title="Spot snapshot history"
            >
              <Crosshair className="size-4" />
              <span>Spot snapshots</span>
              {latestSpotSummary ? (
                <span className="hidden text-xs font-normal tabular-nums text-base-content/70 md:inline">
                  · {latestSpotSummary}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              onClick={() => void refreshAll(true, true)}
              disabled={refreshing}
              className="btn btn-ghost btn-sm btn-square"
              title="Refresh strategy"
            >
              <RotateCw className={`size-4 ${refreshing ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              className="btn btn-sm btn-circle btn-ghost"
              onClick={onClose}
              aria-label="Close"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        <div className="border-b border-base-300 bg-base-200/30 px-5 pt-2">
          <div role="tablist" className="tabs tabs-bordered">
            <button
              type="button"
              role="tab"
              className={`tab font-medium ${activeTab === "positions" ? "tab-active" : ""}`}
              onClick={() => setActiveTab("positions")}
            >
              Positions ({masterPositionCount})
            </button>
            <button
              type="button"
              role="tab"
              className={`tab font-medium ${activeTab === "cycles" ? "tab-active" : ""}`}
              onClick={() => setActiveTab("cycles")}
            >
              Trade cycles ({cycleCount})
            </button>
            <button
              type="button"
              role="tab"
              className={`tab font-medium ${activeTab === "adjustments" ? "tab-active" : ""}`}
              onClick={() => setActiveTab("adjustments")}
            >
              Adjustments ({adjustmentCount})
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {loading ? (
            <div className="flex justify-center py-16">
              <span className="loading loading-spinner loading-md" />
            </div>
          ) : (
            <>
              {activeTab === "positions" && (
                <div>
                  {masterCycle ? (
                    <TradeCycleDetailsModal
                      tradeCycleId={masterCycle.id}
                      tradeCycle={{
                        id: masterCycle.id,
                        profile_id: masterCycle.profile?.id,
                      }}
                      onClose={() => {}}
                      embedded={true}
                      apiScope="trader"
                      strategyId={strategyId}
                    />
                  ) : (
                    <div className="rounded-xl border border-base-300/70 bg-base-100 p-8 text-center text-sm text-base-content/60">
                      No master trade cycle is assigned to this strategy yet. Set a master in the Trade cycles tab to view live positions, orders, and all positions.
                    </div>
                  )}
                </div>
              )}

              {activeTab === "cycles" && (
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
              )}

              {activeTab === "adjustments" && (
                <div>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-base font-semibold">
                      Strategy adjustments ({adjustmentCount})
                    </h4>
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
                        className="btn btn-ghost btn-sm btn-square"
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
