"use client";

import React, { useState, useEffect, useCallback } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { authFetch } from "@/utils/api";
import { formatMoneyIN } from "@/utils/formatNumber";
import {
  placeOrder as adminPlaceOrder,
  placeTestOrder as adminPlaceTestOrder,
  modifyOrder as adminModifyOrder,
  cancelOrder as adminCancelOrder,
} from "@/services/liveTradingActions";
import {
  traderCancelOrder,
  traderModifyOrder,
  traderPlaceOrder,
  traderPlaceTestOrder,
} from "@/services/trader";
import useAlert from "@/hooks/useAlert";
import type { LucideIcon } from "lucide-react";
import {
  ArrowLeft,
  RefreshCw,
  Plus,
  Edit2,
  X,
  LogOut,
  TrendingUp,
  TrendingDown,
  Wallet,
  Briefcase,
  ClipboardList,
  ArrowRightLeft,
  BarChart3,
  PieChart,
  Radio,
  History,
} from "lucide-react";
import Link from "next/link";
import { Profile } from "@/types/profile";
import { LiveHolding, LivePosition } from "@/types/positions";
import { useAuthStore } from "@/store/authStore";

const MarketDepthModal = dynamic(() => import("@/components/market/MarketDepthModal"), {
  ssr: false,
});
const Engine1ExecuteModal = dynamic(
  () => import("@/components/trader/engine1/Engine1ExecuteModal"),
  { ssr: false }
);
const OrderHistoryModal = dynamic(
  () => import("@/components/trader/profiles/OrderHistoryModal"),
  { ssr: false }
);
const ManualMutualFundLotsPanel = dynamic(
  () => import("@/components/trader/profiles/ManualMutualFundLotsPanel"),
  { ssr: false }
);

function formatDateTimeCell(value: string | Date | null | undefined): string {
  if (value == null || value === "") return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function liveApiError(data: unknown, fallback: string): string {
  if (!data || typeof data !== "object") return fallback;
  const payload = data as Record<string, unknown>;
  for (const key of ["message", "error_message", "detail"]) {
    const value = payload[key];
    if (typeof value !== "string") continue;
    const text = value.trim();
    if (text && text.toLowerCase() !== "success" && text.toLowerCase() !== "ok") {
      return text;
    }
  }
  return fallback;
}

interface LiveOrder {
  order_id: string;
  exchange_order_id?: string;
  status: string;
  order_timestamp?: string;
  exchange: string;
  tradingsymbol: string;
  instrument_token?: number;
  order_type: string;
  transaction_type: string;
  product: string;
  quantity: number;
  price: number;
  trigger_price?: number;
  filled_quantity: number;
  pending_quantity: number;
  average_price?: number;
}

/** Broker trade book row (normalized across integrations). */
interface LiveTrade {
  trade_id?: string;
  order_id?: string;
  exchange_order_id?: string;
  exchange?: string;
  tradingsymbol?: string;
  instrument_token?: number;
  product?: string;
  average_price?: number;
  quantity?: number;
  transaction_type?: string;
  fill_timestamp?: string;
  order_timestamp?: string;
  exchange_timestamp?: string;
}

type LivePanelTab = "positions" | "holdings" | "orders" | "trades";

const LIVE_TAB_CONFIG: {
  id: LivePanelTab;
  label: string;
  shortLabel: string;
  icon: LucideIcon;
}[] = [
  { id: "positions", label: "Positions", shortLabel: "Pos", icon: Wallet },
  { id: "holdings", label: "Holdings", shortLabel: "Hold", icon: Briefcase },
  { id: "orders", label: "Orders", shortLabel: "Ord", icon: ClipboardList },
  { id: "trades", label: "Trades", shortLabel: "Trd", icon: ArrowRightLeft },
];

interface OrderFormData {
  exchange: string;
  tradingsymbol: string;
  transaction_type: string;
  quantity: string;
  order_type: string;
  product: string;
  price: string;
}

interface ModifyOrderFormData {
  quantity: string;
  price: string;
  tradingsymbol: string;
  exchange: string;
}

export type ProfileLiveTradingPanelVariant = "page" | "embedded";
export type ProfileLiveApiScope = "admin" | "trader";

export interface ProfileLiveTradingPanelProps {
  profileId: string;
  variant: ProfileLiveTradingPanelVariant;
  /** Defaults to admin staff paths. Trader terminal uses trader-scoped APIs. */
  apiScope?: ProfileLiveApiScope;
}

export default function ProfileLiveTradingPanel({
  profileId,
  variant,
  apiScope = "admin",
}: ProfileLiveTradingPanelProps) {
  const router = useRouter();
  const alert = useAlert();
  const isSuperuser = Boolean(useAuthStore((s) => s.user?.is_superuser));
  const isTraderScope = apiScope === "trader";
  // Holdings + Engine 1 stay superuser-only (same as staff; traders do not get them).
  const canViewHoldings = isSuperuser;
  const canPlaceOrder = isTraderScope || isSuperuser;
  const canUseEngine1 = isSuperuser;
  const placeOrder = isTraderScope ? traderPlaceOrder : adminPlaceOrder;
  const placeTestOrder = isTraderScope ? traderPlaceTestOrder : adminPlaceTestOrder;
  const modifyOrder = isTraderScope ? traderModifyOrder : adminModifyOrder;
  const cancelOrder = isTraderScope ? traderCancelOrder : adminCancelOrder;
  const paths = React.useMemo(
    () =>
      isTraderScope
        ? {
            profile: `trader/profiles/${profileId}/`,
            positions: `trader/profiles/${profileId}/live/positions/`,
            orders: `trader/profiles/${profileId}/live/orders/`,
            holdings: `trader/profiles/${profileId}/live/holdings/`,
            trades: `trader/profiles/${profileId}/live/trades/`,
            refreshMargin: `trader/profiles/${profileId}/refresh-margin/`,
          }
        : {
            profile: `profiles/${profileId}/`,
            positions: `positions/live/positions/${profileId}/`,
            orders: `orders/live/orders/${profileId}/`,
            holdings: `positions/live/holdings/${profileId}/`,
            trades: `orders/live/trades/${profileId}/`,
            refreshMargin: `profiles/refresh-margin/${profileId}/`,
          },
    [isTraderScope, profileId]
  );
  const liveTabs = canViewHoldings
    ? LIVE_TAB_CONFIG
    : LIVE_TAB_CONFIG.filter((tab) => tab.id !== "holdings");

  const [activeTab, setActiveTab] = useState<LivePanelTab>("positions");
  const [positions, setPositions] = useState<LivePosition[]>([]);
  const [holdings, setHoldings] = useState<LiveHolding[]>([]);
  const [orders, setOrders] = useState<LiveOrder[]>([]);
  const [trades, setTrades] = useState<LiveTrade[]>([]);
  const [loadingPositions, setLoadingPositions] = useState(false);
  const [loadingHoldings, setLoadingHoldings] = useState(false);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [loadingTrades, setLoadingTrades] = useState(false);
  const [refreshingMargin, setRefreshingMargin] = useState(false);
  /** When live positions were last fetched (shown when broker does not send per-row time). */
  const [positionsFetchedAt, setPositionsFetchedAt] = useState<string | null>(null);
  /** When live holdings were last fetched (fallback when row has no timestamp). */
  const [holdingsFetchedAt, setHoldingsFetchedAt] = useState<string | null>(null);
  /** When live orders were last fetched (fallback when order has no timestamp). */
  const [ordersFetchedAt, setOrdersFetchedAt] = useState<string | null>(null);
  /** When live trades were last fetched (fallback when trade has no fill time). */
  const [tradesFetchedAt, setTradesFetchedAt] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const canManageManualMutualFunds =
    canViewHoldings &&
    Boolean(profile?.broker_name) &&
    profile?.broker_name !== "KOTAKNEO";

  const [showPlaceOrderForm, setShowPlaceOrderForm] = useState(false);
  const [showMutualFundModal, setShowMutualFundModal] = useState(false);
  const [showEngine1Modal, setShowEngine1Modal] = useState(false);
  const [showDepthModal, setShowDepthModal] = useState(false);
  const [depthSymbol, setDepthSymbol] = useState("");
  const [depthExchange, setDepthExchange] = useState("");
  const [showModifyOrderForm, setShowModifyOrderForm] = useState(false);
  const [showExitPositionForm, setShowExitPositionForm] = useState(false);
  const [showOrderHistoryModal, setShowOrderHistoryModal] = useState(false);
  const [selectedOrder, setSelectedOrder] = useState<LiveOrder | null>(null);
  const [historyOrder, setHistoryOrder] = useState<LiveOrder | null>(null);
  const [selectedPosition, setSelectedPosition] = useState<LivePosition | null>(null);
  const [placingKind, setPlacingKind] = useState<"place" | "test" | null>(null);
  const [modifyingOrder, setModifyingOrder] = useState(false);
  const [exitingPosition, setExitingPosition] = useState(false);
  const [exitQuantity, setExitQuantity] = useState<string>("");

  const [orderForm, setOrderForm] = useState<OrderFormData>({
    exchange: "NSE",
    tradingsymbol: "",
    transaction_type: "BUY",
    quantity: "1",
    order_type: "LIMIT",
    product: "CNC",
    price: "",
  });

  const [modifyForm, setModifyForm] = useState<ModifyOrderFormData>({
    quantity: "",
    price: "",
    tradingsymbol: "",
    exchange: "",
  });

  const fetchProfile = useCallback(async () => {
    try {
      const response = await authFetch(paths.profile);
      const data = await response.json();
      if (isTraderScope && data && !data.user) {
        setProfile({
          ...data,
          user: {
            id: data.user_id,
            username: data.username,
            first_name: data.first_name,
            last_name: data.last_name,
          },
          margin_equity: data.margin_equity ?? 0,
          broker_name: data.broker_name ?? "",
        } as Profile);
      } else {
        setProfile(data);
      }
    } catch (error) {
      console.error("Error fetching profile:", error);
    }
  }, [paths.profile, isTraderScope]);

  const fetchPositions = useCallback(async () => {
    setLoadingPositions(true);
    try {
      const response = await authFetch(paths.positions);
      const data = await response.json();

      if (data.status === "success") {
        setPositions(data.data?.net || []);
        setPositionsFetchedAt(new Date().toISOString());
      } else {
        alert.error(liveApiError(data, "Failed to fetch live positions"));
      }
    } catch (error) {
      console.error("Error fetching live positions:", error);
      alert.error(liveApiError(error, "Error fetching live positions"));
    } finally {
      setLoadingPositions(false);
    }
  }, [paths.positions]);

  const fetchOrders = useCallback(async () => {
    setLoadingOrders(true);
    try {
      const response = await authFetch(paths.orders);
      const data = await response.json();

      if (data.status === "success") {
        setOrders(data.data || []);
        setOrdersFetchedAt(new Date().toISOString());
      } else {
        alert.error(liveApiError(data, "Failed to fetch live orders"));
      }
    } catch (error) {
      console.error("Error fetching live orders:", error);
      alert.error(liveApiError(error, "Error fetching live orders"));
    } finally {
      setLoadingOrders(false);
    }
  }, [paths.orders]);

  const fetchHoldings = useCallback(async () => {
    if (!canViewHoldings) {
      setHoldings([]);
      setHoldingsFetchedAt(null);
      return;
    }
    setLoadingHoldings(true);
    try {
      const response = await authFetch(paths.holdings);
      const data = await response.json();

      if (data.status === "success") {
        setHoldings(Array.isArray(data.data) ? data.data : []);
        setHoldingsFetchedAt(new Date().toISOString());
      } else {
        alert.error(liveApiError(data, "Failed to fetch live holdings"));
      }
    } catch (error) {
      console.error("Error fetching live holdings:", error);
      alert.error(liveApiError(error, "Error fetching live holdings"));
    } finally {
      setLoadingHoldings(false);
    }
    // alert is stable enough for calls; omit from deps (same pattern as other fetches).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canViewHoldings, paths.holdings]);

  const refreshMarginForProfile = useCallback(async () => {
    setRefreshingMargin(true);
    try {
      const response = await authFetch(paths.refreshMargin);
      const data = await response.json();
      if (!response.ok) {
        alert.error(liveApiError(data, "Failed to refresh margin"));
        return;
      }
      setProfile((prev) => (prev ? { ...prev, ...data } : data));
    } catch (error) {
      console.error("Error refreshing margin:", error);
      alert.error("Error refreshing margin");
    } finally {
      setRefreshingMargin(false);
    }
  }, [paths.refreshMargin]);

  const fetchTrades = useCallback(async () => {
    setLoadingTrades(true);
    try {
      const response = await authFetch(paths.trades);
      const data = await response.json();

      if (data.status === "success") {
        setTrades(Array.isArray(data.data) ? data.data : []);
        setTradesFetchedAt(new Date().toISOString());
      } else {
        alert.error(liveApiError(data, "Failed to fetch live trades"));
      }
    } catch (error) {
      console.error("Error fetching live trades:", error);
      alert.error(liveApiError(error, "Error fetching live trades"));
    } finally {
      setLoadingTrades(false);
    }
  }, [paths.trades]);

  useEffect(() => {
    if (!canViewHoldings && activeTab === "holdings") {
      setActiveTab("positions");
    }
  }, [activeTab, canViewHoldings]);

  useEffect(() => {
    if (!canPlaceOrder) {
      setShowPlaceOrderForm(false);
    }
    if (!canUseEngine1) {
      setShowEngine1Modal(false);
    }
  }, [canPlaceOrder, canUseEngine1]);

  // Fetch once per profile — do not depend on callback identities (avoids request loops).
  useEffect(() => {
    void fetchProfile();
    void fetchPositions();
    void fetchHoldings();
    void fetchOrders();
    void fetchTrades();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileId, canViewHoldings]);

  const submitPlaceOrder = async (kind: "place" | "test") => {
    if (!canPlaceOrder) {
      alert.error("Superuser access required to place orders");
      return;
    }
    const parsedQuantity = parseInt(orderForm.quantity, 10);
    if (!Number.isFinite(parsedQuantity) || parsedQuantity < 1) {
      alert.error("Quantity must be at least 1");
      return;
    }

    let parsedPrice = 0;
    if (orderForm.order_type !== "MARKET") {
      parsedPrice = parseFloat(orderForm.price);
      if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
        alert.error("Price must be greater than 0 for a LIMIT order");
        return;
      }
    }

    const payload = {
      exchange: orderForm.exchange,
      tradingsymbol: orderForm.tradingsymbol.trim(),
      transaction_type: orderForm.transaction_type,
      quantity: parsedQuantity,
      order_type: orderForm.order_type,
      product: orderForm.product,
      price: parsedPrice,
    };

    setPlacingKind(kind);
    try {
      const { data } =
        kind === "test"
          ? await placeTestOrder(profileId, payload)
          : await placeOrder(profileId, payload);

      if (data.status === "success") {
        alert.success(kind === "test" ? "Test order placed" : "Order submitted");
        setShowPlaceOrderForm(false);
        setOrderForm({
          exchange: "NSE",
          tradingsymbol: "",
          transaction_type: "BUY",
          quantity: "1",
          order_type: "LIMIT",
          product: "CNC",
          price: "",
        });
        fetchOrders();
        fetchTrades();
      } else {
        alert.error(
          liveApiError(data, kind === "test" ? "Failed to place test order" : "Failed to place order")
        );
      }
    } catch (error) {
      console.error(kind === "test" ? "Error placing test order:" : "Error placing order:", error);
      alert.error(
        liveApiError(error, kind === "test" ? "Error placing test order" : "Error placing order")
      );
    } finally {
      setPlacingKind(null);
    }
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitPlaceOrder("place");
  };

  const handleModifyOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrder) return;

    const parsedQuantity = parseInt(modifyForm.quantity, 10);
    const parsedPrice = parseFloat(modifyForm.price);

    if (!Number.isFinite(parsedQuantity) || parsedQuantity < 1) {
      alert.error("Quantity must be at least 1");
      return;
    }
    if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      alert.error("Price must be a non-negative number");
      return;
    }

    setModifyingOrder(true);
    try {
      const payload = {
        quantity: parsedQuantity,
        price: parsedPrice,
        tradingsymbol: modifyForm.tradingsymbol,
        exchange: modifyForm.exchange,
      };

      const { data } = await modifyOrder(profileId, selectedOrder.order_id, payload);

      if (data.status === "success") {
        alert.success("Order modified successfully");
        setShowModifyOrderForm(false);
        setSelectedOrder(null);
        fetchOrders();
        fetchTrades();
      } else {
        alert.error(liveApiError(data, "Failed to modify order"));
      }
    } catch (error) {
      console.error("Error modifying order:", error);
      alert.error(liveApiError(error, "Error modifying order"));
    } finally {
      setModifyingOrder(false);
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    if (!confirm("Are you sure you want to cancel this order?")) return;

    try {
      const { ok, data } = await cancelOrder(profileId, orderId);

      if (data.status === "success" || ok) {
        alert.success("Order cancelled successfully");
        fetchOrders();
        fetchTrades();
      } else {
        alert.error(liveApiError(data, "Failed to cancel order"));
      }
    } catch (error) {
      console.log("Error cancelling order:", error);
      alert.error(liveApiError(error, "Error cancelling order"));
    }
  };

  const openDepth = (symbol: string, exchange?: string) => {
    setDepthSymbol(symbol.trim());
    setDepthExchange((exchange || "").trim());
    setShowDepthModal(true);
  };

  const openOrderHistory = (order: LiveOrder) => {
    setHistoryOrder(order);
    setShowOrderHistoryModal(true);
  };

  const openModifyForm = (order: LiveOrder) => {
    setSelectedOrder(order);
    setModifyForm({
      quantity: String(order.quantity ?? ""),
      price: order.price != null ? String(order.price) : "",
      tradingsymbol: order.tradingsymbol,
      exchange: order.exchange,
    });
    setShowModifyOrderForm(true);
  };

  const handleExitPosition = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPosition) return;

    if (selectedPosition.quantity === 0) {
      alert.error("Cannot exit position with zero quantity");
      return;
    }

    const maxQty = Math.abs(selectedPosition.quantity);
    const parsedExit = parseInt(exitQuantity, 10);
    if (!Number.isFinite(parsedExit) || parsedExit < 1) {
      alert.error("Exit quantity must be at least 1");
      return;
    }
    const exitQty = Math.min(parsedExit, maxQty);

    setExitingPosition(true);
    try {
      const exitAction = selectedPosition.quantity > 0 ? "SELL" : "BUY";
      const exchange = selectedPosition.exchange || "NSE";

      const payload = {
        exchange: exchange,
        tradingsymbol: selectedPosition.tradingsymbol,
        transaction_type: exitAction,
        quantity: exitQty,
        order_type: "MARKET",
        product: exchange === "NSE" || exchange === "BSE" ? "CNC" : "NRML",
        price: 0,
      };

      const { data } = await placeOrder(profileId, payload);

      if (data.status === "success") {
        alert.success(
          exitQty === maxQty
            ? "Exit submitted"
            : `Partial exit of ${exitQty} units submitted`
        );
        setShowExitPositionForm(false);
        setSelectedPosition(null);
        setExitQuantity("");
        fetchPositions();
        fetchOrders();
        fetchTrades();
      } else {
        alert.error(liveApiError(data, "Failed to exit position"));
      }
    } catch (error) {
      console.error("Error exiting position:", error);
      alert.error(liveApiError(error, "Error exiting position"));
    } finally {
      setExitingPosition(false);
    }
  };

  const placeOrderButton = canPlaceOrder ? (
    <div className="flex shrink-0 gap-2">
      {canUseEngine1 ? (
        <button
          type="button"
          onClick={() => setShowEngine1Modal(true)}
          className="btn btn-outline btn-sm"
        >
          <PieChart size={16} />
          Engine 1
        </button>
      ) : null}
      <button
        type="button"
        onClick={() => setShowPlaceOrderForm(true)}
        className="btn btn-primary btn-sm"
      >
        <Plus size={16} />
        Place Order
      </button>
    </div>
  ) : null;

  const liveTitle = profile
    ? [profile.user?.first_name, profile.broker_name, profile.broker_user_id]
        .filter(Boolean)
        .join(" · ") || `Profile #${profileId}`
    : `Profile #${profileId}`;

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          {variant === "page" && (
            <button
              type="button"
              onClick={() => router.back()}
              className="btn btn-ghost btn-sm btn-square"
              aria-label="Back"
            >
              <ArrowLeft size={18} />
            </button>
          )}
          <Radio
            size={16}
            className={`shrink-0 ${profile?.broker_logged_in ? "text-success" : "text-base-content/40"}`}
            aria-hidden
          />
          <h1 className="min-w-0 truncate text-sm font-semibold" title={liveTitle}>
            {liveTitle}
          </h1>
          <span className="tabular-nums text-sm font-semibold text-primary">
            {profile?.margin_equity != null ? formatMoneyIN(profile.margin_equity) : "—"}
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-xs btn-square"
            onClick={refreshMarginForProfile}
            disabled={refreshingMargin}
            title="Refresh margin"
            aria-label="Refresh margin"
          >
            <RefreshCw size={14} className={refreshingMargin ? "animate-spin" : ""} />
          </button>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {variant === "page" && (
            <Link
              href={`/admin/profiles/${profileId}/reports`}
              className="btn btn-outline btn-sm gap-2"
            >
              <BarChart3 size={16} />
              Reports
            </Link>
          )}
          {placeOrderButton}
        </div>
      </div>

      <div className="mb-2 mt-4">
        <div
          role="tablist"
          aria-label="Live broker data"
          className="flex w-full gap-1 rounded-xl border border-base-300/70 bg-base-200/50 p-0.5 sm:gap-1 sm:p-1"
        >
          {liveTabs.map(({ id, label, shortLabel, icon: Icon }) => {
            const isActive = activeTab === id;
            const count = id === "positions"
              ? positions.length
              : id === "holdings"
                ? holdings.length
                : id === "orders"
                  ? orders.length
                  : trades.length;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-controls={`live-panel-${id}`}
                id={`live-tab-${id}`}
                onClick={() => setActiveTab(id)}
                className={`flex min-h-11 min-w-0 flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-base-200 sm:flex-row sm:gap-1   sm:px-1 sm:py-1.5 ${
                  isActive
                    ? "bg-base-100 text-base-content ring-1 ring-base-300/60"
                    : "text-base-content/50 hover:bg-base-100/35 hover:text-base-content/90"
                }`}
              >
                <Icon
                  className={`size-[18px] shrink-0 transition-colors sm:size-5 ${
                    isActive ? "text-primary" : "text-base-content/45"
                  }`}
                  strokeWidth={isActive ? 2.25 : 2}
                  aria-hidden
                />
                <span className="max-w-full truncate text-[11px] font-semibold tracking-tight sm:text-sm">
                  <span className="sm:hidden">{shortLabel}</span>
                  <span className="hidden sm:inline">{label}</span>
                </span>
                <span
                  className={`rounded-full px-1.5 py-px text-[10px] font-bold tabular-nums sm:px-2 sm:py-0.5 sm:text-xs ${
                    isActive
                      ? "bg-primary/12 text-primary"
                      : "bg-base-300/35 text-base-content/65"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div
        className="mb-4 rounded-lg bg-base-100 p-3"
        role="tabpanel"
        id={`live-panel-${activeTab}`}
        aria-labelledby={`live-tab-${activeTab}`}
      >
        {activeTab === "positions" && (
          <>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Positions</h2>
              <div>
                <span className="badge badge-md badge-outline">
                  {positions.length} {positions.length === 1 ? "position" : "positions"}
                </span>
                <button
                  type="button"
                  onClick={fetchPositions}
                  disabled={loadingPositions}
                  className="btn btn-ghost btn-sm"
                  title="Refresh positions"
                >
                  <RefreshCw size={16} className={loadingPositions ? "animate-spin" : ""} />
                </button>
              </div>
            </div>
        {loadingPositions ? (
          <div className="py-8 text-center">
            <span className="loading loading-spinner loading-lg"></span>
          </div>
        ) : positions.length > 0 ? (
          <>
            {(() => {
              const totalPnl = positions.reduce((sum, pos) => sum + (pos.pnl || 0), 0);
              const totalRealised = positions.reduce(
                (sum, pos) => sum + (pos.realised || pos.realised_total || 0),
                0
              );
              const totalUnrealised = positions.reduce(
                (sum, pos) => sum + (pos.unrealised_total ?? pos.unrealised ?? 0),
                0
              );
              const totalPnlColor = totalPnl >= 0 ? "text-green-400" : "text-red-400";

              return (
                <div className="mb-3 grid grid-cols-3 gap-2 rounded-lg bg-base-200 px-2 py-2">
                  <div className="text-center">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-base-content/45">P&L</div>
                    <div className={`flex items-center justify-center gap-1 text-sm font-bold tabular-nums ${totalPnlColor}`}>
                      {totalPnl >= 0 ? <TrendingUp width={14} /> : <TrendingDown width={14} />}
                      {formatMoneyIN(totalPnl)}
                    </div>
                  </div>
                  <div className="text-center">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-base-content/45">Realised</div>
                    <div className="text-sm font-semibold tabular-nums">{formatMoneyIN(totalRealised)}</div>
                  </div>
                  <div className="text-center">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-base-content/45">Unrealised</div>
                    <div className="text-sm font-semibold tabular-nums">{formatMoneyIN(totalUnrealised)}</div>
                  </div>
                </div>
              );
            })()}

            <div className="overflow-x-auto">
              <table className="table table-zebra w-full">
                <thead>
                  <tr>
                    <th>Instrument</th>
                    <th className="whitespace-nowrap">Date & time</th>
                    <th>Qty(B/S)</th>
                    <th>Avg Price</th>
                    <th>LTP</th>
                    <th>P&L</th>
                    <th>Realised</th>
                    <th>Unrealised</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {positions.map((position: LivePosition, index: number) => (
                    <tr key={index}>
                      <td className="font-medium">{position.tradingsymbol}</td>
                      <td className="whitespace-nowrap text-xs text-base-content/80">
                        {formatDateTimeCell(
                          position.updated_at ??
                            position.last_price_update ??
                            positionsFetchedAt
                        )}
                      </td>
                      <td>
                        {position.quantity} ({position.buy_quantity}/{position.sell_quantity})
                      </td>
                      <td>{position.average_price ? formatMoneyIN(position.average_price) : "-"}</td>
                      <td>{position.last_price ? formatMoneyIN(position.last_price) : "-"}</td>
                      <td
                        className={
                          position.pnl && position.pnl >= 0 ? "text-green-400" : "text-red-400"
                        }
                      >
                        {position.pnl !== undefined ? formatMoneyIN(position.pnl) : "-"}
                      </td>
                      <td>
                        {position.realised !== undefined || position.realised_total !== undefined
                          ? formatMoneyIN(position.realised ?? position.realised_total ?? 0)
                          : "-"}
                      </td>
                      <td>
                        {position.unrealised_total !== undefined || position.unrealised !== undefined
                          ? formatMoneyIN(position.unrealised_total ?? position.unrealised ?? 0)
                          : "-"}
                      </td>
                      <td>
                        {position.quantity !== 0 && (
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedPosition(position);
                                setExitQuantity(String(Math.abs(position.quantity)));
                                setShowExitPositionForm(true);
                              }}
                              className="btn btn-ghost btn-xs"
                              title="Exit Position"
                            >
                              <LogOut size={14} />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <p className="py-8 text-center text-gray-400">No positions found</p>
        )}
          </>
        )}

        {activeTab === "orders" && (
          <>
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-sm font-semibold">Orders</h2>
              <div>
                <span className="badge badge-md badge-outline">
                  {orders.length} {orders.length === 1 ? "order" : "orders"}
                </span>
                <button
                  type="button"
                  onClick={fetchOrders}
                  disabled={loadingOrders}
                  className="btn btn-ghost btn-sm"
                  title="Refresh orders"
                >
                  <RefreshCw size={16} className={loadingOrders ? "animate-spin" : ""} />
                </button>
              </div>
            </div>
        {loadingOrders ? (
          <div className="py-8 text-center">
            <span className="loading loading-spinner loading-lg"></span>
          </div>
        ) : orders.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="table table-zebra w-full">
              <thead>
                <tr>
                  <th>Order ID</th>
                  <th className="whitespace-nowrap">Date & time</th>
                  <th>Instrument</th>
                  <th>Type</th>
                  <th>Transaction</th>
                  <th>Qty</th>
                  <th>Price</th>
                  <th>Filled</th>
                  <th>Pending</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((order: LiveOrder) => (
                  <tr key={order.order_id}>
                    <td className="font-mono text-xs">{order.order_id}</td>
                    <td className="whitespace-nowrap text-xs text-base-content/80">
                      {formatDateTimeCell(order.order_timestamp ?? ordersFetchedAt)}
                    </td>
                    <td className="font-medium">{order.tradingsymbol}</td>
                    <td>{order.order_type}</td>
                    <td>
                      <span
                        className={
                          order.transaction_type === "BUY" ? "text-green-400" : "text-red-400"
                        }
                      >
                        {order.transaction_type}
                      </span>
                    </td>
                    <td>{order.quantity}</td>
                    <td>{formatMoneyIN(order.price)}</td>
                    <td>{order.filled_quantity}</td>
                    <td>{order.pending_quantity}</td>
                    <td>
                      <span
                        className={`badge ${
                          ["COMPLETE", "FILLED"].includes((order.status || "").toUpperCase())
                            ? "badge-success"
                            : ["CANCELLED", "CANCELED", "REJECTED"].includes(
                                  (order.status || "").toUpperCase()
                                )
                              ? "badge-error"
                              : "badge-warning"
                        }`}
                      >
                        {order.status}
                      </span>
                    </td>
                    <td>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => openOrderHistory(order)}
                          className="btn btn-ghost btn-xs"
                          title="Order history"
                          aria-label={`Order history for ${order.order_id}`}
                        >
                          <History size={14} />
                        </button>
                        {!["COMPLETE", "FILLED", "CANCELED", "CANCELLED", "REJECTED"].includes(
                          (order.status || "").toUpperCase()
                        ) && (
                          <>
                            <button
                              type="button"
                              onClick={() => openDepth(order.tradingsymbol, order.exchange)}
                              className="btn btn-ghost btn-xs"
                              title="See depth"
                              aria-label={`See depth for ${order.tradingsymbol}`}
                            >
                              <BarChart3 size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => openModifyForm(order)}
                              className="btn btn-ghost btn-xs"
                              title="Modify Order"
                            >
                              <Edit2 size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCancelOrder(order.order_id)}
                              className="btn btn-ghost btn-xs text-red-400"
                              title="Cancel Order"
                            >
                              <X size={14} />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="py-8 text-center text-gray-400">No orders found</p>
        )}
          </>
        )}

        {activeTab === "holdings" && (
          <>
            <div className="mb-2 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">Holdings</h2>
              <div className="flex items-center gap-2">
                <span className="badge badge-md badge-outline">
                  {holdings.length} {holdings.length === 1 ? "holding" : "holdings"}
                </span>
                {canManageManualMutualFunds ? (
                  <button
                    type="button"
                    onClick={() => setShowMutualFundModal(true)}
                    className="btn btn-ghost btn-sm"
                    title="Add mutual fund lots"
                  >
                    <Plus size={16} />
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={fetchHoldings}
                  disabled={loadingHoldings}
                  className="btn btn-ghost btn-sm"
                  title="Refresh holdings"
                >
                  <RefreshCw size={16} className={loadingHoldings ? "animate-spin" : ""} />
                </button>
              </div>
            </div>
            {loadingHoldings ? (
              <div className="py-8 text-center">
                <span className="loading loading-spinner loading-lg"></span>
              </div>
            ) : holdings.length > 0 ? (
              <>
                {(() => {
                  const totalCurrentValue = holdings.reduce(
                    (sum, h) => sum + (h.current_value ?? 0),
                    0
                  );
                  const totalPnl = holdings.reduce((sum, h) => sum + (h.pnl ?? 0), 0);
                  const totalPnlColor = totalPnl >= 0 ? "text-green-400" : "text-red-400";

                  return (
                    <div className="mb-4 grid grid-cols-2 gap-4 rounded-lg bg-base-200 p-4">
                      <div className="text-center">
                        <div className="mb-1 text-xs uppercase tracking-wide text-gray-500">
                          Total Current Value
                        </div>
                        <div className="text-lg font-semibold">{formatMoneyIN(totalCurrentValue)}</div>
                      </div>
                      <div className="text-center">
                        <div className="mb-1 text-xs uppercase tracking-wide text-gray-500">Total P&L</div>
                        <div
                          className={`flex items-center justify-center gap-1 text-lg font-bold ${totalPnlColor}`}
                        >
                          {totalPnl >= 0 ? <TrendingUp width={16} /> : <TrendingDown width={16} />}
                          {formatMoneyIN(totalPnl)}
                        </div>
                      </div>
                    </div>
                  );
                })()}

                <div className="overflow-x-auto">
                  <table className="table table-zebra w-full">
                    <thead>
                      <tr>
                        <th>Instrument</th>
                        <th className="whitespace-nowrap">Date & time</th>
                        <th>Qty</th>
                        <th>Available</th>
                        <th>Avg Price</th>
                        <th>LTP</th>
                        <th>Close</th>
                        <th>Current Value</th>
                        <th>P&L</th>
                      </tr>
                    </thead>
                    <tbody>
                      {holdings.map((holding: LiveHolding, index: number) => {
                        const isMutualFund =
                          String(holding.instrument_type || "")
                            .trim()
                            .toLowerCase() === "mutual fund";
                        const dateCell = isMutualFund
                          ? holding.nav_date || "—"
                          : formatDateTimeCell(holdingsFetchedAt);
                        return (
                          <tr
                            key={`${holding.exchange ?? "NA"}-${holding.isin ?? holding.tradingsymbol}-${index}`}
                          >
                            <td className="font-medium">
                              {holding.tradingsymbol}
                              {isMutualFund ? (
                                <span className="ml-2 badge badge-ghost badge-xs">MF</span>
                              ) : null}
                            </td>
                            <td className="whitespace-nowrap text-xs text-base-content/80">
                              {dateCell}
                            </td>
                            <td>{holding.quantity ?? "-"}</td>
                            <td>{holding.available_quantity ?? "-"}</td>
                            <td>
                              {holding.average_price != null
                                ? formatMoneyIN(holding.average_price)
                                : "-"}
                            </td>
                            <td>
                              {holding.last_price != null
                                ? formatMoneyIN(holding.last_price)
                                : "-"}
                            </td>
                            <td>
                              {holding.close_price != null
                                ? formatMoneyIN(holding.close_price)
                                : "-"}
                            </td>
                            <td>
                              {holding.current_value != null
                                ? formatMoneyIN(holding.current_value)
                                : "-"}
                            </td>
                            <td
                              className={
                                holding.pnl != null && holding.pnl >= 0
                                  ? "text-green-400"
                                  : "text-red-400"
                              }
                            >
                              {holding.pnl != null ? formatMoneyIN(holding.pnl) : "-"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            ) : (
              <p className="py-8 text-center text-gray-400">No holdings found</p>
            )}
          </>
        )}

        {activeTab === "trades" && (
          <>
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-sm font-semibold">Trades</h2>
              <div>
                <span className="badge badge-md badge-outline">
                  {trades.length} {trades.length === 1 ? "trade" : "trades"}
                </span>
                <button
                  type="button"
                  onClick={fetchTrades}
                  disabled={loadingTrades}
                  className="btn btn-ghost btn-sm"
                  title="Refresh trades"
                >
                  <RefreshCw size={16} className={loadingTrades ? "animate-spin" : ""} />
                </button>
              </div>
            </div>
            {loadingTrades ? (
              <div className="py-8 text-center">
                <span className="loading loading-spinner loading-lg"></span>
              </div>
            ) : trades.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="table table-zebra w-full">
                  <thead>
                    <tr>
                      <th>Trade ID</th>
                      <th className="whitespace-nowrap">Fill time</th>
                      <th>Instrument</th>
                      <th>Exch.</th>
                      <th>Side</th>
                      <th>Qty</th>
                      <th>Avg price</th>
                      <th>Product</th>
                      <th>Order ID</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trades.map((trade: LiveTrade, index: number) => (
                      <tr
                        key={
                          trade.trade_id
                            ? String(trade.trade_id)
                            : `${trade.order_id ?? "o"}-${index}`
                        }
                      >
                        <td className="max-w-[10rem] truncate font-mono text-xs" title={trade.trade_id}>
                          {trade.trade_id ?? "—"}
                        </td>
                        <td className="whitespace-nowrap text-xs text-base-content/80">
                          {formatDateTimeCell(
                            trade.fill_timestamp ??
                              trade.exchange_timestamp ??
                              trade.order_timestamp ??
                              tradesFetchedAt
                          )}
                        </td>
                        <td className="font-medium">{trade.tradingsymbol ?? "—"}</td>
                        <td className="text-xs">{trade.exchange ?? "—"}</td>
                        <td>
                          <span
                            className={
                              (trade.transaction_type || "").toUpperCase() === "BUY"
                                ? "text-green-400"
                                : "text-red-400"
                            }
                          >
                            {trade.transaction_type ?? "—"}
                          </span>
                        </td>
                        <td>{trade.quantity ?? "—"}</td>
                        <td>
                          {trade.average_price != null &&
                          !Number.isNaN(Number(trade.average_price))
                            ? formatMoneyIN(Number(trade.average_price))
                            : "—"}
                        </td>
                        <td className="text-xs">{trade.product ?? "—"}</td>
                        <td className="max-w-[8rem] truncate font-mono text-xs" title={trade.order_id}>
                          {trade.order_id ?? "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="py-8 text-center text-gray-400">No trades found</p>
            )}
          </>
        )}
      </div>

      {showPlaceOrderForm && (
        <div className="modal modal-open">
          <div className="modal-box">
            <h3 className="mb-3 text-lg font-bold">Place New Order</h3>
            <form onSubmit={handlePlaceOrder}>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="form-control">
                  <label className="label py-0">
                    <span className="label-text mb-1.5 text-sm font-medium text-base-content/80">
                      Exchange
                    </span>
                  </label>
                  <select
                    className="select select-bordered select-sm h-9 w-full"
                    value={orderForm.exchange}
                    onChange={(e) => setOrderForm({ ...orderForm, exchange: e.target.value })}
                    required
                  >
                    <option value="NSE">NSE</option>
                    <option value="BSE">BSE</option>
                    <option value="NFO">NFO</option>
                    <option value="MCX">MCX</option>
                    <option value="NCO">NCO</option>
                  </select>
                </div>

                <div className="form-control">
                  <label className="label py-0">
                    <span className="label-text mb-1.5 text-sm font-medium text-base-content/80">
                      Product
                    </span>
                  </label>
                  <select
                    className="select select-bordered select-sm h-9 w-full"
                    value={orderForm.product}
                    onChange={(e) => setOrderForm({ ...orderForm, product: e.target.value })}
                    required
                  >
                    <option value="CNC">CNC</option>
                    <option value="NRML">NRML</option>
                    <option value="MIS">MIS</option>
                  </select>
                </div>

                <div className="form-control sm:col-span-2">
                  <label className="label py-0">
                    <span className="label-text mb-1.5 text-sm font-medium text-base-content/80">
                      Trading Symbol
                    </span>
                  </label>
                  <input
                    type="text"
                    className="input input-bordered input-sm h-9 w-full"
                    value={orderForm.tradingsymbol}
                    onChange={(e) =>
                      setOrderForm({ ...orderForm, tradingsymbol: e.target.value })
                    }
                    placeholder="e.g., INFY, RELIANCE"
                    required
                  />
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs mt-1.5 gap-1 self-start"
                    onClick={() => openDepth(orderForm.tradingsymbol, orderForm.exchange)}
                  >
                    <BarChart3 size={14} />
                    See depth
                  </button>
                </div>

                <div className="form-control">
                  <label className="label py-0">
                    <span className="label-text mb-1.5 text-sm font-medium text-base-content/80">
                      Transaction
                    </span>
                  </label>
                  <select
                    className="select select-bordered select-sm h-9 w-full"
                    value={orderForm.transaction_type}
                    onChange={(e) =>
                      setOrderForm({
                        ...orderForm,
                        transaction_type: e.target.value,
                      })
                    }
                    required
                  >
                    <option value="BUY">BUY</option>
                    <option value="SELL">SELL</option>
                  </select>
                </div>

                <div className="form-control">
                  <label className="label py-0">
                    <span className="label-text mb-1.5 text-sm font-medium text-base-content/80">
                      Order Type
                    </span>
                  </label>
                  <select
                    className="select select-bordered select-sm h-9 w-full"
                    value={orderForm.order_type}
                    onChange={(e) => setOrderForm({ ...orderForm, order_type: e.target.value })}
                    required
                  >
                    <option value="MARKET">MARKET</option>
                    <option value="LIMIT">LIMIT</option>
                  </select>
                </div>

                {orderForm.order_type === "LIMIT" && (
                  <div className="form-control">
                    <label className="label py-0">
                      <span className="label-text mb-1.5 text-sm font-medium text-base-content/80">
                        Price
                      </span>
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      inputMode="decimal"
                      className="input input-bordered input-sm h-9 w-full"
                      value={orderForm.price}
                      onChange={(e) =>
                        setOrderForm({
                          ...orderForm,
                          price: e.target.value,
                        })
                      }
                      min="0"
                      required
                    />
                  </div>
                )}

                <div
                  className={`form-control ${orderForm.order_type === "LIMIT" ? "" : "sm:col-span-2"}`}
                >
                  <label className="label py-0">
                    <span className="label-text mb-1.5 text-sm font-medium text-base-content/80">
                      Quantity
                    </span>
                  </label>
                  <input
                    type="number"
                    inputMode="numeric"
                    className="input input-bordered input-sm h-9 w-full"
                    value={orderForm.quantity}
                    onChange={(e) =>
                      setOrderForm({
                        ...orderForm,
                        quantity: e.target.value,
                      })
                    }
                    min="1"
                    required
                  />
                </div>
              </div>

              <div className="modal-action mt-4">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setShowPlaceOrderForm(false)}
                  disabled={placingKind !== null}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={(e) => {
                    const form = e.currentTarget.form;
                    if (form && !form.reportValidity()) return;
                    submitPlaceOrder("test");
                  }}
                  disabled={placingKind !== null}
                >
                  {placingKind === "test" ? (
                    <span className="loading loading-spinner"></span>
                  ) : (
                    "Test Order"
                  )}
                </button>
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={placingKind !== null}
                >
                  {placingKind === "place" ? (
                    <span className="loading loading-spinner"></span>
                  ) : (
                    "Place Order"
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showExitPositionForm && selectedPosition && selectedPosition.quantity !== 0 && (
        <div className="modal modal-open">
          <div className="modal-box">
            <h3 className="mb-4 text-lg font-bold">Exit Position</h3>
            <form onSubmit={handleExitPosition}>
              <div className="mb-4">
                <p className="text-sm text-gray-400">Instrument: {selectedPosition.tradingsymbol}</p>
                <p className="text-sm text-gray-400">Current Quantity: {selectedPosition.quantity}</p>
                <p className="text-sm text-gray-400">
                  Exit Action: {selectedPosition.quantity > 0 ? "SELL" : "BUY"}
                </p>
              </div>

              <div className="form-control mb-4">
                <label className="label">
                  <span className="label-text">Exit Quantity</span>
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  className="input input-bordered w-full"
                  value={exitQuantity}
                  onChange={(e) => setExitQuantity(e.target.value)}
                  min="1"
                  max={Math.abs(selectedPosition.quantity)}
                  required
                />
                <label className="label">
                  <span className="text-xs text-base-content/60">Max: {Math.abs(selectedPosition.quantity)} units</span>
                </label>
              </div>

              <div className="form-control mb-4">
                <label className="label">
                  <span className="label-text">Order Type</span>
                </label>
                <select className="select select-bordered w-full" defaultValue="MARKET" disabled>
                  <option value="MARKET">MARKET</option>
                </select>
                <label className="label">
                  <span className="text-xs text-base-content/60">Exit orders are placed as MARKET orders</span>
                </label>
              </div>

              <div className="modal-action">
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setShowExitPositionForm(false);
                    setSelectedPosition(null);
                    setExitQuantity("");
                  }}
                  disabled={exitingPosition}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={
                    exitingPosition ||
                    !Number.isFinite(parseInt(exitQuantity, 10)) ||
                    parseInt(exitQuantity, 10) <= 0
                  }
                >
                  {exitingPosition ? (
                    <span className="loading loading-spinner"></span>
                  ) : parseInt(exitQuantity, 10) === Math.abs(selectedPosition.quantity) ? (
                    "Exit Full Position"
                  ) : (
                    "Exit Partial Position"
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showModifyOrderForm && selectedOrder && (
        <div className="modal modal-open">
          <div className="modal-box">
            <h3 className="mb-4 text-lg font-bold">Modify Order</h3>
            <form onSubmit={handleModifyOrder}>
              <div className="mb-4">
                <p className="text-sm text-gray-400">Order ID: {selectedOrder.order_id}</p>
                <p className="text-sm text-gray-400">Instrument: {selectedOrder.tradingsymbol}</p>
                <button
                  type="button"
                  className="btn btn-ghost btn-xs mt-1.5 gap-1"
                  onClick={() => openDepth(selectedOrder.tradingsymbol, selectedOrder.exchange)}
                >
                  <BarChart3 size={14} />
                  See depth
                </button>
              </div>

              <div className="form-control mb-4">
                <label className="label">
                  <span className="label-text">Quantity</span>
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  className="input input-bordered w-full"
                  value={modifyForm.quantity}
                  onChange={(e) =>
                    setModifyForm({
                      ...modifyForm,
                      quantity: e.target.value,
                    })
                  }
                  min="1"
                  required
                />
              </div>

              <div className="form-control mb-4">
                <label className="label">
                  <span className="label-text">Price</span>
                </label>
                <input
                  type="number"
                  step="0.01"
                  inputMode="decimal"
                  className="input input-bordered w-full"
                  value={modifyForm.price}
                  onChange={(e) =>
                    setModifyForm({
                      ...modifyForm,
                      price: e.target.value,
                    })
                  }
                  min="0"
                  required
                />
              </div>

              <div className="modal-action">
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setShowModifyOrderForm(false);
                    setSelectedOrder(null);
                  }}
                  disabled={modifyingOrder}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={modifyingOrder}>
                  {modifyingOrder ? <span className="loading loading-spinner"></span> : "Modify Order"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showDepthModal && (
        <MarketDepthModal
          open={showDepthModal}
          onClose={() => setShowDepthModal(false)}
          initialSymbol={depthSymbol}
          initialExchange={depthExchange}
        />
      )}

      {showOrderHistoryModal && historyOrder && (
        <OrderHistoryModal
          profileId={profileId}
          orderId={historyOrder.order_id}
          tradingsymbol={historyOrder.tradingsymbol}
          open={showOrderHistoryModal}
          onClose={() => {
            setShowOrderHistoryModal(false);
            setHistoryOrder(null);
          }}
        />
      )}

      {showEngine1Modal && (
        <Engine1ExecuteModal
          profileId={profileId}
          riskProfile={profile?.risk_profile}
          marginEquity={profile?.margin_equity}
          open={showEngine1Modal}
          onClose={() => setShowEngine1Modal(false)}
          onExecuted={() => {
            fetchOrders();
            fetchTrades();
            fetchHoldings();
            fetchPositions();
          }}
        />
      )}

      {showMutualFundModal && canManageManualMutualFunds ? (
        <div className="modal modal-open z-[1100]" role="dialog" aria-modal="true">
          <div className="modal-box w-11/12 max-w-5xl max-h-[90vh] overflow-y-auto rounded-xl">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-semibold">Mutual fund lots</h3>
                <p className="text-sm text-base-content/70">
                  Add purchase lots for schemes this broker does not return in holdings.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm btn-circle"
                aria-label="Close"
                onClick={() => setShowMutualFundModal(false)}
              >
                <X size={16} />
              </button>
            </div>
            <ManualMutualFundLotsPanel
              profileId={profileId}
              onLotsChanged={fetchHoldings}
            />
          </div>
          <div
            className="modal-backdrop"
            onClick={() => setShowMutualFundModal(false)}
          />
        </div>
      ) : null}
    </>
  );
}
