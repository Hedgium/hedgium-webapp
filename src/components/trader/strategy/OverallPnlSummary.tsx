"use client";

import { useCallback, useEffect, useState } from "react";
import { BarChart3 } from "lucide-react";
import { authFetch } from "@/utils/api";
import { formatMoneyIN } from "@/utils/formatNumber";

type OverallPnlResponse = {
  overall_pnl: number;
  strategy_count: number;
  trade_cycle_count: number;
};

function signedClass(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return "text-base-content/60";
  if (value > 0) return "text-success";
  if (value < 0) return "text-error";
  return "text-base-content/75";
}

export default function OverallPnlSummary({
  completed,
  refreshKey = 0,
}: {
  completed: string;
  refreshKey?: number;
}) {
  const [data, setData] = useState<OverallPnlResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchOverallPnl = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const search = new URLSearchParams();
      if (completed) search.set("completed", completed);
      const qs = search.toString();
      const res = await authFetch(qs ? `trader/overall-pnl/?${qs}` : "trader/overall-pnl/");
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      setData((await res.json()) as OverallPnlResponse);
    } catch (e) {
      console.error(e);
      setData(null);
      setError("Failed to load overall PnL");
    } finally {
      setLoading(false);
    }
  }, [completed]);

  useEffect(() => {
    void fetchOverallPnl();
  }, [fetchOverallPnl, refreshKey]);

  return (
    <div className="flex items-center gap-3 rounded-lg border border-base-300 bg-base-100 px-3 py-1.5">
      <BarChart3 className="h-4 w-4 shrink-0 text-primary" aria-hidden />
      <span className="shrink-0 text-xs font-medium text-base-content/50">Overall E2 PnL</span>
      {loading && !data ? (
        <span className="loading loading-spinner loading-xs text-primary" />
      ) : error ? (
        <span className="text-sm text-error">{error}</span>
      ) : (
        <>
          <span
            className={`text-base font-semibold tabular-nums ${signedClass(data?.overall_pnl)} ${
              loading ? "opacity-60" : ""
            }`}
          >
            {formatMoneyIN(data?.overall_pnl ?? 0)}
          </span>
          <span className="whitespace-nowrap text-[11px] text-base-content/50">
            {data?.strategy_count ?? 0} strategies · {data?.trade_cycle_count ?? 0} cycles
          </span>
        </>
      )}
    </div>
  );
}
