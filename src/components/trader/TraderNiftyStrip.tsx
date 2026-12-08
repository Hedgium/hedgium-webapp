"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAuthStore } from "@/store/authStore";
import { backendWsAuthority } from "@/lib/backendHost";
import { useVisibilityAwareInterval } from "@/hooks/useVisibilityAwareInterval";
import { authFetch } from "@/utils/api";

const NIFTY = { name: "NIFTY", token: 256265 };
const POLLING_INTERVAL_MS = 5_000;

type QuotePayload = {
  last_price?: number;
  ltp?: number;
  ohlc?: { close?: number };
  close?: number;
  previous_close?: number;
  instrument_token?: number;
};

type NiftyMessage = {
  type?: string;
  last_price?: number;
  close?: number | null;
};

export default function TraderNiftyStrip() {
  const { accessToken } = useAuthStore();
  const [price, setPrice] = useState<number | null>(null);
  const [changePercent, setChangePercent] = useState<number | null>(null);
  const [socketLive, setSocketLive] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);

  const applyQuote = useCallback((value: number, prevClose: number | null | undefined) => {
    setPrice(value);
    if (typeof prevClose === "number" && prevClose !== 0) {
      setChangePercent(((value - prevClose) / prevClose) * 100);
    }
  }, []);

  const fetchFromApi = useCallback(async () => {
    try {
      const res = await authFetch(
        "market/quotes/",
        {},
        { instruments: String(NIFTY.token) }
      );
      if (!res.ok) return;
      const payload = await res.json();
      const quoteMap = (payload?.data ?? {}) as Record<string, QuotePayload>;
      const quote =
        quoteMap[String(NIFTY.token)] ??
        Object.values(quoteMap).find((q) => q?.instrument_token === NIFTY.token);
      const value = quote?.last_price ?? quote?.ltp;
      if (typeof value !== "number") return;
      const prevClose = quote?.ohlc?.close ?? quote?.close ?? quote?.previous_close;
      applyQuote(value, prevClose);
    } catch (error) {
      console.error("NIFTY quote fetch failed:", error);
    }
  }, [applyQuote]);

  useVisibilityAwareInterval(fetchFromApi, POLLING_INTERVAL_MS, {
    enabled: !socketLive,
    runImmediately: true,
  });

  useEffect(() => {
    if (!accessToken) return;

    let shouldReconnect = true;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;

    const connect = () => {
      const protocol = window.location.protocol === "https:" ? "wss" : "ws";
      const wsUrl = `${protocol}://${backendWsAuthority()}/ws/trader/nifty/?token=${accessToken}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;
      const isCurrent = () => wsRef.current === ws;

      ws.onopen = () => {
        if (!isCurrent()) return;
        attempts = 0;
      };

      ws.onmessage = (event) => {
        if (!isCurrent()) return;
        try {
          const data = JSON.parse(event.data) as NiftyMessage;
          if (data?.type !== "nifty" || typeof data.last_price !== "number") return;
          setSocketLive(true);
          applyQuote(data.last_price, data.close);
        } catch (error) {
          console.error("NIFTY spot parse error", error);
        }
      };

      ws.onerror = () => {
        if (!isCurrent()) return;
        setSocketLive(false);
      };

      ws.onclose = () => {
        if (!isCurrent()) return;
        setSocketLive(false);
        wsRef.current = null;
        if (!shouldReconnect) return;
        const delay = Math.min(1000 * 2 ** attempts, 30000);
        attempts += 1;
        reconnectTimer = setTimeout(connect, delay);
      };
    };

    connect();

    return () => {
      shouldReconnect = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      const ws = wsRef.current;
      wsRef.current = null;
      ws?.close();
    };
  }, [accessToken, applyQuote]);

  const up = (changePercent ?? 0) >= 0;
  const priceText =
    price != null
      ? price.toLocaleString("en-IN", {
          minimumFractionDigits: 1,
          maximumFractionDigits: 1,
        })
      : "—";
  const pctText =
    changePercent != null
      ? `${changePercent >= 0 ? "+" : ""}${changePercent.toFixed(2)}%`
      : "—";

  return (
    <div
      className="flex h-10 items-center gap-3 px-4 text-sm tabular-nums"
      aria-label="NIFTY index"
    >
      <span className="font-semibold tracking-wide text-base-content/80">
        {NIFTY.name}
      </span>
      <span className="font-semibold text-base-content">{priceText}</span>
      <span className={`font-medium ${up ? "text-success" : "text-error"}`}>
        {pctText}
      </span>
    </div>
  );
}
