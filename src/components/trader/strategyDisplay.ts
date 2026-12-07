import type { TraderStrategyRow } from "@/types/trader";

export const DEFAULT_ONE_DAY_VAR_PCT = 30;

export function toNum(v: number | string | null | undefined): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

export function pnlColor(val: number | null): string {
  if (val == null) return "";
  if (val > 0) return "text-emerald-600 dark:text-emerald-400";
  if (val < 0) return "text-red-600 dark:text-red-400";
  return "";
}

export function formatSnapshotAt(iso: string | null | undefined): string | null {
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

export function formatDeltaBandLakhs(
  min: number | string | null | undefined,
  max: number | string | null | undefined
): string {
  const lo = toNum(min);
  const hi = toNum(max);
  if (lo == null && hi == null) return "—";
  const fmt = (n: number) =>
    `${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}L`;
  if (lo != null && hi != null) return `${fmt(lo)} to ${fmt(hi)}`;
  if (lo != null) return `≥ ${fmt(lo)}`;
  return `≤ ${fmt(hi!)}`;
}

export function combinedAbsDelta(strategy: TraderStrategyRow): number | null {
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
}

export function formatGreek(v: number | string | null | undefined): string {
  const n = toNum(v);
  if (n == null) return "—";
  return n.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 4,
  });
}

export function formatSpotPrice(v: number | string): string {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return String(v);
  return n.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 4,
  });
}

export function formatSpotByUnderlying(
  spots: Record<string, number> | null | undefined
): string[] {
  if (!spots || typeof spots !== "object") return [];
  return Object.entries(spots)
    .filter(([sym]) => sym)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([sym, price]) => `${sym} ${formatSpotPrice(price)}`);
}

export function oneDayVarFromSpan(
  span: number | null,
  pct: number
): number | null {
  if (span == null) return null;
  return (span * pct) / 100;
}
