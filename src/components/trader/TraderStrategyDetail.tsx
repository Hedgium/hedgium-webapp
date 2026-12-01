"use client";

import type { ReactNode } from "react";
import { CheckCircle, Layers } from "lucide-react";
import { formatDateTimeMinutes } from "@/utils/formatDate";
import { formatLakhsIN, formatMoneyIN } from "@/utils/formatNumber";
import type {
  TraderAdjustment,
  TraderMetricSnapshot,
  TraderStrategyDetail,
  TraderStrategyPositions,
  TraderTradeCycleRow,
} from "@/types/trader";
import { formatSnapshotAt, pnlColor, toNum } from "./strategyDisplay";

function StatCell({
  label,
  value,
  sub,
  valueClassName = "text-base-content",
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  valueClassName?: string;
}) {
  return (
    <div className="bg-base-100/70 px-4 py-3.5">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-base-content/45">
        {label}
      </p>
      <div className={`mt-0.5 text-lg font-semibold tabular-nums leading-tight ${valueClassName}`}>
        {value}
      </div>
      {sub != null && sub !== false && (
        <p className="mt-1 text-[10px] tabular-nums leading-snug text-base-content/50">{sub}</p>
      )}
    </div>
  );
}

function money(value: number | string | null | undefined) {
  const n = toNum(value);
  return n != null ? formatMoneyIN(n) : "—";
}

function pct(value: number | string | null | undefined) {
  const n = toNum(value);
  return n != null ? `${n.toFixed(2)}%` : "—";
}

export default function TraderStrategyDetail({
  strategy,
  positions,
  adjustments,
  cycles,
  snapshots,
  loading,
  onClose,
}: {
  strategy: TraderStrategyDetail | null;
  positions: TraderStrategyPositions | null;
  adjustments: TraderAdjustment[];
  cycles: TraderTradeCycleRow[];
  snapshots: TraderMetricSnapshot[];
  loading: boolean;
  onClose: () => void;
}) {
  return (
    <dialog className="modal modal-open">
      <div className="modal-box flex h-[92vh] max-w-6xl flex-col p-0">
        <div className="flex items-start justify-between gap-3 border-b border-base-300 px-5 py-4">
          <div className="flex min-w-0 items-start gap-3">
            <div className="shrink-0 rounded-xl bg-primary/10 p-2.5">
              <Layers className="size-5 text-primary" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="truncate text-lg font-semibold">
                  {strategy?.name || "Strategy"}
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
                {strategy?.id != null ? (
                  <span className="rounded-md bg-base-200 px-2 py-0.5 font-mono">
                    #{strategy.id}
                  </span>
                ) : null}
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
          <button type="button" className="btn btn-sm btn-circle btn-ghost" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {loading ? (
            <div className="flex justify-center py-16">
              <span className="loading loading-spinner loading-md" />
            </div>
          ) : (
            <div className="space-y-6 p-5">
              <div className="overflow-hidden rounded-2xl border border-base-300/70">
                <div className="grid grid-cols-2 gap-px bg-base-300/50 lg:grid-cols-4">
                  <StatCell
                    label="Total PnL"
                    value={money(strategy?.pnl_total)}
                    sub={formatSnapshotAt(strategy?.pnl_updated_at) ?? "Not updated"}
                    valueClassName={pnlColor(toNum(strategy?.pnl_total)) || "text-base-content"}
                  />
                  <StatCell
                    label="WPNL"
                    value={money(strategy?.wpnl_total)}
                    sub={formatSnapshotAt(strategy?.wpnl_updated_at) ?? "Not updated"}
                    valueClassName={pnlColor(toNum(strategy?.wpnl_total)) || "text-base-content"}
                  />
                  <StatCell
                    label="Mid PNL"
                    value={money(strategy?.mid_wpnl_total)}
                    sub={formatSnapshotAt(strategy?.wpnl_updated_at) ?? "Not updated"}
                    valueClassName={pnlColor(toNum(strategy?.mid_wpnl_total)) || "text-base-content"}
                  />
                  <StatCell
                    label="Spread (Builder/ATM/Famous/Straddle)"
                    value={
                      <span className="flex flex-col items-start gap-0.5 text-sm font-semibold">
                        {(
                          [
                            [
                              ["Builder", strategy?.atm_spread],
                              ["ATM", strategy?.atm_strike_spread],
                            ],
                            [
                              ["Famous", strategy?.famous_strike_spread],
                              ["Straddle", strategy?.straddle_level],
                            ],
                          ] as const
                        ).map((pair, i) => (
                          <span key={i} className="inline-flex items-baseline gap-2.5 whitespace-nowrap">
                            {pair.map(([label, value]) => (
                              <span key={label} className="inline-flex items-baseline gap-1">
                                <span className="text-[10px] font-medium uppercase tracking-wide text-base-content/45">
                                  {label}
                                </span>
                                <span className="tabular-nums">{pct(value)}</span>
                              </span>
                            ))}
                          </span>
                        ))}
                      </span>
                    }
                    sub={formatSnapshotAt(strategy?.spread_updated_at) ?? "Not updated"}
                  />
                </div>
                {!!strategy?.latest_spot_snapshots?.length && (
                  <div className="border-t border-base-300/60 bg-base-200/30 px-5 py-3">
                    <p className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-base-content/45">
                      Latest spot baseline
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      {strategy.latest_spot_snapshots.map((s) => (
                        <span
                          key={`${s.underlying}-${s.captured_at}`}
                          className="inline-flex items-center gap-2 rounded-lg border border-base-300/70 bg-base-100 px-2.5 py-1 text-xs"
                          title={formatDateTimeMinutes(s.captured_at)}
                        >
                          <span className="font-semibold">{s.underlying}</span>
                          <span className="tabular-nums">
                            {toNum(s.spot_price) != null ? toNum(s.spot_price)!.toFixed(2) : "—"}
                          </span>
                          <span className="tabular-nums text-base-content/70">
                            F {toNum(s.future_price) != null ? toNum(s.future_price)!.toFixed(2) : "—"}
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <section>
                <h4 className="mb-2 text-base font-semibold">
                  Master book
                  {positions?.version != null ? ` · v${positions.version}` : ""}
                </h4>
                <LegsTable legs={positions?.legs ?? []} empty="No master-book legs." />
              </section>

              <section>
                <h4 className="mb-2 text-base font-semibold">
                  Strategy adjustments ({strategy?.adjustment_count ?? adjustments.length})
                </h4>
                {adjustments.length === 0 ? (
                  <p className="text-sm text-base-content/50">No adjustments.</p>
                ) : (
                  <div className="flex flex-col gap-3">
                    {adjustments.map((adj) => (
                      <div key={adj.id} className="rounded-xl border border-base-300/70 bg-base-100">
                        <div className="flex flex-wrap items-center gap-2 border-b border-base-300/50 px-4 py-2.5">
                          <span className="font-medium">v{adj.version}</span>
                          {adj.title ? (
                            <span className="text-sm text-base-content/80">{adj.title}</span>
                          ) : null}
                          <span
                            className={`badge badge-sm ${
                              adj.approved ? "badge-success" : "badge-error badge-outline"
                            }`}
                          >
                            {adj.approved ? "Approved" : "Pending"}
                          </span>
                          <span className="badge badge-sm badge-ghost">
                            {adj.completed ? "Complete" : "Open"}
                          </span>
                          <span className="ml-auto text-xs tabular-nums text-base-content/50">
                            {adj.spread != null ? `Spread ${pct(adj.spread)} · ` : ""}
                            {formatDateTimeMinutes(adj.created_at)}
                          </span>
                        </div>
                        {adj.notes ? (
                          <p className="px-4 pt-2 text-xs text-base-content/60">{adj.notes}</p>
                        ) : null}
                        <div className="p-3">
                          <LegsTable legs={adj.legs ?? []} empty="No legs." />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {!!strategy?.recent_spot_snapshots?.length && (
                <section>
                  <h4 className="mb-2 text-base font-semibold">Spot snapshot history</h4>
                  <div className="overflow-x-auto rounded-lg border border-base-300/70">
                    <table className="table table-sm">
                      <thead>
                        <tr>
                          <th>Captured</th>
                          <th>Underlying</th>
                          <th className="text-right">Spot</th>
                          <th className="text-right">Quoted</th>
                          <th className="text-right">Future</th>
                          <th>Expiry</th>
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
                </section>
              )}

              <section>
                <h4 className="mb-2 text-base font-semibold">
                  Trade cycles ({strategy?.trade_cycle_count ?? cycles.length})
                </h4>
                {cycles.length === 0 ? (
                  <p className="text-sm text-base-content/50">No trade cycles.</p>
                ) : (
                  <div className="overflow-x-auto rounded-lg border border-base-300/70">
                    <table className="table table-sm">
                      <thead>
                        <tr>
                          <th>Cycle</th>
                          <th>Client</th>
                          <th>State</th>
                          <th className="text-right">Orders</th>
                          <th className="text-right">Positions</th>
                          <th className="text-right">PnL</th>
                        </tr>
                      </thead>
                      <tbody>
                        {cycles.map((cycle) => (
                          <tr key={cycle.id}>
                            <td>
                              <div className="font-medium">
                                {cycle.name || `#${cycle.id}`}
                                {cycle.is_master ? (
                                  <span className="badge badge-xs badge-info ml-1">Master</span>
                                ) : null}
                              </div>
                              {cycle.locked_reason ? (
                                <div className="text-xs text-warning">{cycle.locked_reason}</div>
                              ) : null}
                            </td>
                            <td className="text-sm">{cycle.client?.username || "—"}</td>
                            <td className="text-sm">
                              {cycle.state}
                              {cycle.sub_state ? ` · ${cycle.sub_state}` : ""}
                            </td>
                            <td className="text-right tabular-nums">
                              {cycle.open_orders_count ?? 0} open / {cycle.no_of_orders ?? 0}
                            </td>
                            <td className="text-right tabular-nums">{cycle.no_of_positions ?? 0}</td>
                            <td
                              className={`text-right tabular-nums font-medium ${pnlColor(
                                toNum(cycle.pnl_total)
                              )}`}
                            >
                              {cycle.pnl_total != null ? formatMoneyIN(cycle.pnl_total) : "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section>
                <h4 className="mb-2 text-base font-semibold">Metric snapshots</h4>
                {snapshots.length === 0 ? (
                  <p className="text-sm text-base-content/50">No snapshots.</p>
                ) : (
                  <div className="overflow-x-auto rounded-lg border border-base-300/70">
                    <table className="table table-sm">
                      <thead>
                        <tr>
                          <th>Time</th>
                          <th className="text-right">PnL</th>
                          <th className="text-right">Mid</th>
                          <th className="text-right">Spread</th>
                          <th className="text-right">Margin</th>
                          <th>Spot</th>
                        </tr>
                      </thead>
                      <tbody>
                        {snapshots.map((row) => (
                          <tr key={row.id}>
                            <td className="text-xs text-base-content/70">
                              {formatDateTimeMinutes(row.created_at)}
                            </td>
                            <td className={`text-right tabular-nums ${pnlColor(toNum(row.pnl))}`}>
                              {money(row.pnl)}
                            </td>
                            <td className={`text-right tabular-nums ${pnlColor(toNum(row.mid_pnl))}`}>
                              {money(row.mid_pnl)}
                            </td>
                            <td className="text-right tabular-nums text-sm">
                              {pct(row.spread)} / {pct(row.atm_strike_spread)} / {pct(row.famous_strike_spread)} / {pct(row.straddle_level)}
                            </td>
                            <td className="text-right tabular-nums">
                              {toNum(row.margin_utilised) != null
                                ? formatLakhsIN(toNum(row.margin_utilised))
                                : "—"}
                            </td>
                            <td className="text-xs tabular-nums text-base-content/70">
                              {row.spot
                                ? Object.entries(row.spot)
                                    .map(([sym, price]) => `${sym} ${toNum(price)?.toFixed(2) ?? "—"}`)
                                    .join(" · ")
                                : "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>
          )}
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

function LegsTable({
  legs,
  empty,
}: {
  legs: TraderStrategyPositions["legs"];
  empty: string;
}) {
  if (!legs.length) {
    return <p className="text-sm text-base-content/50">{empty}</p>;
  }
  return (
    <div className="overflow-x-auto rounded-lg border border-base-300/60">
      <table className="table table-sm">
        <thead>
          <tr>
            <th>#</th>
            <th>Action</th>
            <th>Instrument</th>
            <th>Exchange</th>
            <th className="text-right">Qty</th>
            <th className="text-right">Price</th>
            <th>Type</th>
          </tr>
        </thead>
        <tbody>
          {legs.map((leg) => (
            <tr key={leg.id ?? `${leg.leg_index}-${leg.instrument}`}>
              <td className="tabular-nums">{leg.leg_index}</td>
              <td
                className={
                  leg.action === "BUY"
                    ? "font-medium text-emerald-600"
                    : leg.action === "SELL"
                      ? "font-medium text-red-600"
                      : ""
                }
              >
                {leg.action}
              </td>
              <td className="font-medium">{leg.instrument}</td>
              <td>{leg.exchange}</td>
              <td className="text-right tabular-nums">{leg.quantity}</td>
              <td className="text-right tabular-nums">
                {leg.price != null ? Number(leg.price).toFixed(2) : "—"}
              </td>
              <td>{leg.order_type}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
