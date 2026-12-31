"use client";

import React, { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { ArrowDown, ArrowUp, BarChart3, ChevronDown, ChevronRight, TrendingUp, TrendingDown, Plus, Minus, LogOut } from "lucide-react";
import { formatMoneyIN } from "@/utils/formatNumber";
import PositionGreeksCell from "@/components/admin/PositionGreeksCell";
import type { PositionGreeksSnapshot } from "@/types/positions";

const MarketDepthModal = dynamic(() => import("@/components/market/MarketDepthModal"), {
  ssr: false,
});

export interface Position extends PositionGreeksSnapshot {
  id: number;
  instrument: string;
  exchange?: string | null;
  lot_size?: number | null;
  buy_quantity: number;
  average_buy_price: number;
  sell_quantity: number;
  average_sell_price: number;
  quantity: number;
  realised_total: number;
  unrealised_total?: number;
  pnl: number;
  /** Last traded price from the broker. */
  last_price?: number | null;
  /** Staff-only: OptionChain contract identity. */
  expiry?: string | null;
  strike?: number | string | null;
  option_type?: string | null;
}

export type PositionOrderIntent = "exit" | "increase" | "decrease" | "buy" | "sell";

type StrikeSort = "asc" | "desc";

const OTHER_EXPIRY_KEY = "";

interface PositionsTableProps {
  positions: Position[];
  /** Staff-only: show a control to inspect stored trades for this position (admin UI). */
  showAdminTradesAction?: boolean;
  onAdminViewTrades?: (position: Position) => void;
  /** Staff-only: increase / decrease / exit via LIMIT + modify loop (admin UI). */
  showAdminExitAction?: boolean;
  onAdminPositionOrder?: (position: Position, intent: PositionOrderIntent) => void;
  showGreeks?: boolean;
  /** Staff-only: section by expiry with a strike sort control. */
  groupByExpiry?: boolean;
  /** Broker live rows omit PnL; stored positions keep it. */
  showPnl?: boolean;
  /** Denser book: signed net qty, option type on the symbol. */
  variant?: "default" | "broker";
  emptyMessage?: string;
  /** CE / PE filter shown beside the Instrument heading. */
  optionSide?: "all" | "CE" | "PE";
  onOptionSideChange?: (side: "all" | "CE" | "PE") => void;
  className?: string;
}

function toStrikeNumber(strike: number | string | null | undefined): number | null {
  if (strike == null || strike === "") return null;
  const n = typeof strike === "number" ? strike : Number(strike);
  return Number.isFinite(n) ? n : null;
}

function formatStrike(strike: number | string | null | undefined): string {
  const n = toStrikeNumber(strike);
  if (n == null) return "—";
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

function formatExpiryLabel(iso: string): string {
  try {
    return new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, {
      day: "2-digit",
      month: "short",
      year: "2-digit",
    });
  } catch {
    return iso;
  }
}

function optionTypeRank(optionType: string | null | undefined): number {
  const u = (optionType || "").toUpperCase();
  if (u === "CE") return 0;
  if (u === "PE") return 1;
  return 2;
}

function compareByStrike(a: Position, b: Position, dir: StrikeSort): number {
  const sa = toStrikeNumber(a.strike);
  const sb = toStrikeNumber(b.strike);
  if (sa == null && sb == null) return 0;
  if (sa == null) return 1;
  if (sb == null) return -1;
  const cmp = sa - sb;
  return dir === "asc" ? cmp : -cmp;
}

function sortGroup(positions: Position[], dir: StrikeSort): Position[] {
  return [...positions].sort((a, b) => {
    const strikeCmp = compareByStrike(a, b, dir);
    if (strikeCmp !== 0) return strikeCmp;
    const typeCmp = optionTypeRank(a.option_type) - optionTypeRank(b.option_type);
    if (typeCmp !== 0) return typeCmp;
    return a.instrument.localeCompare(b.instrument);
  });
}

function groupPositionsByExpiry(
  positions: Position[],
  dir: StrikeSort
): { key: string; expiry: string | null; positions: Position[] }[] {
  const map = new Map<string, Position[]>();
  for (const pos of positions) {
    const key = pos.expiry?.trim() || OTHER_EXPIRY_KEY;
    const list = map.get(key);
    if (list) list.push(pos);
    else map.set(key, [pos]);
  }
  const keys = [...map.keys()].sort((a, b) => {
    if (a === OTHER_EXPIRY_KEY) return 1;
    if (b === OTHER_EXPIRY_KEY) return -1;
    return a.localeCompare(b);
  });
  return keys.map((key) => ({
    key,
    expiry: key === OTHER_EXPIRY_KEY ? null : key,
    positions: sortGroup(map.get(key)!, dir),
  }));
}

function getPnLColor(pnl: number) {
  return pnl >= 0 ? "text-success" : "text-error";
}

function PositionRow({
  pos,
  colSpanFlags,
  onAdminViewTrades,
  onAdminPositionOrder,
  onOpenDepth,
  broker = false,
}: {
  pos: Position;
  broker?: boolean;
  colSpanFlags: {
    showStrike: boolean;
    showGreeks: boolean;
    showActions: boolean;
    showAdminTradesAction: boolean;
    showAdminExitAction: boolean;
    showPnl: boolean;
  };
  onAdminViewTrades?: (position: Position) => void;
  onAdminPositionOrder?: (position: Position, intent: PositionOrderIntent) => void;
  onOpenDepth: (position: Position) => void;
}) {
  const pnlColor = getPnLColor(pos.pnl);
  const unrealisedValue = pos.unrealised_total ?? 0;
  const realisedValue = pos.realised_total ?? 0;
  const optionType = (pos.option_type || "").toUpperCase();
  const exchange = (pos.exchange || "").trim().toUpperCase();
  const qtyClass =
    pos.quantity > 0 ? "text-success" : pos.quantity < 0 ? "text-error" : "text-base-content/45";

  return (
    <tr className="hover:bg-base-200">
      <td className="font-semibold">
        <span>{pos.instrument}</span>
        {exchange ? (
          <span className="ml-1.5 text-[10px] font-semibold uppercase tracking-wide text-base-content/45">
            {exchange}
          </span>
        ) : null}
        {broker && (optionType === "CE" || optionType === "PE") ? (
          <span
            className={`ml-1.5 text-[10px] font-semibold ${
              optionType === "CE" ? "text-info" : "text-secondary"
            }`}
          >
            {optionType}
          </span>
        ) : null}
      </td>
      {colSpanFlags.showStrike && (
        <td className="tabular-nums">{formatStrike(pos.strike)}</td>
      )}
      <td className="tabular-nums">
        {broker ? (
          <span className="inline-flex items-baseline gap-1.5">
            <span className={`font-semibold ${qtyClass}`}>
              {pos.quantity > 0 ? `+${pos.quantity}` : pos.quantity}
            </span>
            <span className="text-[11px] text-base-content/45">
              {pos.buy_quantity}/{pos.sell_quantity}
            </span>
          </span>
        ) : (
          <>
            {pos.quantity} ({pos.buy_quantity}/{pos.sell_quantity})
          </>
        )}
      </td>
      <td>
        {pos.average_buy_price ? formatMoneyIN(pos.average_buy_price) : "-"}
      </td>
      <td>
        {pos.average_sell_price ? formatMoneyIN(pos.average_sell_price) : "-"}
      </td>
      <td className="tabular-nums">
        {pos.last_price ? formatMoneyIN(pos.last_price) : "-"}
      </td>
      {colSpanFlags.showPnl ? (
        <>
          <td>{formatMoneyIN(unrealisedValue)}</td>
          <td>{formatMoneyIN(realisedValue)}</td>
          <td className={pnlColor}>
            <div className="flex items-center gap-1 font-semibold">
              {pos.pnl >= 0 ? (
                <TrendingUp width={12} aria-hidden="true" />
              ) : (
                <TrendingDown width={12} aria-hidden="true" />
              )}
              {formatMoneyIN(pos.pnl)}
            </div>
          </td>
        </>
      ) : null}
      {colSpanFlags.showGreeks && (
        <td>
          <PositionGreeksCell greeks={pos} compact />
        </td>
      )}
      {colSpanFlags.showActions ? (
        <td className="whitespace-nowrap">
          <div className="flex flex-nowrap items-center gap-1">
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              title="See depth"
              aria-label={`See depth for ${pos.instrument}`}
              onClick={() => onOpenDepth(pos)}
            >
              <BarChart3 size={14} aria-hidden="true" />
            </button>
            {colSpanFlags.showAdminTradesAction && onAdminViewTrades ? (
              <button
                type="button"
                className="btn btn-xs btn-outline"
                onClick={() => onAdminViewTrades(pos)}
              >
                Trades
              </button>
            ) : null}
            {colSpanFlags.showAdminExitAction &&
            onAdminPositionOrder &&
            pos.quantity === 0 ? (
              <>
                <button
                  type="button"
                  className="btn btn-xs btn-square btn-outline btn-success font-semibold"
                  title="Buy"
                  aria-label="Buy"
                  onClick={() => onAdminPositionOrder(pos, "buy")}
                >
                  B
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-square btn-outline btn-error font-semibold"
                  title="Sell"
                  aria-label="Sell"
                  onClick={() => onAdminPositionOrder(pos, "sell")}
                >
                  S
                </button>
              </>
            ) : null}
            {colSpanFlags.showAdminExitAction &&
            onAdminPositionOrder &&
            pos.quantity !== 0 ? (
              <>
                <button
                  type="button"
                  className="btn btn-xs btn-square btn-outline"
                  title="Increase position"
                  aria-label="Increase position"
                  onClick={() => onAdminPositionOrder(pos, "increase")}
                >
                  <Plus size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-square btn-outline"
                  title="Decrease position"
                  aria-label="Decrease position"
                  onClick={() => onAdminPositionOrder(pos, "decrease")}
                >
                  <Minus size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-square btn-outline btn-error"
                  title="Exit position"
                  aria-label="Exit position"
                  onClick={() => onAdminPositionOrder(pos, "exit")}
                >
                  <LogOut size={14} aria-hidden="true" />
                </button>
              </>
            ) : null}
          </div>
        </td>
      ) : null}
    </tr>
  );
}

export default function PositionsTable({
  positions,
  showAdminTradesAction = false,
  onAdminViewTrades,
  showAdminExitAction = false,
  onAdminPositionOrder,
  showGreeks = false,
  groupByExpiry = false,
  showPnl = true,
  variant = "default",
  emptyMessage = "No positions yet.",
  optionSide,
  onOptionSideChange,
  className = "",
}: PositionsTableProps) {
  const broker = variant === "broker";
  const showActions = showAdminTradesAction || showAdminExitAction;
  const [strikeSort, setStrikeSort] = useState<StrikeSort>("asc");
  const [collapsedByExpiry, setCollapsedByExpiry] = useState<Record<string, boolean>>(
    {}
  );
  const [depthTarget, setDepthTarget] = useState<{ symbol: string; exchange: string } | null>(
    null
  );

  const grouped = useMemo(
    () => (groupByExpiry ? groupPositionsByExpiry(positions, strikeSort) : null),
    [groupByExpiry, positions, strikeSort]
  );

  const colSpanFlags = {
    showStrike: groupByExpiry,
    showGreeks,
    showActions,
    showAdminTradesAction,
    showAdminExitAction,
    showPnl,
  };

  const columnCount =
    5 +
    (showPnl ? 3 : 0) +
    (colSpanFlags.showStrike ? 1 : 0) +
    (showGreeks ? 1 : 0) +
    (showActions ? 1 : 0);

  const openDepth = (pos: Position) => {
    setDepthTarget({
      symbol: pos.instrument,
      exchange: (pos.exchange || "").trim(),
    });
  };

  const toggleStrikeSort = () => {
    setStrikeSort((prev) => (prev === "asc" ? "desc" : "asc"));
  };

  const toggleExpiryGroup = (key: string) => {
    setCollapsedByExpiry((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const rows = grouped
    ? grouped.flatMap((group) => {
        const groupKey = group.key || "other";
        const collapsed = Boolean(collapsedByExpiry[groupKey]);
        const groupPnl = group.positions.reduce((sum, p) => sum + p.pnl, 0);
        const headerLabel = group.expiry
          ? formatExpiryLabel(group.expiry)
          : "Other";
        const Chevron = collapsed ? ChevronRight : ChevronDown;
        return [
          <tr key={`exp-${groupKey}`} className="bg-base-200/80 hover:bg-base-300/50">
            <th
              scope="colgroup"
              colSpan={columnCount}
              className="py-1.5 text-xs font-semibold normal-case tracking-normal text-base-content/80"
            >
              <button
                type="button"
                className="inline-flex w-full flex-wrap items-center gap-x-2 gap-y-0.5 text-left"
                onClick={() => toggleExpiryGroup(groupKey)}
                aria-expanded={!collapsed}
                aria-label={`${collapsed ? "Expand" : "Collapse"} ${headerLabel} positions`}
              >
                <Chevron className="size-3.5 shrink-0 text-base-content/50" aria-hidden="true" />
                <span>{headerLabel}</span>
                <span className="font-normal text-base-content/50">
                  {group.positions.length}{" "}
                  {group.positions.length === 1 ? "leg" : "legs"}
                </span>
                {showPnl ? (
                  <span className={`tabular-nums font-medium ${getPnLColor(groupPnl)}`}>
                    {formatMoneyIN(groupPnl)}
                  </span>
                ) : null}
              </button>
            </th>
          </tr>,
          ...(collapsed
            ? []
            : group.positions.map((pos) => (
                <PositionRow
                  key={pos.id || pos.instrument}
                  pos={pos}
                  broker={broker}
                  colSpanFlags={colSpanFlags}
                  onAdminViewTrades={onAdminViewTrades}
                  onAdminPositionOrder={onAdminPositionOrder}
                  onOpenDepth={openDepth}
                />
              ))),
        ];
      })
    : positions.map((pos) => (
        <PositionRow
          key={pos.id || pos.instrument}
          pos={pos}
          broker={broker}
          colSpanFlags={colSpanFlags}
          onAdminViewTrades={onAdminViewTrades}
          onAdminPositionOrder={onAdminPositionOrder}
          onOpenDepth={openDepth}
        />
      ));

  return (
    <>
    <div className={`overflow-x-auto ${className}`}>
      <table className={broker ? "table table-xs w-full text-[13px]" : "table w-full text-sm"}>
        <caption className="sr-only">
          {groupByExpiry ? "Open positions grouped by expiry" : "Open positions"}
        </caption>
        <thead>
          <tr className={broker ? "text-[11px] uppercase tracking-wide text-base-content/45" : "text-xs text-base-content/70 uppercase"}>
            <th scope="col">
              <span className="inline-flex items-center gap-2">
                Instrument
                {optionSide && onOptionSideChange ? (
                  <span className="join normal-case" role="group" aria-label="Filter by option type">
                    {(
                      [
                        ["all", "All"],
                        ["CE", "CE"],
                        ["PE", "PE"],
                      ] as const
                    ).map(([id, label]) => {
                      const selected = optionSide === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          className={`btn btn-xs join-item cursor-pointer font-semibold ${
                            selected ? "btn-primary" : "btn-ghost border border-base-300/70"
                          }`}
                          aria-pressed={selected}
                          onClick={() => onOptionSideChange(id)}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </span>
                ) : null}
              </span>
            </th>
            {groupByExpiry && (
              <th scope="col" aria-sort={strikeSort === "asc" ? "ascending" : "descending"}>
                <button
                  type="button"
                  className="inline-flex items-center gap-1 font-semibold uppercase"
                  onClick={toggleStrikeSort}
                  aria-label={`Sort by strike ${strikeSort === "asc" ? "descending" : "ascending"}`}
                  title={
                    strikeSort === "asc"
                      ? "Strike: low to high. Click to reverse."
                      : "Strike: high to low. Click to reverse."
                  }
                >
                  Strike
                  {strikeSort === "asc" ? (
                    <ArrowUp size={12} aria-hidden="true" />
                  ) : (
                    <ArrowDown size={12} aria-hidden="true" />
                  )}
                </button>
              </th>
            )}
            <th scope="col">{broker ? "Net qty" : "Qty(B/S)"}</th>
            <th scope="col">Buy Avg</th>
            <th scope="col">Sell Avg</th>
            <th scope="col">LTP</th>
            {showPnl ? (
              <>
                <th scope="col">Unrealised</th>
                <th scope="col">Realised</th>
                <th scope="col">PnL</th>
              </>
            ) : null}
            {showGreeks && <th scope="col">Greeks</th>}
            {showActions ? (
              <th scope="col" className="whitespace-nowrap">
                Actions
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {positions.length === 0 ? (
            <tr>
              <td colSpan={columnCount} className="py-6 text-center text-sm normal-case text-base-content/60">
                {emptyMessage}
              </td>
            </tr>
          ) : (
            rows
          )}
        </tbody>
      </table>
    </div>
    {depthTarget ? (
      <MarketDepthModal
        open
        onClose={() => setDepthTarget(null)}
        initialSymbol={depthTarget.symbol}
        initialExchange={depthTarget.exchange}
      />
    ) : null}
    </>
  );
}
