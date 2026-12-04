import React from "react";

/**
 * Loading placeholder for a trade-cycle book.
 * Live positions omit PnL. The trader strategy screen already has its own tabs,
 * so that view skips the inner tab bar.
 */
export default function TradeCycleDetailsModalSkeleton({
  showTabs = true,
  showPnl = false,
  rowsOnly = false,
}: {
  showTabs?: boolean;
  showPnl?: boolean;
  rowsOnly?: boolean;
}) {
  const columns = [
    "Instrument",
    "Strike",
    "Qty",
    "Buy",
    "Sell",
    "LTP",
    ...(showPnl ? ["Unr", "Rea", "PnL"] : []),
    "Greeks",
    "Act",
  ];

  const table = (
    <div className="overflow-hidden border border-base-300/80">
      <table className="table table-xs w-full">
        <thead>
          <tr>
            {columns.map((label) => (
              <th key={label}>
                <div className="h-3 w-10 rounded bg-base-300/80" />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[0, 1, 2, 3, 4].map((row) => (
            <tr key={row}>
              {columns.map((label) => (
                <td key={label}>
                  <div
                    className={`h-3.5 rounded bg-base-200 ${
                      label === "Instrument" ? "w-28" : label === "Act" ? "w-16" : "w-10"
                    }`}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  if (rowsOnly) {
    return (
      <div className="animate-pulse" aria-hidden>
        {table}
      </div>
    );
  }

  return (
    <div className="animate-pulse space-y-3" aria-hidden>
      {showTabs ? (
        <div className="flex w-full gap-1 rounded-xl border border-base-300/70 bg-base-200/50 p-1">
          {[0, 1, 2].map((tab) => (
            <div
              key={tab}
              className={`flex min-h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-lg px-2 ${
                tab === 0 ? "bg-base-100 ring-1 ring-base-300/60" : ""
              }`}
            >
              <div className="size-4 shrink-0 rounded bg-base-300/80" />
              <div className="h-3.5 w-24 rounded bg-base-300/80" />
            </div>
          ))}
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-2 border-b border-base-300/70 pb-2">
        <div className="h-3.5 w-28 rounded bg-base-300/70" />
        <div className="flex items-center gap-1">
          <div className="h-6 w-24 rounded bg-base-300/70" />
          <div className="h-8 w-16 rounded bg-base-300/70" />
          <div className="size-8 rounded bg-base-300/70" />
        </div>
      </div>

      {table}
    </div>
  );
}
