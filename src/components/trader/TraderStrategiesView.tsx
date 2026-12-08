"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import { CandlestickChart, Check, Edit2, Info, LineChart, Radio, RefreshCw, X } from "lucide-react";
import useAlert from "@/hooks/useAlert";
import { useLiveStrategyPnl } from "@/hooks/useLiveStrategyPnl";
import { useVisibilityAwareInterval } from "@/hooks/useVisibilityAwareInterval";
import { authFetch } from "@/utils/api";
import { waitForCeleryTaskComplete } from "@/utils/celeryTask";
import { formatLakhsIN, formatMoneyIN } from "@/utils/formatNumber";
import {
  getTraderLiveMargin,
  getTraderPremiumNotional,
  getTraderStrategyCounts,
  getTraderStrategySpots,
  listTraderProfiles,
  listTraderStrategies,
  refreshTraderProfileMargin,
} from "@/services/trader";
import { useTraderStore } from "@/store/traderStore";
import type {
  TraderPremiumNotional,
  TraderProfile,
  TraderStrategyCounts,
  TraderStrategyRow,
} from "@/types/trader";
import TraderStrategyDetailModal from "./TraderStrategyDetail";
import {
  DEFAULT_ONE_DAY_VAR_PCT,
  combinedAbsDelta,
  formatDeltaBandLakhs,
  formatSnapshotAt,
  formatSpotByUnderlying,
  oneDayVarFromSpan,
  pnlColor,
  toNum,
} from "./strategyDisplay";
import {
  AbsoluteDeltaInfo,
  MarginUtilisedInfo,
  PremiumNotionalInfo,
} from "./strategy/StrategyMetricPopovers";
import OverallPnlSummary from "./strategy/OverallPnlSummary";

const ProfileLiveTradingPanel = dynamic(
  () => import("@/components/trader/profiles/ProfileLiveTradingPanel"),
  { ssr: false, loading: () => null }
);

const StrategyBuilderEditModal = dynamic(
  () => import("@/components/trader/strategy/StrategyBuilderEditModal"),
  { ssr: false }
);

const BuilderSpreadChartsModal = dynamic(
  () => import("@/components/trader/strategy/BuilderSpreadChartsModal"),
  { ssr: false, loading: () => null }
);

const StrategyUnderlyingPriceModal = dynamic(
  () => import("@/components/trader/strategy/StrategyUnderlyingPriceModal"),
  { ssr: false, loading: () => null }
);

function MismatchInfo({
  details,
  checkedAt,
  onOpenCycle,
}: {
  details: NonNullable<TraderStrategyRow["position_mismatch_details"]>;
  checkedAt?: string | null;
  onOpenCycle: (tradeCycleId: number) => void;
}) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  const toggle = (event: MouseEvent) => {
    event.stopPropagation();
    const el = btnRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const width = 320;
    const left = Math.min(Math.max(8, r.right - width), window.innerWidth - width - 8);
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
            <div className="fixed inset-0 z-[99]" onClick={() => setOpen(false)} />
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
                    <button
                      type="button"
                      className="block w-full rounded-md px-1 py-0.5 text-left text-[11px] leading-tight hover:bg-base-200"
                      onClick={(event) => {
                        event.stopPropagation();
                        setOpen(false);
                        onOpenCycle(row.trade_cycle_id);
                      }}
                    >
                      <span className="font-medium text-base-content/90">
                        {row.client_name || "Cycle"} #{row.trade_cycle_id}
                      </span>
                      <span className="mt-0.5 block tabular-nums text-base-content/60">
                        missing {row.missing ?? 0} · extra {row.extra ?? 0} · buy{" "}
                        {row.buy_mismatch ?? 0} · sell {row.sell_mismatch ?? 0}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </>,
          document.body
        )}
    </>
  );
}

const ORDER_OPTIONS = [
  { value: "-created_at", label: "Created (newest)" },
  { value: "created_at", label: "Created (oldest)" },
  { value: "-pnl_total", label: "Total PnL (best first)" },
  { value: "pnl_total", label: "Total PnL (worst first)" },
  { value: "name", label: "Name (A–Z)" },
  { value: "-name", label: "Name (Z–A)" },
] as const;

function builderStatusClass(status: string) {
  if (status === "ACTIVE") return "border-success/40 bg-success/10 text-success";
  if (status === "INACTIVE") return "border-error/40 bg-error/10 text-error";
  if (status === "EXITED") return "border-base-content/25 bg-base-300/40 text-base-content/70";
  if (status.startsWith("EXIT")) return "border-warning/40 bg-warning/10 text-warning";
  return "border-base-content/25 bg-base-300/40 text-base-content/80";
}

function SpotAtCalcLines({
  spots,
  title,
}: {
  spots?: Record<string, number> | null;
  title: string;
}) {
  const lines = formatSpotByUnderlying(spots);
  if (!lines.length) return null;
  return (
    <span className="flex flex-col items-end" title={title}>
      {lines.map((line) => (
        <span
          key={line}
          className="whitespace-nowrap text-[10px] tabular-nums text-base-content/55"
        >
          {line}
        </span>
      ))}
    </span>
  );
}

export default function TraderStrategiesView() {
  const alert = useAlert();
  const { defaultProfileId, setDefaultProfileId } = useTraderStore();
  const [rows, setRows] = useState<TraderStrategyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [orderBy, setOrderBy] = useState("-created_at");
  const [completed, setCompleted] = useState("false");
  const [countsByStrategy, setCountsByStrategy] = useState<
    Record<number, TraderStrategyCounts>
  >({});
  const [spotsByStrategy, setSpotsByStrategy] = useState<
    Record<number, Record<string, number>>
  >({});
  const [premiumByStrategy, setPremiumByStrategy] = useState<
    Record<number, TraderPremiumNotional>
  >({});
  const [loadingPremium, setLoadingPremium] = useState(false);
  const [profiles, setProfiles] = useState<TraderProfile[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [editingBuilderId, setEditingBuilderId] = useState<number | null>(null);
  const [spreadCharts, setSpreadCharts] = useState<{ builderId: number; name: string } | null>(
    null
  );
  const [underlyingPrice, setUnderlyingPrice] = useState<{
    strategyId: number;
    name: string;
  } | null>(null);
  const [refreshingStrategyId, setRefreshingStrategyId] = useState<number | null>(null);
  const [pnlRefreshKey, setPnlRefreshKey] = useState(0);
  const [liveOpen, setLiveOpen] = useState(false);
  const [liveMargin, setLiveMargin] = useState<Record<string, unknown> | null>(null);
  const [marginBusy, setMarginBusy] = useState(false);

  const activeProfile = useMemo(() => {
    if (!profiles.length) return null;
    return profiles.find((p) => p.id === defaultProfileId) ?? profiles[0] ?? null;
  }, [profiles, defaultProfileId]);

  const STRATEGIES_POLL_MS = 25_000;

  const loadStrategies = useCallback(
    async (options?: { background?: boolean }) => {
      const background = options?.background === true;
      if (!background) setLoading(true);
      try {
        const data = await listTraderStrategies({
          completed: completed === "" ? undefined : completed === "true",
          pageSize: 100,
          orderBy,
        });
        const results = data.results ?? [];
        setRows(results);
        const ids = results.map((row) => row.id);
        setLoadingPremium(true);
        const [countRows, spotRows, premiumRows] = await Promise.all([
          getTraderStrategyCounts(ids).catch(() => []),
          getTraderStrategySpots(ids).catch(() => []),
          getTraderPremiumNotional(ids).catch(() => []),
        ]);
        const countMap: Record<number, TraderStrategyCounts> = {};
        for (const row of countRows) countMap[row.strategy_id] = row;
        const spotMap: Record<number, Record<string, number>> = {};
        for (const row of spotRows) {
          spotMap[row.strategy_id] = row.spots && typeof row.spots === "object" ? row.spots : {};
        }
        setCountsByStrategy(countMap);
        setSpotsByStrategy(spotMap);
        const premiumMap: Record<number, TraderPremiumNotional> = {};
        for (const row of premiumRows) premiumMap[row.strategy_id] = row;
        setPremiumByStrategy(premiumMap);
        setPnlRefreshKey((key) => key + 1);
      } catch (e) {
        if (!background) {
          alert.error(e instanceof Error ? e.message : "Failed to load strategies");
        }
      } finally {
        setLoadingPremium(false);
        if (!background) setLoading(false);
      }
    },
    // useAlert() is not referentially stable; omit from deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [completed, orderBy]
  );

  const filtersAreDefault = orderBy === "-created_at" && completed === "false";

  useVisibilityAwareInterval(
    () => loadStrategies({ background: true }),
    STRATEGIES_POLL_MS,
    { runImmediately: false, enabled: filtersAreDefault }
  );

  const loadProfiles = useCallback(async () => {
    try {
      const list = await listTraderProfiles();
      setProfiles(list);
      const currentDefault = useTraderStore.getState().defaultProfileId;
      if (list.length && currentDefault == null) {
        setDefaultProfileId(list[0].id);
      }
    } catch (e) {
      console.error(e);
    }
  }, [setDefaultProfileId]);

  useEffect(() => {
    void loadStrategies();
  }, [loadStrategies]);

  useEffect(() => {
    void loadProfiles();
  }, [loadProfiles]);

  useEffect(() => {
    if (!activeProfile) {
      setLiveMargin(null);
      return;
    }
    let cancelled = false;
    void getTraderLiveMargin(activeProfile.id)
      .then((data) => {
        if (!cancelled) setLiveMargin(data as Record<string, unknown>);
      })
      .catch(() => {
        if (!cancelled) setLiveMargin(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeProfile]);

  const openDetail = (id: number) => {
    setSelectedId(id);
  };

  const runRefreshStrategyMetrics = useCallback(
    async (strategyId: number) => {
      if (refreshingStrategyId != null) return;
      setRefreshingStrategyId(strategyId);
      alert.info(`Refreshing metrics for strategy ${strategyId}…`);
      try {
        const response = await authFetch(
          `trader/strategies/${strategyId}/refresh-metrics/`,
          { method: "POST" }
        );
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          alert.error(
            typeof data.message === "string"
              ? data.message
              : typeof data.detail === "string"
                ? data.detail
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
          alert.success(`Strategy ${strategyId} metrics refreshed`);
        } else {
          alert.error(`Strategy metrics refresh finished with status ${status}`);
        }
        await loadStrategies({ background: true });
      } catch (e) {
        console.error(e);
        alert.error(
          e instanceof Error ? e.message : "Failed to run or wait for strategy metrics refresh"
        );
        await loadStrategies({ background: true });
      } finally {
        setRefreshingStrategyId(null);
      }
    },
    [alert, loadStrategies, refreshingStrategyId]
  );

  const refreshMargin = async () => {
    if (!activeProfile) return;
    setMarginBusy(true);
    try {
      const updated = await refreshTraderProfileMargin(activeProfile.id);
      setProfiles((prev) =>
        prev.map((p) => (p.id === updated.id ? { ...p, ...updated } : p))
      );
      const live = await getTraderLiveMargin(activeProfile.id);
      setLiveMargin(live as Record<string, unknown>);
    } catch (e) {
      alert.error(e instanceof Error ? e.message : "Margin refresh failed");
    } finally {
      setMarginBusy(false);
    }
  };

  const utilised =
    liveMargin && typeof liveMargin.utilised_total === "number"
      ? liveMargin.utilised_total
      : null;
  const available =
    liveMargin && typeof liveMargin.available_total === "number"
      ? liveMargin.available_total
      : activeProfile?.margin_equity ?? null;

  const strategyIds = useMemo(() => rows.map((row) => row.id), [rows]);
  const { liveByStrategy } = useLiveStrategyPnl(strategyIds);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="w-full flex-1 overflow-y-auto p-4 lg:p-6">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <OverallPnlSummary completed={completed} refreshKey={pnlRefreshKey} />
          <div className="flex flex-wrap items-center gap-2">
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
              className="select select-bordered select-sm w-auto min-w-[130px]"
            >
              <option value="">All</option>
              <option value="true">Completed</option>
              <option value="false">Not completed</option>
            </select>
            <button
              type="button"
              className="btn btn-ghost btn-sm btn-square"
              onClick={() => void loadStrategies()}
              aria-label="Refresh strategies"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        <div className="overflow-hidden rounded-xl border border-base-300/50 bg-base-100">
          <div className="overflow-x-auto">
            <table className="table table-sm">
              <thead>
                <tr className="border-b border-base-300/50">
                  <th>ID</th>
                  <th className="min-w-[10rem]">Name</th>
                  <th>Status</th>
                  <th className="text-right">Orders</th>
                  <th className="text-right">
                    <span className="block">Greeks</span>
                    <span className="block text-[10px] font-normal text-base-content/50">
                      Abs Δ / Δ band
                    </span>
                  </th>
                  <th className="text-right">Total PnL</th>
                  <th className="text-right">
                    <span className="block">Margin</span>
                    <span className="block text-[10px] font-normal text-base-content/50">
                      Blocked / 1D VaR
                    </span>
                  </th>
                  <th className="text-right">
                    <span className="block">Spread</span>
                    <span className="block text-[10px] font-normal text-base-content/50">
                      Builder/ATM/Famous/Straddle
                    </span>
                  </th>
                  <th className="text-right">WPNL &amp; Mid</th>
                  <th>Last adjustment</th>
                  <th>Allocated</th>
                  <th>Created</th>
                </tr>
              </thead>
              <tbody>
                {loading && rows.length === 0 ? (
                  <tr>
                    <td colSpan={12} className="py-16 text-center">
                      <span className="loading loading-spinner loading-md text-primary" />
                    </td>
                  </tr>
                ) : rows.length === 0 ? (
                  <tr>
                    <td colSpan={12} className="py-16 text-center text-base-content/60">
                      No strategies found.
                    </td>
                  </tr>
                ) : (
                  rows.map((strategy) => {
                    const counts = countsByStrategy[strategy.id];
                    const liveSpots = spotsByStrategy[strategy.id];
                    const livePnlRow = liveByStrategy[strategy.id];
                    const showLivePnl =
                      livePnlRow != null && livePnlRow.partial === false;
                    const displayPnl = showLivePnl
                      ? livePnlRow.live_pnl
                      : toNum(strategy.pnl_total);
                    const wsSpots = livePnlRow?.spots;
                    const restSpots =
                      liveSpots && Object.keys(liveSpots).length > 0
                        ? liveSpots
                        : strategy.greek_spot_by_underlying;
                    const spotSource =
                      wsSpots && Object.keys(wsSpots).length > 0
                        ? { ...(restSpots ?? {}), ...wsSpots }
                        : restSpots;
                    const oneDayVar =
                      strategy.margin_updated_at != null
                        ? oneDayVarFromSpan(
                            toNum(strategy.margin_span),
                            DEFAULT_ONE_DAY_VAR_PCT
                          )
                        : null;
                    const mismatchCount = strategy.position_mismatch_count ?? 0;
                    return (
                      <tr
                        key={strategy.id}
                        className="cursor-pointer border-b border-base-300/30 hover:bg-base-200/50"
                        onClick={() => void openDetail(strategy.id)}
                      >
                        <td className="align-top font-mono text-sm text-base-content/70">
                          <div className="flex flex-col items-start gap-0.5">
                            <span className="font-medium text-primary">{strategy.id}</span>
                            {strategy.master_role ? (
                              <span
                                className={`badge badge-xs badge-soft ${
                                  strategy.master_role === "client"
                                    ? "badge-success"
                                    : "badge-info"
                                }`}
                              >
                                {strategy.master_role === "client" ? "Client" : "Internal"}
                              </span>
                            ) : null}
                            {formatSpotByUnderlying(spotSource).map((line) => (
                              <span
                                key={line}
                                className="whitespace-nowrap text-[11px] tabular-nums text-base-content/65"
                              >
                                {line}
                              </span>
                            ))}
                            <div className="flex items-center">
                              <button
                                type="button"
                                className="btn btn-ghost btn-xs btn-square relative z-10 shrink-0"
                                disabled={refreshingStrategyId != null || loading}
                                title="Refresh PnL, WPNL, spread, and margin for this strategy"
                                aria-label={`Refresh metrics for ${strategy.name}`}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  void runRefreshStrategyMetrics(strategy.id);
                                }}
                              >
                                <RefreshCw
                                  className={`size-3.5 ${
                                    refreshingStrategyId === strategy.id ? "animate-spin" : ""
                                  }`}
                                />
                              </button>
                              <button
                                type="button"
                                className="btn btn-ghost btn-xs btn-square relative z-10 shrink-0"
                                disabled={!strategy.builder_id}
                                title={strategy.builder_id ? "Spread charts" : "No linked builder"}
                                aria-label={
                                  strategy.builder_id
                                    ? `Spread charts for ${strategy.name}`
                                    : "No linked builder"
                                }
                                onClick={(event) => {
                                  event.stopPropagation();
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
                                className="btn btn-ghost btn-xs btn-square relative z-10 shrink-0"
                                disabled={!strategy.builder_id}
                                title={strategy.builder_id ? "Edit builder" : "No linked builder"}
                                aria-label={
                                  strategy.builder_id
                                    ? `Edit builder for ${strategy.name}`
                                    : "No linked builder"
                                }
                                onClick={(event) => {
                                  event.stopPropagation();
                                  if (strategy.builder_id) setEditingBuilderId(strategy.builder_id);
                                }}
                              >
                                <Edit2 className="size-3.5" />
                              </button>
                            </div>
                          </div>
                        </td>
                        <td className="align-top">
                          <div className="flex items-start gap-0.5">
                            <div className="min-w-0">
                              <div className="font-medium text-primary">{strategy.name}</div>
                              {!!strategy.underlying_names?.length && (
                                <div className="text-xs text-base-content/55">
                                  {strategy.underlying_names.join(", ")}
                                </div>
                              )}
                            </div>
                            <button
                              type="button"
                              className="btn btn-ghost btn-xs btn-square relative z-10 mt-0.5 shrink-0"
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
                              onClick={(event) => {
                                event.stopPropagation();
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
                        </td>
                        <td className="align-top">
                          <div className="flex flex-col items-start gap-1">
                            {strategy.builder_status ? (
                              <span
                                className={`inline-flex rounded-md border px-1 py-0 text-xs font-medium ${builderStatusClass(
                                  strategy.builder_status
                                )}`}
                              >
                                {strategy.builder_status}
                              </span>
                            ) : (
                              <span className="text-xs text-base-content/50">No builder</span>
                            )}
                            <span className="whitespace-nowrap text-[13px] tabular-nums text-base-content/70">
                              Auto match {strategy.auto_match_count ?? 0}
                              {strategy.auto_match_max != null
                                ? ` / ${strategy.auto_match_max}`
                                : ""}
                            </span>
                            <span className="whitespace-nowrap text-[13px] tabular-nums text-base-content/70">
                              Auto adj {strategy.auto_approve_count ?? 0}
                              {strategy.auto_approve_max != null
                                ? ` / ${strategy.auto_approve_max}`
                                : ""}
                            </span>
                          </div>
                        </td>
                        <td className="align-top text-right">
                          <div className="flex flex-col items-end gap-0.5 whitespace-nowrap text-sm tabular-nums">
                            <span
                              className={
                                (counts?.pending_orders_count ?? 0) > 0
                                  ? "font-medium text-warning"
                                  : "font-medium"
                              }
                            >
                              Pending - {counts ? counts.pending_orders_count : "—"}
                            </span>
                            <span
                              className={
                                (counts?.open_orders_count ?? 0) > 0
                                  ? "text-[13px] font-medium text-warning"
                                  : "text-[13px] text-base-content/70"
                              }
                            >
                              Open - {counts ? counts.open_orders_count : "—"}
                            </span>
                            {strategy.last_version != null && (
                              <span className="inline-flex items-center gap-1 text-[13px] text-base-content/70">
                                Last Adj
                                {strategy.last_completed ? (
                                  <Check className="size-3.5 text-success" />
                                ) : (
                                  <X className="size-3.5 text-error" />
                                )}
                              </span>
                            )}
                            {mismatchCount > 0 ? (
                              <span className="inline-flex items-center justify-end gap-0.5 text-[13px] font-medium text-warning">
                                <span title="Follower cycles that did not match the master on the last auto-match check">
                                  Mismatch - {mismatchCount}
                                </span>
                                <MismatchInfo
                                  details={strategy.position_mismatch_details ?? []}
                                  checkedAt={strategy.position_mismatch_at}
                                  onOpenCycle={() => openDetail(strategy.id)}
                                />
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="align-top text-right">
                          <div className="flex flex-col items-end gap-0.5 whitespace-nowrap text-sm tabular-nums">
                            <span className="inline-flex items-center justify-end gap-0.5">
                              <span
                                title="Combined absolute delta (Δ × spot)"
                                className={`font-medium ${pnlColor(combinedAbsDelta(strategy))}`}
                              >
                                {formatLakhsIN(combinedAbsDelta(strategy))}
                              </span>
                              <AbsoluteDeltaInfo strategy={strategy} />
                            </span>
                            <span className="text-[13px] text-base-content/70">
                              {formatDeltaBandLakhs(
                                strategy.delta_band_min,
                                strategy.delta_band_max
                              )}
                            </span>
                            <span className="text-[10px] text-base-content/60">
                              {formatSnapshotAt(strategy.greek_updated_at) ?? "—"}
                            </span>
                            <SpotAtCalcLines
                              spots={strategy.greek_spot_by_underlying}
                              title="Spot when Greeks were calculated"
                            />
                          </div>
                        </td>
                        <td className="align-top text-right">
                          <div className="flex flex-col items-end gap-1">
                            <span className="inline-flex items-center justify-end gap-0.5">
                              <span
                                className={`whitespace-nowrap text-sm font-semibold tabular-nums ${pnlColor(
                                  displayPnl
                                )}`}
                              >
                                {displayPnl != null
                                  ? formatMoneyIN(displayPnl, { decimals: 0 })
                                  : "—"}
                              </span>
                              <PremiumNotionalInfo
                                row={premiumByStrategy[strategy.id]}
                                loading={loadingPremium}
                              />
                            </span>
                            {showLivePnl ? (
                              <span className="inline-flex items-center gap-1 text-[10px] font-medium text-success">
                                <span
                                  className="inline-block size-1.5 rounded-full bg-success"
                                  aria-hidden
                                />
                                Live
                              </span>
                            ) : (
                              <span className="text-[10px] tabular-nums text-base-content/60">
                                {formatSnapshotAt(strategy.pnl_updated_at) ?? "—"}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="align-top text-right">
                          <div className="flex flex-col items-end gap-0.5">
                            <span className="inline-flex items-center justify-end gap-0.5">
                              <span
                                className="whitespace-nowrap text-sm font-semibold tabular-nums"
                                title="Blocked margin (SPAN + exposure)"
                              >
                                {strategy.margin_updated_at != null &&
                                toNum(strategy.margin_blocked) != null
                                  ? formatLakhsIN(toNum(strategy.margin_blocked))
                                  : "—"}
                              </span>
                              <MarginUtilisedInfo
                                strategy={strategy}
                                varPct={DEFAULT_ONE_DAY_VAR_PCT}
                              />
                            </span>
                            <span
                              className="whitespace-nowrap text-[13px] tabular-nums text-base-content/70"
                              title={`1D VaR = ${DEFAULT_ONE_DAY_VAR_PCT}% of SPAN`}
                            >
                              {oneDayVar != null ? formatLakhsIN(oneDayVar) : "—"}
                            </span>
                            <span className="text-[10px] tabular-nums text-base-content/60">
                              {formatSnapshotAt(strategy.margin_updated_at) ?? "—"}
                            </span>
                          </div>
                        </td>
                        <td className="align-top text-right">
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
                                  <span key={label} className="inline-flex items-baseline gap-1">
                                    <span className="text-[10px] font-medium text-base-content/50">
                                      {label}
                                    </span>
                                    <span className="text-sm font-semibold tabular-nums">
                                      {toNum(value) != null ? `${toNum(value)!.toFixed(2)}%` : "—"}
                                    </span>
                                  </span>
                                ))}
                              </span>
                            ))}
                            <span className="text-[10px] tabular-nums text-base-content/60">
                              {formatSnapshotAt(strategy.spread_updated_at) ?? "—"}
                            </span>
                            <SpotAtCalcLines
                              spots={strategy.spread_spot_by_underlying}
                              title="Spot when spread was calculated"
                            />
                          </div>
                        </td>
                        <td className="align-top text-right">
                          <div className="flex flex-col items-end gap-1 text-sm">
                            <span
                              className={`font-semibold tabular-nums ${pnlColor(
                                toNum(strategy.wpnl_total)
                              )}`}
                            >
                              {toNum(strategy.wpnl_total) != null
                                ? formatMoneyIN(toNum(strategy.wpnl_total)!, { decimals: 0 })
                                : "—"}
                            </span>
                            <span
                              className={`font-semibold tabular-nums ${pnlColor(
                                toNum(strategy.mid_wpnl_total)
                              )}`}
                            >
                              {toNum(strategy.mid_wpnl_total) != null
                                ? formatMoneyIN(toNum(strategy.mid_wpnl_total)!, { decimals: 0 })
                                : "—"}
                            </span>
                            <span className="text-[10px] tabular-nums text-base-content/60">
                              {formatSnapshotAt(strategy.wpnl_updated_at) ?? "—"}
                            </span>
                            <SpotAtCalcLines
                              spots={strategy.wpnl_spot_by_underlying}
                              title="Spot when WPNL was calculated"
                            />
                          </div>
                        </td>
                        <td className="align-top">
                          {strategy.last_version != null ? (
                            <span className="inline-flex items-center gap-1.5">
                              <span className="font-medium">v{strategy.last_version}</span>
                              <span
                                className={`badge badge-sm ${
                                  strategy.last_approved
                                    ? "badge-success"
                                    : "badge-error badge-outline"
                                }`}
                              >
                                {strategy.last_approved ? "Approved" : "Pending"}
                              </span>
                            </span>
                          ) : (
                            <span className="text-base-content/50">—</span>
                          )}
                        </td>
                        <td className="align-top tabular-nums">
                          {counts ? counts.trade_cycle_count : "—"}
                        </td>
                        <td className="align-top whitespace-nowrap text-xs tabular-nums text-base-content/70">
                          {formatSnapshotAt(strategy.created_at) ?? "—"}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="shrink-0 border-t border-base-300 bg-base-100 px-4 py-3">
        <div className="flex w-full flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm">
            <span className="text-base-content/60">Profile</span>
            <select
              className="select select-bordered select-sm"
              value={activeProfile?.id ?? ""}
              onChange={(e) =>
                setDefaultProfileId(e.target.value ? Number(e.target.value) : null)
              }
            >
              {profiles.length === 0 ? (
                <option value="">No managed profiles</option>
              ) : (
                profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.first_name || p.username} · {p.broker_name || "broker"} #{p.id}
                  </option>
                ))
              )}
            </select>
          </label>
          <div className="text-sm tabular-nums text-base-content/80">
            Avl {available != null ? formatMoneyIN(Number(available)) : "—"}
            {utilised != null ? ` · Used ${formatMoneyIN(Number(utilised))}` : ""}
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={!activeProfile || marginBusy}
            onClick={() => void refreshMargin()}
          >
            {marginBusy ? (
              <span className="loading loading-spinner loading-xs" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            Margin
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm gap-1.5"
            disabled={!activeProfile}
            onClick={() => setLiveOpen(true)}
          >
            <Radio className="h-3.5 w-3.5" />
            Live
          </button>
        </div>
      </div>

      {selectedId != null && (
        <TraderStrategyDetailModal
          strategyId={selectedId}
          onClose={() => setSelectedId(null)}
          onRefresh={() => void loadStrategies()}
        />
      )}

      {editingBuilderId != null && (
        <StrategyBuilderEditModal
          builderId={editingBuilderId}
          onClose={() => setEditingBuilderId(null)}
          onSaved={() => void loadStrategies({ background: true })}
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

      {liveOpen && activeProfile ? (
        <dialog className="modal modal-open">
          <div className="modal-box h-[92vh] max-w-6xl p-0">
            <div className="flex items-center justify-between border-b border-base-300 px-4 py-3">
              <h3 className="font-semibold">Live · Profile #{activeProfile.id}</h3>
              <button
                type="button"
                className="btn btn-sm btn-circle btn-ghost"
                onClick={() => setLiveOpen(false)}
              >
                ✕
              </button>
            </div>
            <div className="h-[calc(92vh-3.5rem)] overflow-y-auto p-3">
              <ProfileLiveTradingPanel
                profileId={String(activeProfile.id)}
                variant="embedded"
                apiScope="trader"
              />
            </div>
          </div>
          <form method="dialog" className="modal-backdrop">
            <button type="button" onClick={() => setLiveOpen(false)}>
              close
            </button>
          </form>
        </dialog>
      ) : null}
    </div>
  );
}
