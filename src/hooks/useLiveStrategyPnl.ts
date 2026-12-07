import { useEffect, useMemo, useRef, useState } from "react";
import { useAuthStore } from "@/store/authStore";
import { backendWsAuthority } from "@/lib/backendHost";
import type { LivePnlMessage, LivePnlRow } from "@/types/trader";

/**
 * Subscribe to server-computed live master-cycle PnL for the given strategy IDs.
 * Falls back to an empty map when disconnected so the UI can show the snapshot.
 */
export function useLiveStrategyPnl(strategyIds: number[]) {
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const strategyIdsRef = useRef<number[]>(strategyIds);
  const { accessToken } = useAuthStore();
  const [liveByStrategy, setLiveByStrategy] = useState<Record<number, LivePnlRow>>(
    {}
  );
  const [isConnected, setIsConnected] = useState(false);

  const idsKey = useMemo(
    () =>
      Array.from(new Set(strategyIds.filter((id) => Number.isFinite(id) && id > 0)))
        .sort((a, b) => a - b)
        .join(","),
    [strategyIds]
  );

  useEffect(() => {
    strategyIdsRef.current = idsKey
      ? idsKey.split(",").map((part) => Number(part))
      : [];
  }, [idsKey]);

  useEffect(() => {
    if (!accessToken) return;

    let shouldReconnect = true;

    const sendWatch = (ws: WebSocket) => {
      ws.send(
        JSON.stringify({
          action: "watch",
          strategy_ids: strategyIdsRef.current,
        })
      );
    };

    const connect = () => {
      const protocol = window.location.protocol === "https:" ? "wss" : "ws";
      const wsUrl = `${protocol}://${backendWsAuthority()}/ws/trader/live-pnl/?token=${accessToken}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      // A replaced socket (StrictMode remount, reconnect) must not touch shared state.
      const isCurrent = () => wsRef.current === ws;

      ws.onopen = () => {
        if (!isCurrent()) return;
        setIsConnected(true);
        reconnectAttemptsRef.current = 0;
        sendWatch(ws);
      };

      ws.onmessage = (event) => {
        if (!isCurrent()) return;
        try {
          const data = JSON.parse(event.data) as LivePnlMessage;
          if (data?.type !== "live_pnl" || !Array.isArray(data.rows)) return;
          setLiveByStrategy((prev) => {
            const next = { ...prev };
            for (const row of data.rows) {
              if (!row || typeof row.strategy_id !== "number") continue;
              next[row.strategy_id] = row;
            }
            return next;
          });
        } catch (e) {
          console.error("Live PnL parse error", e);
        }
      };

      ws.onerror = () => {
        if (!isCurrent()) return;
        setIsConnected(false);
      };

      ws.onclose = () => {
        if (!isCurrent()) return;
        setIsConnected(false);
        wsRef.current = null;
        setLiveByStrategy({});

        if (shouldReconnect) {
          const delay = Math.min(
            1000 * Math.pow(2, reconnectAttemptsRef.current),
            30000
          );
          reconnectAttemptsRef.current += 1;
          reconnectTimeoutRef.current = setTimeout(() => {
            connect();
          }, delay);
        }
      };
    };

    connect();

    return () => {
      shouldReconnect = false;
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
      }
      const ws = wsRef.current;
      wsRef.current = null;
      ws?.close();
    };
  }, [accessToken]);

  // Re-watch when the visible strategy ID set changes, without reconnecting.
  useEffect(() => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    ws.send(
      JSON.stringify({
        action: "watch",
        strategy_ids: strategyIdsRef.current,
      })
    );
  }, [idsKey]);

  return {
    liveByStrategy,
    isConnected,
  };
}
