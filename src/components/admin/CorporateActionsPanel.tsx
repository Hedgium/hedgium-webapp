"use client";

import { authFetch } from "@/utils/api";
import useAlert from "@/hooks/useAlert";
import { RefreshCw, Search } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

type CorporateAction = {
  id: number;
  underlying_symbol: string;
  expiry: string;
  option_type: string;
  exchange: string;
  old_strike: number | string;
  new_strike: number | string;
  ex_date: string;
  purpose: string;
  factor: number | string | null;
  dividend_amount: number | string | null;
  applied_at: string | null;
  created_at: string;
  updated_at: string;
};

type SyncResponse = {
  status: string;
  parsed: number;
  created: number;
  applied: number;
  message: string;
};

function normalizeNext(next: string | null): string | null {
  if (!next) return null;
  return next.includes("api/") ? next.split("api/")[1] : next;
}

function formatWhen(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export default function CorporateActionsPanel() {
  const [rows, setRows] = useState<CorporateAction[]>([]);
  const [nextPage, setNextPage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  const alert = useAlert();
  const alertRef = useRef(alert);
  alertRef.current = alert;

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(searchQuery.trim()), 350);
    return () => clearTimeout(t);
  }, [searchQuery]);

  const fetchRows = useCallback(
    async (nextPageUrl?: string) => {
      setLoading(true);
      try {
        let endpoint: string;
        if (nextPageUrl) {
          if (/^https?:\/\//i.test(nextPageUrl)) {
            try {
              const parsed = new URL(nextPageUrl);
              const q = parsed.search ? parsed.search.slice(1) : "";
              endpoint = q
                ? `market/corporate-actions/?${q}`
                : "market/corporate-actions/";
            } catch {
              endpoint = "market/corporate-actions/";
            }
          } else {
            endpoint = nextPageUrl;
          }
        } else {
          const params = new URLSearchParams();
          params.set("page_size", "50");
          if (debouncedSearch) params.set("search", debouncedSearch);
          if (statusFilter) params.set("status", statusFilter);
          endpoint = `market/corporate-actions/?${params.toString()}`;
        }

        const res = await authFetch(endpoint);
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(
            (err as { detail?: string }).detail ||
              "Failed to fetch corporate actions"
          );
        }
        const data = await res.json();
        const resultRows = (data.results || []) as CorporateAction[];

        if (nextPageUrl) {
          setRows((prev) => [...prev, ...resultRows]);
        } else {
          setRows(resultRows);
        }
        setNextPage(normalizeNext(data.next as string | null));
      } catch (e) {
        console.error(e);
        alertRef.current.error(
          e instanceof Error ? e.message : "Failed to fetch corporate actions"
        );
      } finally {
        setLoading(false);
      }
    },
    [debouncedSearch, statusFilter]
  );

  useEffect(() => {
    void fetchRows();
  }, [fetchRows]);

  const handleSync = async () => {
    setSyncing(true);
    try {
      const res = await authFetch("market/corporate-actions/sync/", {
        method: "POST",
        body: "{}",
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(
          (err as { detail?: string }).detail || "Corporate action sync failed"
        );
      }
      const data = (await res.json()) as SyncResponse;
      if (data.status === "queued") {
        alert.success(
          data.message || "Corporate action sync queued. Refreshing shortly…"
        );
        window.setTimeout(() => {
          void fetchRows();
        }, 15_000);
      } else {
        alert.success(data.message || "Corporate action sync complete");
        await fetchRows();
      }
    } catch (e) {
      console.error(e);
      alert.error(
        e instanceof Error ? e.message : "Corporate action sync failed"
      );
    } finally {
      setSyncing(false);
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[12rem]">
          <div className="relative flex-1 min-w-[12rem] max-w-md">
            <Search className="absolute z-10 left-3 top-1/2 -translate-y-1/2 size-4 opacity-50" />
            <input
              type="search"
              placeholder="Search symbol or purpose..."
              aria-label="Search corporate actions"
              className="input input-bordered input-sm w-full pl-9"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          <select
            className="select select-bordered select-sm"
            aria-label="Filter by apply status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">All statuses</option>
            <option value="pending">Pending</option>
            <option value="applied">Applied</option>
          </select>
        </div>
        <button
          type="button"
          className="btn btn-outline btn-sm gap-2"
          onClick={() => void handleSync()}
          disabled={syncing}
        >
          {syncing ? (
            <span className="loading loading-spinner loading-xs" />
          ) : (
            <RefreshCw className="size-4" />
          )}
          Sync from NSE
        </button>
      </div>

      <div className="overflow-x-auto rounded-lg border border-base-300 bg-base-100">
        <table className="table table-sm">
          <thead>
            <tr className="bg-base-200">
              <th>Underlying</th>
              <th>Expiry</th>
              <th>Type</th>
              <th>Old → New</th>
              <th>Ex-date</th>
              <th>Status</th>
              <th>Purpose</th>
            </tr>
          </thead>
          <tbody>
            {loading && rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="text-center py-12 text-base-content/60">
                  Loading corporate actions...
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="text-center py-12 text-base-content/60">
                  No corporate actions recorded yet. Sync from NSE after instrument
                  master updates, or wait for the morning job.
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id} className="hover">
                  <td className="font-semibold">{r.underlying_symbol}</td>
                  <td className="font-mono text-xs">{r.expiry}</td>
                  <td>
                    <span className="badge badge-ghost badge-sm">
                      {r.option_type}
                    </span>
                  </td>
                  <td className="font-mono text-xs whitespace-nowrap">
                    {r.old_strike} → {r.new_strike}
                  </td>
                  <td className="font-mono text-xs">{r.ex_date}</td>
                  <td>
                    {r.applied_at ? (
                      <span
                        className="badge badge-success badge-sm"
                        title={formatWhen(r.applied_at)}
                      >
                        Applied
                      </span>
                    ) : (
                      <span className="badge badge-warning badge-sm">Pending</span>
                    )}
                  </td>
                  <td
                    className="max-w-[14rem] truncate text-xs text-base-content/70"
                    title={r.purpose || undefined}
                  >
                    {r.purpose || "—"}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {nextPage && (
        <div className="flex justify-center mt-4">
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => void fetchRows(nextPage)}
            disabled={loading}
          >
            Load more
          </button>
        </div>
      )}
    </>
  );
}
