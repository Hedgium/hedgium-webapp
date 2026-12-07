"use client";

import { useCallback, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { Info } from "lucide-react";
import { formatLakhsIN } from "@/utils/formatNumber";
import type { TraderPremiumNotional, TraderStrategyRow } from "@/types/trader";
import {
  formatGreek,
  formatSpotPrice,
  oneDayVarFromSpan,
  pnlColor,
  toNum,
} from "../strategyDisplay";

function stopRowClick(event: MouseEvent) {
  event.stopPropagation();
}

function placePopover(el: HTMLElement, width: number, height?: number) {
  const r = el.getBoundingClientRect();
  const left = Math.min(Math.max(8, r.right - width), window.innerWidth - width - 8);
  const below = r.bottom + 4;
  const top =
    height != null && below + height > window.innerHeight - 8
      ? Math.max(8, r.top - height - 4)
      : below;
  return { top, left };
}

function PremiumSplitCell({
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
}) {
  return (
    <td
      className={`bg-base-100 py-0.5 text-right align-top leading-tight ${
        emphasize ? "font-medium" : ""
      }`}
    >
      <div
        className={`block w-full px-1 font-semibold ${
          net > 0 ? "bg-emerald-500/15" : net < 0 ? "bg-red-500/15" : "bg-base-content/10"
        } ${pnlColor(net)}`}
      >
        {formatLakhsIN(net)}
      </div>
      <div className={`text-[9px] font-normal ${last ? "" : "pr-1"} ${pnlColor(buy ?? null)}`}>
        <span className="text-base-content/40">B </span>
        {formatLakhsIN(buy)}
      </div>
      <div className={`text-[9px] font-normal ${last ? "" : "pr-1"} ${pnlColor(short ?? null)}`}>
        <span className="text-base-content/40">S </span>
        {formatLakhsIN(short)}
      </div>
    </td>
  );
}

function formatExpiryLabel(iso: string) {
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

export function PremiumNotionalInfo({
  row,
  loading,
}: {
  row?: TraderPremiumNotional;
  loading: boolean;
}) {
  const hasData = Boolean(row && row.by_expiry.length > 0);
  const btnRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  const show = useCallback(() => {
    if (!hasData || !row) return;
    const el = btnRef.current;
    if (!el) return;
    const height = 88 + (row.by_expiry.length + 1) * 52;
    setPos(placePopover(el, 448, height));
    setOpen(true);
  }, [hasData, row]);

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
          loading && !row
            ? "Loading premium / notional…"
            : hasData
              ? "Premium & notional by expiry, buy and short"
              : "No premium / notional data"
        }
        onMouseEnter={show}
        onMouseLeave={() => setOpen(false)}
        onFocus={show}
        onBlur={() => setOpen(false)}
        onClick={stopRowClick}
      >
        {loading && !row ? (
          <span className="loading loading-spinner loading-xs" />
        ) : (
          <Info className="size-3.5" />
        )}
      </button>
      {open && hasData && row && pos
        ? createPortal(
            <div
              className="pointer-events-none fixed z-[100] w-[28rem] rounded-lg border border-base-300 bg-base-100 p-2 text-left shadow-xl"
              style={{ top: pos.top, left: pos.left }}
              role="tooltip"
            >
              <div className="mb-1.5 text-[10px] font-medium leading-snug text-base-content/60">
                Net, then B (long) and S (short). Premium = qty×LTP, notional = qty×spot.
              </div>
              <table className="w-full bg-base-100 text-[11px] tabular-nums leading-tight">
                <thead>
                  <tr className="bg-base-100 text-left text-base-content/50">
                    <th className="bg-base-100 pb-0.5 pr-1 font-medium">Exp</th>
                    <th className="bg-base-100 pb-0.5 pr-1 text-right font-medium">CE Prem</th>
                    <th className="bg-base-100 pb-0.5 pr-1 text-right font-medium">PE Prem</th>
                    <th className="bg-base-100 pb-0.5 pr-1 text-right font-medium">CE Not</th>
                    <th className="bg-base-100 pb-0.5 text-right font-medium">PE Not</th>
                  </tr>
                </thead>
                <tbody className="bg-base-100">
                  {row.by_expiry.map((exp) => (
                    <tr key={exp.expiry} className="border-t border-base-300/40 bg-base-100">
                      <td className="whitespace-nowrap bg-base-100 py-0.5 pr-1 align-top text-base-content/70">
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
                    <td className="whitespace-nowrap bg-base-100 py-0.5 pr-1 align-top font-medium text-base-content/70">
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
          )
        : null}
    </>
  );
}

export function AbsoluteDeltaInfo({ strategy }: { strategy: TraderStrategyRow }) {
  const deltas = strategy.greek_delta_by_underlying;
  const spots = strategy.greek_spot_by_underlying;
  const symbols = Array.from(
    new Set([...Object.keys(deltas || {}), ...Object.keys(spots || {})])
  )
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
  const rows = symbols.map((sym) => {
    const delta = toNum(deltas?.[sym] ?? null);
    const spot = toNum(spots?.[sym] ?? null);
    const abs = delta != null && spot != null && spot > 0 ? delta * spot : null;
    return { sym, delta, spot, abs };
  });
  const hasData = rows.some((r) => r.delta != null || r.spot != null);
  const combinedAbs = rows.reduce((sum, r) => (r.abs != null ? sum + r.abs : sum), 0);
  const hasCombined = rows.some((r) => r.abs != null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  const show = useCallback(() => {
    if (!hasData) return;
    const el = btnRef.current;
    if (!el) return;
    setPos(placePopover(el, 320));
    setOpen(true);
  }, [hasData]);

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
        onMouseLeave={() => setOpen(false)}
        onFocus={show}
        onBlur={() => setOpen(false)}
        onClick={stopRowClick}
      >
        <Info className="size-3.5" />
      </button>
      {open && hasData && pos
        ? createPortal(
            <div
              className="pointer-events-none fixed z-[100] w-[20rem] rounded-lg border border-base-300 bg-base-100 p-2 text-left shadow-xl"
              style={{ top: pos.top, left: pos.left }}
              role="tooltip"
            >
              <div className="mb-1.5 text-[10px] font-medium text-base-content/60">
                Absolute delta = Δ × spot (lakhs)
              </div>
              <table className="w-full bg-base-100 text-[11px] tabular-nums leading-tight">
                <thead>
                  <tr className="bg-base-100 text-left text-base-content/50">
                    <th className="bg-base-100 pb-0.5 pr-1 font-medium">Und</th>
                    <th className="bg-base-100 pb-0.5 pr-1 text-right font-medium">Δ</th>
                    <th className="bg-base-100 pb-0.5 pr-1 text-right font-medium">Spot</th>
                    <th className="bg-base-100 pb-0.5 text-right font-medium">Abs Δ</th>
                  </tr>
                </thead>
                <tbody className="bg-base-100">
                  {rows.map((r) => (
                    <tr key={r.sym} className="border-t border-base-300/40 bg-base-100">
                      <td className="whitespace-nowrap bg-base-100 py-0.5 pr-1 text-base-content/70">
                        {r.sym}
                      </td>
                      <td className={`bg-base-100 py-0.5 pr-1 text-right ${pnlColor(r.delta)}`}>
                        {r.delta != null ? formatGreek(r.delta) : "—"}
                      </td>
                      <td className="bg-base-100 py-0.5 pr-1 text-right text-base-content/70">
                        {r.spot != null ? formatSpotPrice(r.spot) : "—"}
                      </td>
                      <td className={`bg-base-100 py-0.5 text-right ${pnlColor(r.abs)}`}>
                        {r.abs != null ? formatLakhsIN(r.abs) : "—"}
                      </td>
                    </tr>
                  ))}
                  {hasCombined ? (
                    <tr className="border-t border-base-300 bg-base-100 font-medium">
                      <td className="whitespace-nowrap bg-base-100 py-0.5 pr-1 text-base-content/70">
                        Combined
                      </td>
                      <td className="bg-base-100 py-0.5 pr-1 text-right text-base-content/50">—</td>
                      <td className="bg-base-100 py-0.5 pr-1 text-right text-base-content/50">—</td>
                      <td className={`bg-base-100 py-0.5 text-right ${pnlColor(combinedAbs)}`}>
                        {formatLakhsIN(combinedAbs)}
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>,
            document.body
          )
        : null}
    </>
  );
}

export function MarginUtilisedInfo({
  strategy,
  varPct,
}: {
  strategy: TraderStrategyRow;
  varPct: number;
}) {
  const span = toNum(strategy.margin_span);
  const exposure = toNum(strategy.margin_exposure);
  const premium = toNum(strategy.margin_premium);
  const total = toNum(strategy.margin_total);
  const blocked = toNum(strategy.margin_blocked);
  const oneDayVar = oneDayVarFromSpan(span, varPct);
  const hasData = strategy.margin_updated_at != null;
  const btnRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  const show = useCallback(() => {
    if (!hasData) return;
    const el = btnRef.current;
    if (!el) return;
    setPos(placePopover(el, 240));
    setOpen(true);
  }, [hasData]);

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
        onMouseLeave={() => setOpen(false)}
        onFocus={show}
        onBlur={() => setOpen(false)}
        onClick={stopRowClick}
      >
        <Info className="size-3.5" />
      </button>
      {open && hasData && pos
        ? createPortal(
            <div
              className="pointer-events-none fixed z-[100] w-[15rem] rounded-lg border border-base-300 bg-base-100 p-2 text-left shadow-xl"
              style={{ top: pos.top, left: pos.left }}
              role="tooltip"
            >
              <div className="mb-1.5 text-[10px] font-medium text-base-content/60">
                Master book · Kite SPAN calculator
              </div>
              <table className="w-full bg-base-100 text-[11px] tabular-nums leading-tight">
                <tbody className="bg-base-100">
                  <tr className="bg-base-100">
                    <td className="py-0.5 pr-2 text-base-content/70">SPAN</td>
                    <td className="py-0.5 text-right">
                      {span != null ? formatLakhsIN(span) : "—"}
                    </td>
                  </tr>
                  <tr className="border-t border-base-300/40 bg-base-100">
                    <td className="py-0.5 pr-2 text-base-content/70">Exposure</td>
                    <td className="py-0.5 text-right">
                      {exposure != null ? formatLakhsIN(exposure) : "—"}
                    </td>
                  </tr>
                  <tr className="border-t border-base-300/40 bg-base-100">
                    <td className="py-0.5 pr-2 text-base-content/70">Premium</td>
                    <td className={`py-0.5 text-right ${pnlColor(premium)}`}>
                      {premium != null ? formatLakhsIN(premium) : "—"}
                    </td>
                  </tr>
                  <tr className="border-t border-base-300 bg-base-100 font-medium">
                    <td className="py-0.5 pr-2 text-base-content/70">Blocked</td>
                    <td className="py-0.5 text-right">
                      {blocked != null ? formatLakhsIN(blocked) : "—"}
                    </td>
                  </tr>
                  <tr className="border-t border-base-300/40 bg-base-100">
                    <td className="py-0.5 pr-2 text-base-content/70">1D VaR ({varPct}% SPAN)</td>
                    <td className="py-0.5 text-right">
                      {oneDayVar != null ? formatLakhsIN(oneDayVar) : "—"}
                    </td>
                  </tr>
                  <tr className="border-t border-base-300/40 bg-base-100">
                    <td className="py-0.5 pr-2 text-base-content/70">Kite total</td>
                    <td className="py-0.5 text-right">
                      {total != null ? formatLakhsIN(total) : "—"}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>,
            document.body
          )
        : null}
    </>
  );
}
