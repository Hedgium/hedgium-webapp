"use client";

import { useState, lazy, Suspense, useCallback, useEffect, useRef } from "react";
import type { ComponentType, LazyExoticComponent } from "react";
import { authFetch } from "@/utils/api";
import { formatLakhsIN, formatMoneyIN } from "@/utils/formatNumber";
import useAlert from "@/hooks/useAlert";
import { RotateCw, Eye, Plus, X, LayoutList, Zap, GitCompare, ExternalLink } from "lucide-react";
import Link from "next/link";

// Lazy load + prefetch so first open is not blocked on the JS chunk.
const loadTradeCycleDetailsModal = () => import("./TradeCycleDetailsModal");
const TradeCycleDetailsModal = lazy(
  loadTradeCycleDetailsModal
) as LazyExoticComponent<
  ComponentType<{
    tradeCycleId: number;
    tradeCycle?: { id: number; profile_id?: number } | null;
    onClose: () => void;
    apiScope?: "admin" | "trader";
    strategyId?: number;
  }>
>;

const loadProfileLiveModal = () => import("./ProfileLiveModal");
const ProfileLiveModal = lazy(
  loadProfileLiveModal
) as LazyExoticComponent<
  ComponentType<{
    profileId: number | string;
    onClose: () => void;
  }>
>;

type TradeCycleProfile = {
  id: number;
  broker_name?: string | null;
  risk_profile?: string | null;
  margin_equity?: number | null;
  quantity_multiplier?: number | null;
};

type TradeCycleClient = {
  username: string;
};

export type TradeCycle = {
  id: number;
  client: TradeCycleClient;
  profile: TradeCycleProfile;
  state: string;
  locked_reason?: string | null;
  is_master?: boolean | null;
  quantity_multiplier?: number | null;
  no_of_orders?: number | null;
  open_orders_count?: number | null;
  no_of_positions?: number | null;
  pnl_total?: number | null;
};

function cycleQuantityMultiplier(cycle: TradeCycle | undefined): number {
  return cycle?.quantity_multiplier ?? cycle?.profile?.quantity_multiplier ?? 1;
}

type CompareResult = {
  matched_count: number;
  missing_in_trade_cycle: number;
  extra_in_trade_cycle: number;
  buy_quantity_mismatches: number;
  sell_quantity_mismatches: number;
  missing_instruments?: string[];
  extra_instruments?: string[];
  missing_details?: {
    instrument: string;  // Master format (used for placing orders)
    exchange?: string | null;
    master_buy_quantity: number;
    master_sell_quantity: number;
  }[];
  extra_details?: {
    instrument: string;  // User's format
    master_instrument?: string;  // Master format for reference
    exchange?: string | null;
    trade_cycle_buy_quantity: number;
    trade_cycle_sell_quantity: number;
  }[];
  quantity_mismatch_details?: {
    instrument: string;  // Master format (used for placing orders)
    user_instrument?: string;  // User's format for display
    exchange?: string | null;
    master_buy_quantity: number;
    trade_cycle_buy_quantity: number;
    master_sell_quantity: number;
    trade_cycle_sell_quantity: number;
  }[];
};

type SearchProfile = {
  id: number;
  user: { email: string };
  broker_name?: string | null;
  margin_equity?: number | null;
};

const LIVE_MARGIN_FETCH_CONCURRENCY = 4;

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const i = nextIndex++;
      results[i] = await fn(items[i]);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => worker())
  );
  return results;
}

type TradeCyclesProps = {
  id: number;
  trade_cycles: TradeCycle[];
  fetchTradeCycles: () => Promise<TradeCycle[] | void> | TradeCycle[] | void;
  multiplierAllowed?: boolean;
  apiScope?: "admin" | "trader";
  strategyCompleted?: boolean;
};

type SplitResult = {
  strategy_id: number;
  builder_id: number;
};

export function canSplitSelectedCycles(
  selectedCycles: number[],
  tradeCycles: Array<{ id: number; is_master?: boolean | null }>,
  strategyCompleted = false
): boolean {
  if (strategyCompleted || selectedCycles.length === 0) return false;
  return !tradeCycles.some(
    (cycle) => selectedCycles.includes(cycle.id) && Boolean(cycle.is_master)
  );
}

export default function TradeCycles({
  id,
  trade_cycles,
  fetchTradeCycles,
  multiplierAllowed = false,
  apiScope = "admin",
  strategyCompleted = false,
}: TradeCyclesProps) {
  const isTrader = apiScope === "trader";
  const [selectedCycles, setSelectedCycles] = useState<number[]>([]);
  const [selectedProfiles, setSelectedProfiles] = useState<number[]>([]);
  const [search, setSearch] = useState("");
  const [profiles, setProfiles] = useState<SearchProfile[]>([]); // 🔥 NEW → search results list
  const [refreshing, setRefreshing] = useState(false);
  const [validatingCycleId, setValidatingCycleId] = useState<number | null>(null);
  const [updatingMaster, setUpdatingMaster] = useState<number | null>(null);
  const [updatingState, setUpdatingState] = useState<number | null>(null);
  const [updatingMultiplier, setUpdatingMultiplier] = useState<number | null>(null);
  const [comparingCycleId, setComparingCycleId] = useState<number | null>(null);
  const [compareResults, setCompareResults] = useState<Record<number, CompareResult>>({});
  const [compareErrors, setCompareErrors] = useState<Record<number, string>>({});
  const [compareStepMessage, setCompareStepMessage] = useState<string | null>(null);
  const [compareModalCycleId, setCompareModalCycleId] = useState<number | null>(null);
  const [comparingAll, setComparingAll] = useState(false);
  const [compareAllStatus, setCompareAllStatus] = useState<Record<number, "running" | "action_required" | "no_action" | "error">>({});
  const [placingCompareOrder, setPlacingCompareOrder] = useState<string | null>(null);
  const [placingMatchAllCycleId, setPlacingMatchAllCycleId] = useState<number | null>(null);
  const placingMatchAllRef = useRef(false);
  const [completedOrders, setCompletedOrders] = useState<Set<string>>(new Set());

  // Modal state
  const [showModal, setShowModal] = useState(false);
  const [showAddCyclesModal, setShowAddCyclesModal] = useState(false);
  const [showSplitModal, setShowSplitModal] = useState(false);
  const [splitMasterId, setSplitMasterId] = useState<number | null>(null);
  const [isSplitting, setIsSplitting] = useState(false);
  const [splitResult, setSplitResult] = useState<SplitResult | null>(null);
  const [isAddingCycles, setIsAddingCycles] = useState(false);
  const [selectedTradeCycleId, setSelectedTradeCycleId] = useState<number | null>(null);
  const [selectedTradeCycle, setSelectedTradeCycle] = useState<{ id: number; profile_id?: number } | null>(null);
  const [liveModalProfileId, setLiveModalProfileId] = useState<number | null>(null);
  const [liveMargins, setLiveMargins] = useState<Record<number, number | null>>({});
  const liveMarginFetchGen = useRef(0);

  const alert = useAlert();

  // Warm the details-modal chunk as soon as the cycles table is on screen.
  useEffect(() => {
    void loadTradeCycleDetailsModal();
    void loadProfileLiveModal();
  }, []);

  const fetchLiveMargins = useCallback(async (profileIds: number[]) => {
    const uniqueIds = [...new Set(profileIds)];
    if (uniqueIds.length === 0) return;

    const gen = ++liveMarginFetchGen.current;

    const entries = await mapWithConcurrency(
      uniqueIds,
      LIVE_MARGIN_FETCH_CONCURRENCY,
      async (profileId) => {
        try {
          const res = await authFetch(
            isTrader
              ? `trader/profiles/${profileId}/live/margin/`
              : `profiles/live/margin/${profileId}/`
          );
          if (!res.ok) return [profileId, null] as const;
          const data = await res.json();
          if (data.status === "success" && typeof data.net === "number") {
            return [profileId, data.net] as const;
          }
          return [profileId, null] as const;
        } catch {
          return [profileId, null] as const;
        }
      }
    );

    if (gen !== liveMarginFetchGen.current) return;

    setLiveMargins((prev) => {
      const next = { ...prev };
      for (const [profileId, net] of entries) {
        if (net !== null) next[profileId] = net;
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const profileIds = trade_cycles.map((c) => c.profile.id);
    if (profileIds.length === 0) return;
    void fetchLiveMargins(profileIds);
  }, [trade_cycles, fetchLiveMargins]);
  // Toggle existing cycle selection
  function toggleCycle(cycleId: number) {
    setSelectedCycles((prev) =>
      prev.includes(cycleId)
        ? prev.filter((id) => id !== cycleId)
        : [...prev, cycleId]
    );
  }

  // Toggle profile selection
  function toggleProfile(profileId: number) {
    setSelectedProfiles((prev) =>
      prev.includes(profileId)
        ? prev.filter((id) => id !== profileId)
        : [...prev, profileId]
    );
  }

  // 🔥 Fetch profiles (DON’T TOUCH existing trade_cycles)
  async function searchTradeCycles() {
    if (!isTrader && !search.trim()) return;

    try {
      const path = isTrader
        ? `trader/profiles/${search.trim() ? `?search=${encodeURIComponent(search.trim())}` : ""}`
        : `profiles/?search=${encodeURIComponent(search)}`;
      const res = await authFetch(path);
      const data = await res.json();
      if (isTrader) {
        const list = Array.isArray(data) ? data : [];
        setProfiles(
          list.map((p: { id: number; username?: string; first_name?: string; broker_name?: string | null; margin_equity?: number | null }) => ({
            id: p.id,
            broker_name: p.broker_name ?? null,
            margin_equity: p.margin_equity ?? null,
            user: { email: p.username || p.first_name || `#${p.id}` },
          }))
        );
      } else {
        setProfiles(data.results); // Only store profiles separately
      }
    } catch (error) {
      console.error("Search error:", error);
    }
  }

  // Refresh trade cycles and live broker margins
  async function handleRefresh() {
    setRefreshing(true);
    try {
      const cycles = await fetchTradeCycles();
      const profileIds = (
        Array.isArray(cycles) ? cycles : trade_cycles
      ).map((c) => c.profile.id);
      await fetchLiveMargins(profileIds);
    } finally {
      setRefreshing(false);
    }
  }

  // Delete selected cycles
  async function deleteTradeCycles() {
    if (selectedCycles.length === 0) {
      alert("Select at least one cycle");
      return;
    }

    try {
      alert.info("Deleting!", { duration: 3000 });

      await authFetch(
        isTrader
          ? `trader/strategies/${id}/trade-cycles/${selectedCycles.join(",")}/`
          : `myadmin/delete-trade-cycles/${id}/${selectedCycles.join(",")}/`,
        { method: "DELETE" }
      );
      alert.success("Deleted successfully!", { duration: 3000 });
      fetchTradeCycles();
    } catch (error) {
      console.error("Delete error:", error);
    }
  }

  const selectedCycleRows = trade_cycles.filter((cycle) =>
    selectedCycles.includes(cycle.id)
  );
  const splitMasterCandidates = selectedCycleRows.filter(
    (cycle) => (cycle.profile?.quantity_multiplier ?? 1) === 1
  );
  const splitDisabled = !canSplitSelectedCycles(
    selectedCycles,
    trade_cycles,
    strategyCompleted
  );

  function openSplitModal() {
    if (splitDisabled) {
      if (strategyCompleted) {
        alert.error("Completed strategies cannot be split.");
      } else if (selectedCycles.length === 0) {
        alert.error("Select at least one trade cycle.");
      } else {
        alert.error("The original master cycle cannot be moved.");
      }
      return;
    }
    const defaultMaster = splitMasterCandidates[0]?.id ?? null;
    setSplitMasterId(defaultMaster);
    setSplitResult(null);
    setShowSplitModal(true);
  }

  function closeSplitModal() {
    if (isSplitting) return;
    setShowSplitModal(false);
    setSplitResult(null);
    setSplitMasterId(null);
  }

  async function splitSelectedCycles() {
    if (!splitMasterId) {
      alert.error("Pick a new master cycle.");
      return;
    }
    setIsSplitting(true);
    try {
      const res = await authFetch(`myadmin/strategies/${id}/split-cycles/`, {
        method: "POST",
        body: JSON.stringify({
          cycle_ids: selectedCycles,
          new_master_cycle_id: splitMasterId,
        }),
      });
      const data = (await res.json()) as {
        status?: string;
        message?: string;
        strategy_id?: number;
        builder_id?: number;
      };
      if (!res.ok || !data.strategy_id || !data.builder_id) {
        throw new Error(data.message || "Split failed");
      }
      setSplitResult({
        strategy_id: data.strategy_id,
        builder_id: data.builder_id,
      });
      setSelectedCycles([]);
      await fetchTradeCycles();
      alert.success("Trade cycles moved to the new strategy.");
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Split failed";
      alert.error(message);
    } finally {
      setIsSplitting(false);
    }
  }

  // Create trade cycles from profiles
  async function addTradeCycles() {
    if (selectedProfiles.length === 0) {
      alert("Select at least one profile");
      return;
    }

    setIsAddingCycles(true);
    try {
      alert.info("Creating trade cycles...", { duration: 3000 });
      const res = await authFetch(
        isTrader
          ? `trader/strategies/${id}/trade-cycles/create/${selectedProfiles.join(",")}/`
          : `myadmin/create-trade-cycles/${id}/${selectedProfiles.join(",")}/`,
        isTrader ? { method: "POST" } : undefined
      );

      const data = await res.json();
      console.log("Created cycles:", data);
      fetchTradeCycles();
      setProfiles([]);
      setSelectedProfiles([]);
      setShowAddCyclesModal(false);

      const skippedBlocked = Array.isArray(data?.skipped_blocked)
        ? data.skipped_blocked
        : [];
      const skippedConflict = Array.isArray(data?.skipped_underlying_conflict)
        ? data.skipped_underlying_conflict
        : [];
      const created = Number(data?.tradecycles_created || 0);
      const formatSkip = (
        rows: { profile_id?: number; symbol?: string }[],
        emptyLabel: string
      ) =>
        rows
          .map((row) => `HID ${row.profile_id}: ${row.symbol || emptyLabel}`)
          .join("; ");
      const notes: string[] = [];
      if (skippedBlocked.length > 0) {
        notes.push(`Blocked symbols — ${formatSkip(skippedBlocked, "blocked")}`);
      }
      if (skippedConflict.length > 0) {
        notes.push(
          `Already active on underlying — ${formatSkip(skippedConflict, "underlying")}`
        );
      }
      if (notes.length > 0) {
        const detail = notes.join(". ");
        if (created === 0) {
          alert.error(`No trade cycles created. ${detail}`, { duration: 6000 });
        } else {
          alert.success(`Created ${created}. ${detail}`, { duration: 6000 });
        }
      } else {
        alert.success("Trade cycles created!", { duration: 3000 });
      }
    } catch (error) {
      console.error("Create error:", error);
    } finally {
      setIsAddingCycles(false);
    }
  }

  function closeAddCyclesModal() {
    setShowAddCyclesModal(false);
    setProfiles([]);
    setSelectedProfiles([]);
  }

  // Open modal for trade cycle details
  function handleShowMore(cycle: TradeCycle) {
    void loadTradeCycleDetailsModal();
    setSelectedTradeCycle({
      id: cycle.id,
      profile_id: cycle.profile?.id,
    });
    setSelectedTradeCycleId(cycle.id);
    setShowModal(true);
  }

  // Close modal
  function handleCloseModal() {
    setShowModal(false);
    setSelectedTradeCycleId(null);
  }

  function handleCloseLiveModal() {
    setLiveModalProfileId(null);
  }

  // Validate and activate trade cycle
  async function handleValidateAndActivate(cycleId: number) {
    if (validatingCycleId) return; // Prevent multiple clicks
    
    setValidatingCycleId(cycleId);
    try {
      alert.info("Validating and activating trade cycle...", { duration: 3000 });
      
      const res = await authFetch(
        isTrader
          ? `trader/strategies/${id}/trade-cycles/${cycleId}/validate-and-activate/`
          : `myadmin/validate-and-activate-trade-cycle/${cycleId}/`,
        {
          method: "POST",
        }
      );
      
      const data = await res.json();
      
      if (res.ok && data.status === "success") {
        alert.success("Validation task started! Check status shortly.", { duration: 3000 });
        // Refresh after a short delay
        setTimeout(() => {
          fetchTradeCycles();
        }, 2000);
      } else {
        alert.error(data.error || "Failed to trigger validation", { duration: 3000 });
      }
    } catch (error: unknown) {
      console.error("Validation error:", error);
      const errorMsg = error instanceof Error 
        ? error.message 
        : "Failed to trigger validation";
      alert.error(errorMsg, { duration: 3000 });
    } finally {
      setValidatingCycleId(null);
    }
  }

  // Toggle master trade cycle
  async function handleToggleMaster(cycleId: number, currentValue: boolean) {
    if (updatingMaster === cycleId) return; // Prevent multiple clicks
    
    setUpdatingMaster(cycleId);
    try {
      const res = await authFetch(
        isTrader
          ? `trader/strategies/${id}/trade-cycles/${cycleId}/`
          : `trade-cycles/${cycleId}/`,
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ is_master: !currentValue }),
        }
      );

      if (res.ok) {
        alert.success(
          !currentValue 
            ? "Trade cycle set as master" 
            : "Trade cycle unset as master",
          { duration: 3000 }
        );
        fetchTradeCycles();
      } else {
        const data = await res.json();
        alert.error(data.detail || "Failed to update master status", { duration: 3000 });
      }
    } catch (error: unknown) {
      console.error("Toggle master error:", error);
      const errorMsg = error instanceof Error 
        ? error.message 
        : "Failed to update master status";
      alert.error(errorMsg, { duration: 3000 });
    } finally {
      setUpdatingMaster(null);
    }
  }

  const TRADE_CYCLE_STATES = ["NEW","ACTIVATED", "ADJUSTED", "CLOSED", "INACTIVE"] as const;

  async function handleUpdateState(cycleId: number, newState: string) {
    if (updatingState === cycleId) return;
    setUpdatingState(cycleId);
    try {
      
      const res = await authFetch(
        isTrader
          ? `trader/strategies/${id}/trade-cycles/${cycleId}/`
          : `trade-cycles/${cycleId}/`,
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ state: newState, trade_allowed: true }),
        }
      );

      if (res.ok) {
        alert.success("State updated", { duration: 2000 });
        fetchTradeCycles();
      } else {
        const data = await res.json();
        alert.error(data.detail || "Failed to update state", { duration: 3000 });
      }
    } catch (error: unknown) {
      console.error("Update state error:", error);
      const errorMsg = error instanceof Error ? error.message : "Failed to update state";
      alert.error(errorMsg, { duration: 3000 });
    } finally {
      setUpdatingState(null);
    }
  }

  async function handleUpdateQuantityMultiplier(cycleId: number, rawValue: string) {
    if (updatingMultiplier === cycleId) return;
    const nextValue = Number.parseInt(rawValue, 10);
    const cycle = trade_cycles.find((c) => c.id === cycleId);
    const currentValue = cycleQuantityMultiplier(cycle);
    if (!Number.isInteger(nextValue) || nextValue < 1) {
      alert.error("Qty x must be an integer of 1 or more", { duration: 3000 });
      fetchTradeCycles();
      return;
    }
    if (nextValue === currentValue) return;

    setUpdatingMultiplier(cycleId);
    try {
      const res = await authFetch(`trade-cycles/${cycleId}/`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ quantity_multiplier: nextValue }),
      });

      if (res.ok) {
        alert.success("Quantity multiplier updated", { duration: 2000 });
        fetchTradeCycles();
      } else {
        const data = await res.json();
        alert.error(data.detail || "Failed to update quantity multiplier", { duration: 3000 });
        fetchTradeCycles();
      }
    } catch (error: unknown) {
      console.error("Update quantity multiplier error:", error);
      const errorMsg =
        error instanceof Error ? error.message : "Failed to update quantity multiplier";
      alert.error(errorMsg, { duration: 3000 });
      fetchTradeCycles();
    } finally {
      setUpdatingMultiplier(null);
    }
  }

  function hasActionRequired(result: CompareResult): boolean {
    return (
      result.missing_in_trade_cycle > 0 ||
      result.extra_in_trade_cycle > 0 ||
      result.buy_quantity_mismatches > 0 ||
      result.sell_quantity_mismatches > 0
    );
  }

  /** Runs the full compare flow for one cycle. Returns the result or null on failure.
   *  Does NOT open the modal or touch comparingCycleId/compareStepMessage. */
  async function runSingleCompare(cycleId: number): Promise<CompareResult | null> {
    const cycle = trade_cycles.find((c) => c.id === cycleId);
    if (!cycle?.profile?.id) return null;
    try {
      const res = await authFetch(
        isTrader
          ? `trader/strategies/${id}/trade-cycles/${cycleId}/match-master-positions-live/`
          : `trade-cycles/${cycleId}/match-master-positions-live/`,
        {
          method: "POST",
        }
      );
      const data = await res.json();
      if (res.ok && data.status === "success") {
        setCompareResults((prev) => ({ ...prev, [cycleId]: data }));
        return data as CompareResult;
      }
      return null;
    } catch {
      return null;
    }
  }

  async function handleCompareAll() {
    const nonMasterCycles = trade_cycles.filter(
      (c) => !c.is_master
    );
    if (nonMasterCycles.length === 0) {
      alert.error("No active non-master cycles to compare");
      return;
    }
    setComparingAll(true);
    // Mark all as running
    setCompareAllStatus(
      Object.fromEntries(nonMasterCycles.map((c) => [c.id, "running"]))
    );
    for (const cycle of nonMasterCycles) {
      const result = await runSingleCompare(cycle.id);
      setCompareAllStatus((prev) => ({
        ...prev,
        [cycle.id]: result === null
          ? "error"
          : hasActionRequired(result)
          ? "action_required"
          : "no_action",
      }));
    }
    setComparingAll(false);
  }

  async function handleCompareMaster(cycleId: number) {
    if (comparingCycleId === cycleId) return;
    const cycle = trade_cycles.find((c) => c.id === cycleId);
    if (!cycle?.profile?.id) {
      alert.error("Trade cycle or profile not found");
      return;
    }
    setComparingCycleId(cycleId);
    setCompareStepMessage("Comparing with master…");
    setCompareErrors((prev) => { const next = { ...prev }; delete next[cycleId]; return next; });
    setCompletedOrders(new Set());
    try {
      const result = await runSingleCompare(cycleId);
      if (result) {
        setCompareModalCycleId(cycleId);
        alert.success("Comparison completed", { duration: 2000 });
      } else {
        const message = "Failed to compare with master";
        setCompareErrors((prev) => ({ ...prev, [cycleId]: message }));
        alert.error(message, { duration: 3000 });
      }
    } catch (error: unknown) {
      const errorMsg = error instanceof Error ? error.message : "Failed to compare with master";
      setCompareErrors((prev) => ({ ...prev, [cycleId]: errorMsg }));
      alert.error(errorMsg, { duration: 3000 });
    } finally {
      setComparingCycleId(null);
      setCompareStepMessage(null);
    }
  }

  async function handlePlaceCompareOrder(
    cycle: TradeCycle,
    instrument: string,
    transactionType: "BUY" | "SELL",
    quantity: number,
    exchange?: string | null
  ) {
    if (quantity <= 0) {
      alert.error("Quantity must be greater than 0");
      return;
    }

    // Use exchange from position, fallback to NFO for derivatives (contains digits), else NSE
    const resolvedExchange = exchange || (instrument.match(/\d/) ? "NFO" : "NSE");

    const requestKey = `${cycle.id}-${instrument}-${transactionType}`;
    setPlacingCompareOrder(requestKey);
    try {
      const res = await authFetch(
        `trade-cycles/${cycle.id}/place-match-orders-batch/`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            items: [
              {
                instrument,
                exchange: resolvedExchange,
                transaction_type: transactionType,
                quantity,
              },
            ],
          }),
        }
      );
      const data = await res.json();

      if (data.status === "skipped") {
        alert.info(data.message || "Match order skipped", { duration: 5000 });
        return;
      }

      if (data.status === "success") {
        const { orders_created, created, errors } = data.data || {};
        if ((orders_created ?? 0) > 0 && created?.length) {
          const first = created[0];
          alert.success(
            `Order placed: ${first.action} ${first.quantity} ${first.instrument}`
          );
          setCompletedOrders((prev) => new Set(prev).add(requestKey));
        } else if (errors?.length) {
          const err0 = errors[0];
          alert.error(
            `${err0.instrument ?? instrument}: ${err0.reason ?? "Failed to place order"}`
          );
        } else {
          alert.error(data.message || "No orders were created");
        }
      } else {
        alert.error(data.message || "Failed to place order");
      }
    } catch (error: unknown) {
      const errorMsg = error instanceof Error ? error.message : "Failed to place order";
      alert.error(errorMsg);
    } finally {
      setPlacingCompareOrder(null);
    }
  }

  /** Build list of match-order items from compare result (missing + quantity mismatches) for batch API */
  function getMatchAllItems(cycleId: number): { instrument: string; exchange: string; transaction_type: "BUY" | "SELL"; quantity: number }[] {
    const result = compareResults[cycleId];
    if (!result) return [];
    const items: { instrument: string; exchange: string; transaction_type: "BUY" | "SELL"; quantity: number }[] = [];
    const resolvedEx = (instrument: string, exchange?: string | null) =>
      exchange || (instrument.match(/\d/) ? "NFO" : "NSE");

    const cycle = trade_cycles.find((c) => c.id === cycleId);
    const quantityMultiplier = cycleQuantityMultiplier(cycle);
    const effectiveMultiplier = multiplierAllowed ? quantityMultiplier : 1;

    if (result.missing_details) {
      for (const item of result.missing_details) {
        const masterNetBase =
          (item.master_buy_quantity ?? 0) - (item.master_sell_quantity ?? 0);
        const targetNetActual = masterNetBase * effectiveMultiplier;
        const currentNetActual = 0; // missing in trade cycle
        const diffActual = targetNetActual - currentNetActual;
        if (diffActual === 0) continue;

        const baseQty = Math.abs(diffActual) / (effectiveMultiplier || 1);
        if (baseQty <= 0) continue;

        const transaction_type: "BUY" | "SELL" =
          diffActual > 0 ? "BUY" : "SELL";

        items.push({
          instrument: item.instrument,
          exchange: resolvedEx(item.instrument, item.exchange),
          transaction_type,
          quantity: Math.round(baseQty),
        });
      }
    }
    if (result.quantity_mismatch_details) {
      for (const item of result.quantity_mismatch_details) {
        const masterNetBase =
          (item.master_buy_quantity ?? 0) - (item.master_sell_quantity ?? 0);
        const tcNetActual =
          (item.trade_cycle_buy_quantity ?? 0) -
          (item.trade_cycle_sell_quantity ?? 0);
        const targetNetActual = masterNetBase * effectiveMultiplier;
        const diffActual = targetNetActual - tcNetActual;
        if (diffActual === 0) continue;

        const baseQty = Math.abs(diffActual) / (effectiveMultiplier || 1);
        if (baseQty <= 0) continue;

        const ex = resolvedEx(item.instrument, item.exchange);
        const transaction_type: "BUY" | "SELL" =
          diffActual > 0 ? "BUY" : "SELL";

        items.push({
          instrument: item.instrument,
          exchange: ex,
          transaction_type,
          quantity: Math.round(baseQty),
        });
      }
    }
    if (result.extra_details) {
      for (const item of result.extra_details) {
        const netActual =
          (item.trade_cycle_buy_quantity ?? 0) -
          (item.trade_cycle_sell_quantity ?? 0);
        if (netActual === 0) continue;

        const diffActual = 0 - netActual; // target is 0
        const baseQty = Math.abs(diffActual) / (effectiveMultiplier || 1);
        if (baseQty <= 0) continue;

        const ex = resolvedEx(item.instrument, item.exchange);
        const instrumentForOrder = item.master_instrument ?? item.instrument;
        const transaction_type: "BUY" | "SELL" =
          diffActual > 0 ? "BUY" : "SELL";

        items.push({
          instrument: instrumentForOrder,
          exchange: ex,
          transaction_type,
          quantity: Math.round(baseQty),
        });
      }
    }
    return items;
  }

  async function handlePlaceMatchAll(cycle: TradeCycle) {
    if (placingMatchAllRef.current) return;
    const items = getMatchAllItems(cycle.id);
    if (items.length === 0) {
      alert.error("No orders to place for Match All");
      return;
    }
    placingMatchAllRef.current = true;
    setPlacingMatchAllCycleId(cycle.id);
    try {
      const res = await authFetch(
        isTrader
          ? `trader/strategies/${id}/trade-cycles/${cycle.id}/place-match-orders-batch/`
          : `trade-cycles/${cycle.id}/place-match-orders-batch/`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items }),
        }
      );
      const data = await res.json();

      if (data.status === "skipped") {
        alert.info(data.message || "Match All skipped", { duration: 5000 });
        return;
      }

      if (data.status === "success") {
        const { orders_created, batches, errors } = data.data || {};
        if ((orders_created ?? 0) > 0) {
          alert.success(
            `Match All: ${orders_created} order(s) created in ${batches} batch(es)`,
            { duration: 4000 }
          );
          setCompareModalCycleId(null);
          setCompareResults((prev) => ({
            ...prev,
            [cycle.id]: {
              ...prev[cycle.id],
              matched_count: (prev[cycle.id]?.matched_count ?? 0) + (orders_created || 0),
            },
          }));
          fetchTradeCycles();
        } else if (errors?.length) {
          alert.error(
            errors
              .slice(0, 3)
              .map((e: { instrument?: string; reason?: string }) =>
                `${e.instrument ?? "?"}: ${e.reason ?? "failed"}`
              )
              .join("; ")
          );
        } else {
          alert.error(data.message || "Match All produced no orders");
        }
      } else {
        alert.error(data.message || "Match All failed");
      }
    } catch (error: unknown) {
      const errorMsg = error instanceof Error ? error.message : "Match All failed";
      alert.error(errorMsg);
    } finally {
      placingMatchAllRef.current = false;
      setPlacingMatchAllCycleId(null);
    }
  }

  return (
    <div>
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <h4 className={isTrader ? "text-sm font-semibold" : "text-xl font-semibold"}>
          Trade Cycles ({trade_cycles.length})
        </h4>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowAddCyclesModal(true)}
            className="btn btn-primary btn-sm gap-1.5"
          >
            <Plus size={16} />
            Add trade cycles
          </button>
          <button
            onClick={handleCompareAll}
            disabled={comparingAll}
            className="btn btn-outline btn-sm"
            title="Compare all non-master active cycles with master"
          >
            {comparingAll ? (
              <><span className="loading loading-spinner loading-xs"></span> Comparing All…</>
            ) : (
              "Compare All"
            )}
          </button>
          <button
            onClick={handleRefresh}
            disabled={refreshing}
            className={`btn btn-ghost btn-sm ${refreshing ? "animate-spin" : ""}`}
            title="Refresh Trade Cycles"
          >
            <RotateCw size={18} />
          </button>
        </div>
      </div>

      {/* Add Trade Cycles Modal */}
      {showAddCyclesModal && (
        <div className="modal modal-open">
          <div className="modal-box w-11/12 max-w-2xl max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-semibold text-lg">Add trade cycles</h3>
              <button
                onClick={closeAddCyclesModal}
                className="btn btn-ghost btn-sm btn-circle"
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>
            <p className="text-sm text-base-content/60 mb-4">
              Search for profiles and add them as trade cycles for this strategy.
            </p>
            <div className="flex gap-2 mb-4">
              <input
                type="search"
                placeholder="Search by email..."
                aria-label="Search trade cycles by email"
                className="input input-bordered input-sm flex-1"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && searchTradeCycles()}
              />
              <button className="btn btn-primary btn-sm" onClick={searchTradeCycles}>
                Search
              </button>
            </div>
            {profiles.length > 0 ? (
              <>
                <div className="overflow-x-auto rounded-xl border border-base-300 mb-4 max-h-64 overflow-y-auto">
                  <table className="table table-sm">
                    <thead>
                      <tr>
                        <th className="w-10">Select</th>
                        <th>Email</th>
                        <th>Broker</th>
                        <th>Margin (L)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {profiles.map((p) => (
                        <tr key={p.id}>
                          <td>
                            <input
                              type="checkbox"
                              className="checkbox checkbox-sm"
                              checked={selectedProfiles.includes(p.id)}
                              onChange={() => toggleProfile(p.id)}
                            />
                          </td>
                          <td>{p.user.email}</td>
                          <td>{p.broker_name ?? "—"}</td>
                          <td>{formatLakhsIN(p.margin_equity, 1)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="modal-action justify-start pt-0">
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={addTradeCycles}
                    disabled={selectedProfiles.length === 0 || isAddingCycles}
                  >
                    {isAddingCycles ? (
                      <span className="loading loading-spinner loading-xs" />
                    ) : null}
                    Add {selectedProfiles.length > 0 ? `${selectedProfiles.length} ` : ""}selected as trade cycles
                  </button>
                </div>
              </>
            ) : (
              <p className="text-sm text-base-content/50 py-4">
                Enter a search term and click Search to find profiles.
              </p>
            )}
          </div>
          <div
            className="modal-backdrop"
            onClick={closeAddCyclesModal}
            onKeyDown={(e) => e.key === "Escape" && closeAddCyclesModal()}
            role="button"
            tabIndex={0}
            aria-label="Close modal"
          />
        </div>
      )}

      {/* Existing Cycles */}
      <div className="mb-8">
        <div className="overflow-x-auto rounded-xl border border-base-300/70 bg-base-100/70">
          <table className={isTrader ? "table table-xs text-[13px]" : "table"}>
            <thead>
              <tr className={isTrader ? "text-[11px] uppercase tracking-wide text-base-content/45" : undefined}>
                <th>Select</th>
                <th>Cycle</th>
                <th>User</th>
                <th>Broker</th>
                <th>Risk</th>
                <th>Margin</th>
                <th>Qty x</th>
                <th>State</th>
                <th>Master</th>
                <th>Orders</th>
                <th>Positions</th>
                <th>PnL</th>
                <th>Actions</th>
              </tr>
            </thead>

            <tbody>
              {trade_cycles.length > 0 ? (
                trade_cycles.map((cycle) => (
                  <tr key={cycle.id}>
                    <td>
                      <input
                        type="checkbox"
                        className="checkbox"
                        checked={selectedCycles.includes(cycle.id)}
                        onChange={() => toggleCycle(cycle.id)}
                      />
                    </td>

                    <td>{cycle.id}</td>
                    <td>{cycle.client.username}</td>
                    <td>{cycle.profile.broker_name}</td>
                    <td>{cycle.profile.risk_profile}</td>
                    <td>
                      {formatLakhsIN(
                        liveMargins[cycle.profile.id] ?? cycle.profile.margin_equity,
                        1
                      )}
                    </td>
                    <td>
                      {multiplierAllowed ? (
                        <span className="flex items-center gap-1">
                          <input
                            type="number"
                            min={1}
                            step={1}
                            className="input input-bordered input-sm w-16"
                            defaultValue={cycleQuantityMultiplier(cycle)}
                            key={`${cycle.id}-${cycleQuantityMultiplier(cycle)}`}
                            disabled={updatingMultiplier === cycle.id}
                            onBlur={(e) =>
                              handleUpdateQuantityMultiplier(cycle.id, e.target.value)
                            }
                          />
                          {updatingMultiplier === cycle.id && (
                            <span className="loading loading-spinner loading-xs"></span>
                          )}
                        </span>
                      ) : (
                        cycleQuantityMultiplier(cycle)
                      )}
                    </td>
                    <td>
                      <span className="flex items-center gap-1">
                        {cycle.state === "LOCKED" && <span className="text-sm">{cycle.state}</span>}
                        {cycle.state !== "LOCKED" && <select
                          className="select select-bordered select-sm min-w-[7rem]"
                          value={cycle.state}
                          onChange={(e) => handleUpdateState(cycle.id, e.target.value)}
                          disabled={updatingState === cycle.id}
                        >
                          {TRADE_CYCLE_STATES.map((s) => (
                            <option key={s} value={s}>{s}</option>
                          ))}
                        </select> }
                        {cycle.state === "LOCKED" && cycle.locked_reason && (
                          <span className="tooltip tooltip-right" data-tip={cycle.locked_reason}>
                            <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-warning text-warning-content text-[10px] font-bold cursor-default select-none">i</span>
                          </span>
                        )}
                        {updatingState === cycle.id && (
                          <span className="loading loading-spinner loading-xs"></span>
                        )}
                      </span>
                    </td>
                    <td>
                      <label className="label cursor-pointer justify-start gap-2">
                        <input
                          type="checkbox"
                          className="toggle toggle-primary toggle-sm"
                          checked={cycle.is_master || false}
                          onChange={() => handleToggleMaster(cycle.id, cycle.is_master || false)}
                          disabled={
                            updatingMaster === cycle.id ||
                            cycleQuantityMultiplier(cycle) !== 1
                          }
                        />
                        {updatingMaster === cycle.id && (
                          <span className="loading loading-spinner loading-xs"></span>
                        )}
                      </label>
                    </td>
                    <td>
                      <div className="flex flex-col gap-0.5 tabular-nums text-sm whitespace-nowrap">
                        <span title="Total orders">{cycle.no_of_orders || 0}</span>
                        {(cycle.open_orders_count ?? 0) > 0 && (
                          <span
                            title="Open orders at broker"
                            className="font-medium text-[13px] text-warning"
                          >
                            Open - {cycle.open_orders_count}
                          </span>
                        )}
                      </div>
                    </td>
                    <td>{cycle.no_of_positions || 0}</td>
                    <td className={cycle.pnl_total != null && cycle.pnl_total > 0 ? (isTrader ? "font-semibold tabular-nums text-success" : "text-emerald-600 dark:text-emerald-400") : cycle.pnl_total != null && cycle.pnl_total < 0 ? (isTrader ? "font-semibold tabular-nums text-error" : "text-red-600 dark:text-red-400") : "tabular-nums"}>
                      {cycle.pnl_total !== null && cycle.pnl_total !== undefined ? formatMoneyIN(cycle.pnl_total) : formatMoneyIN(0)}
                    </td>
                    <td className="whitespace-nowrap">
                      <div className="flex flex-row items-center gap-1">
                        <button
                          type="button"
                          className="btn btn-ghost btn-xs btn-square"
                          title="View live positions, orders & holdings"
                          onClick={() => setLiveModalProfileId(cycle.profile.id)}
                          onPointerEnter={() => {
                            void loadProfileLiveModal();
                          }}
                        >
                          <Eye className="size-3.5" />
                        </button>
                        <button
                          onClick={() => handleShowMore(cycle)}
                          onPointerEnter={() => {
                            void loadTradeCycleDetailsModal();
                          }}
                          className="btn btn-ghost btn-xs btn-square"
                          title="View trade cycle positions"
                        >
                          <LayoutList className="size-3.5" />
                        </button>
                        {cycle.state === "LOCKED" && (
                          <button
                            onClick={() => handleValidateAndActivate(cycle.id)}
                            disabled={validatingCycleId === cycle.id}
                            className="btn btn-primary btn-xs gap-1 shadow-none"
                            title="Validate and activate"
                          >
                            {validatingCycleId === cycle.id ? (
                              <span className="loading loading-spinner loading-xs" />
                            ) : (
                              <><Zap className="size-3.5" /> Activate</>
                            )}
                          </button>
                        )}
                        {!cycle.is_master && (
                          <button
                            onClick={() => handleCompareMaster(cycle.id)}
                            disabled={comparingCycleId === cycle.id}
                            className="btn btn-ghost btn-xs btn-square"
                            title={cycle.is_master ? "Master cannot compare to itself" : "Compare with master"}
                          >
                            {comparingCycleId === cycle.id ? (
                              <span className="loading loading-spinner loading-xs" />
                            ) : (
                              <GitCompare className="size-3.5" />
                            )}
                          </button>
                        )}
                        {!cycle.is_master && compareAllStatus[cycle.id] === "action_required" && (
                          <button
                            className="btn btn-error btn-xs btn-square"
                            title="Action required"
                            onClick={() => setCompareModalCycleId(cycle.id)}
                          >
                            <span className="text-[10px]">⚠</span>
                          </button>
                        )}
                      </div>
                      {comparingCycleId === cycle.id && compareStepMessage && (
                        <span className="text-[10px] text-base-content/60 block mt-0.5">{compareStepMessage}</span>
                      )}
                      {!cycle.is_master && compareAllStatus[cycle.id] && compareAllStatus[cycle.id] !== "action_required" && (
                        <span className="inline-block mt-0.5">
                          {compareAllStatus[cycle.id] === "running" && (
                            <span className="badge badge-ghost badge-xs gap-0.5">
                              <span className="loading loading-spinner loading-xs" /> Checking
                            </span>
                          )}
                          {compareAllStatus[cycle.id] === "no_action" && (
                            <span className="badge badge-success badge-xs">✓ No action</span>
                          )}
                          {compareAllStatus[cycle.id] === "error" && (
                            <span className="badge badge-error badge-outline badge-xs">Error</span>
                          )}
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={12} className="text-center opacity-60">
                    No trade cycles found
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {!isTrader && (
          <button
            type="button"
            onClick={openSplitModal}
            disabled={splitDisabled}
            className="btn btn-outline btn-sm"
            title={
              strategyCompleted
                ? "Completed strategies cannot be split"
                : "Move selected follower cycles onto a duplicate strategy"
            }
          >
            Split selected cycles
          </button>
        )}
        <button onClick={deleteTradeCycles} className="btn btn-error btn-sm ">
          Remove Selected Cycles
        </button>
      </div>

      {showSplitModal && (
        <div className="modal modal-open">
          <div className="modal-box w-11/12 max-w-lg">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-semibold text-lg">Split selected cycles</h3>
              <button
                type="button"
                onClick={closeSplitModal}
                className="btn btn-ghost btn-sm btn-circle"
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>
            {splitResult ? (
              <div className="space-y-3">
                <p className="text-sm text-base-content/80">
                  Cycles moved. Change size later with an adjustment on the new
                  strategy.
                </p>
                <Link
                  href={`/admin/strategy/${splitResult.strategy_id}`}
                  className="btn btn-primary btn-sm"
                >
                  Open new strategy #{splitResult.strategy_id}
                </Link>
              </div>
            ) : (
              <>
                <p className="text-sm text-base-content/70 mb-3">
                  Selected cycles will move to a duplicate builder and strategy
                  with the current book. No orders are placed. Increase or
                  decrease size afterwards on the new strategy.
                </p>
                <ul className="mb-4 space-y-2">
                  {selectedCycleRows.map((cycle) => {
                    const multiplier = cycle.profile?.quantity_multiplier ?? 1;
                    const canBeMaster = multiplier === 1;
                    return (
                      <li
                        key={cycle.id}
                        className="flex items-center justify-between gap-3 rounded-lg border border-base-300 px-3 py-2"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">
                            {cycle.client.username} #{cycle.id}
                          </p>
                          <p className="text-xs text-base-content/60">
                            Qty x{multiplier}
                          </p>
                        </div>
                        <label className="label cursor-pointer gap-2 py-0">
                          <span className="label-text text-xs">New master</span>
                          <input
                            type="radio"
                            name="split-master"
                            className="radio radio-sm radio-primary"
                            checked={splitMasterId === cycle.id}
                            disabled={!canBeMaster}
                            onChange={() => setSplitMasterId(cycle.id)}
                          />
                        </label>
                      </li>
                    );
                  })}
                </ul>
                {splitMasterCandidates.length === 0 && (
                  <p className="mb-3 text-sm text-warning">
                    Pick cycles whose profile quantity multiplier is 1 so one
                    can be the new master.
                  </p>
                )}
                <div className="modal-action">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={closeSplitModal}
                    disabled={isSplitting}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={splitSelectedCycles}
                    disabled={isSplitting || splitMasterId == null}
                  >
                    {isSplitting ? (
                      <span className="loading loading-spinner loading-xs" />
                    ) : null}
                    Split and move
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Trade Cycle Details Modal */}
      {showModal && selectedTradeCycleId && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-[1100] flex items-center justify-center bg-black/40 p-4">
              <div className="flex max-h-[88vh] w-11/12 max-w-7xl flex-col overflow-hidden rounded-xl border border-base-300 bg-base-100">
                <div className="flex shrink-0 items-center justify-between gap-4 border-b border-base-300 px-4 py-3">
                  <div className="h-5 w-40 animate-pulse rounded bg-base-300/70" />
                </div>
                <div className="flex h-40 items-center justify-center p-4">
                  <span className="loading loading-spinner loading-lg" />
                </div>
              </div>
            </div>
          }
        >
          <TradeCycleDetailsModal
            tradeCycleId={selectedTradeCycleId}
            tradeCycle={selectedTradeCycle}
            onClose={handleCloseModal}
            apiScope={apiScope}
            strategyId={id}
          />
        </Suspense>
      )}

      {liveModalProfileId !== null && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-base-100/80 backdrop-blur-sm">
              <span className="loading loading-spinner loading-lg" />
            </div>
          }
        >
          <ProfileLiveModal profileId={liveModalProfileId} onClose={handleCloseLiveModal} />
        </Suspense>
      )}

      {compareModalCycleId !== null && compareResults[compareModalCycleId] && (
        <div className="modal modal-open">
          <div className="modal-box">
            <h3 className="font-semibold text-lg mb-2">Compare With Master</h3>
            <div className="text-sm mb-4">
              <div>
                Missing: {compareResults[compareModalCycleId].missing_in_trade_cycle},{" "}
                Extra: {compareResults[compareModalCycleId].extra_in_trade_cycle},{" "}
                Buy: {compareResults[compareModalCycleId].buy_quantity_mismatches},{" "}
                Sell: {compareResults[compareModalCycleId].sell_quantity_mismatches}
              </div>
            </div>

            <div className="space-y-3 text-sm">
              <div>
                <div className="font-medium mb-1">Missing Instruments</div>
                {compareResults[compareModalCycleId].missing_details &&
                compareResults[compareModalCycleId].missing_details.length > 0 ? (
                  <div className="space-y-2">
                    {compareResults[compareModalCycleId].missing_details?.map((item) => {
                      const cycle = trade_cycles.find((c) => c.id === compareModalCycleId);
                      if (!cycle) {
                        return null;
                      }
                      const quantityMultiplier = cycleQuantityMultiplier(cycle);
                      const effectiveMultiplier = multiplierAllowed ? quantityMultiplier : 1;

                      const masterNetBase =
                        (item.master_buy_quantity ?? 0) - (item.master_sell_quantity ?? 0);
                      const targetNetActual = masterNetBase * effectiveMultiplier;
                      if (targetNetActual === 0) {
                        return null;
                      }

                      const baseQty = Math.abs(targetNetActual) / (effectiveMultiplier || 1);
                      if (baseQty <= 0) {
                        return null;
                      }

                      const displayQty = Math.abs(targetNetActual);
                      const actionKey = targetNetActual > 0
                        ? `${cycle.id}-${item.instrument}-BUY`
                        : targetNetActual < 0
                          ? `${cycle.id}-${item.instrument}-SELL`
                          : null;
                      const qtyText = [item.master_buy_quantity > 0 && `Buy: ${item.master_buy_quantity}`, item.master_sell_quantity > 0 && `Sell: ${item.master_sell_quantity}`].filter(Boolean).join(", ") || "—";
                      return (
                        <div
                          key={`missing-${item.instrument}`}
                          className="flex flex-wrap items-center justify-between gap-2"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="badge badge-warning badge-outline">{item.instrument}</span>
                            <span className="opacity-80 text-xs">({qtyText})</span>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {targetNetActual > 0 && (
                              <button
                                className="btn btn-xs btn-primary"
                                onClick={() =>
                                  handlePlaceCompareOrder(
                                    cycle,
                                    item.instrument,
                                    "BUY",
                                    Math.round(baseQty),
                                    item.exchange
                                  )
                                }
                                disabled={placingCompareOrder === actionKey || completedOrders.has(actionKey!)}
                              >
                                {placingCompareOrder === actionKey ? (
                                  <span className="loading loading-spinner loading-xs"></span>
                                ) : completedOrders.has(actionKey!) ? (
                                  "✓ Placed"
                                ) : (
                                  `Buy ${displayQty}`
                                )}
                              </button>
                            )}
                            {targetNetActual < 0 && (
                              <button
                                className="btn btn-xs btn-secondary"
                                onClick={() =>
                                  handlePlaceCompareOrder(
                                    cycle,
                                    item.instrument,
                                    "SELL",
                                    Math.round(baseQty),
                                    item.exchange
                                  )
                                }
                                disabled={placingCompareOrder === actionKey || completedOrders.has(actionKey!)}
                              >
                                {placingCompareOrder === actionKey ? (
                                  <span className="loading loading-spinner loading-xs"></span>
                                ) : completedOrders.has(actionKey!) ? (
                                  "✓ Placed"
                                ) : (
                                  `Sell ${displayQty}`
                                )}
                              </button>
                            )}
                            {targetNetActual === 0 && (
                              <span className="text-xs opacity-60">No action (net 0)</span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="opacity-60">None</div>
                )}
              </div>

              <div>
                <div className="font-medium mb-1">Extra Instruments</div>
                {compareResults[compareModalCycleId].extra_details &&
                compareResults[compareModalCycleId].extra_details.length > 0 ? (
                  <div className="space-y-2">
                    {compareResults[compareModalCycleId].extra_details?.map((item) => {
                      const cycle = trade_cycles.find((c) => c.id === compareModalCycleId);
                      if (!cycle) return null;

                      const quantityMultiplier = cycleQuantityMultiplier(cycle);
                      const effectiveMultiplier = multiplierAllowed ? quantityMultiplier : 1;

                      const netActual =
                        (item.trade_cycle_buy_quantity ?? 0) -
                        (item.trade_cycle_sell_quantity ?? 0);
                      const diffActual = 0 - netActual; // target is 0
                      const baseQty = Math.abs(diffActual) / (effectiveMultiplier || 1);
                      if (baseQty <= 0) {
                        return null;
                      }

                      const displayQty = Math.abs(diffActual);
                      const qtyText = [item.trade_cycle_buy_quantity > 0 && `Buy: ${item.trade_cycle_buy_quantity}`, item.trade_cycle_sell_quantity > 0 && `Sell: ${item.trade_cycle_sell_quantity}`].filter(Boolean).join(", ") || "—";
                      const instrumentForOrder = item.master_instrument ?? item.instrument;
                      const actionKey = diffActual > 0
                        ? `${cycle.id}-${instrumentForOrder}-BUY`
                        : `${cycle.id}-${instrumentForOrder}-SELL`;
                      return (
                        <div
                          key={`extra-${item.instrument}`}
                          className="flex flex-wrap items-center justify-between gap-2"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="badge badge-error badge-outline">{item.instrument}</span>
                            <span className="opacity-80 text-xs">({qtyText})</span>
                          </div>
                          {cycle && (
                            <div className="flex flex-wrap gap-2">
                              {diffActual < 0 ? (
                                <button
                                  className="btn btn-xs btn-secondary"
                                  onClick={() =>
                                    handlePlaceCompareOrder(
                                      cycle,
                                      instrumentForOrder,
                                      "SELL",
                                      Math.round(baseQty),
                                      item.exchange
                                    )
                                  }
                                  disabled={placingCompareOrder === actionKey || completedOrders.has(actionKey)}
                                >
                                  {placingCompareOrder === actionKey ? (
                                    <span className="loading loading-spinner loading-xs"></span>
                                  ) : completedOrders.has(actionKey) ? (
                                    "✓ Placed"
                                  ) : (
                                    `Sell ${displayQty}`
                                  )}
                                </button>
                              ) : diffActual > 0 ? (
                                <button
                                  className="btn btn-xs btn-primary"
                                  onClick={() =>
                                    handlePlaceCompareOrder(
                                      cycle,
                                      instrumentForOrder,
                                      "BUY",
                                      Math.round(baseQty),
                                      item.exchange
                                    )
                                  }
                                  disabled={placingCompareOrder === actionKey || completedOrders.has(actionKey)}
                                >
                                  {placingCompareOrder === actionKey ? (
                                    <span className="loading loading-spinner loading-xs"></span>
                                  ) : completedOrders.has(actionKey) ? (
                                    "✓ Placed"
                                  ) : (
                                    `Buy ${displayQty}`
                                  )}
                                </button>
                              ) : (
                                <span className="text-xs opacity-60">No action (net 0)</span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="opacity-60">None</div>
                )}
              </div>

              <div>
                <div className="font-medium mb-1">Buy/Sell Quantity Mismatches</div>
                {compareResults[compareModalCycleId].quantity_mismatch_details &&
                compareResults[compareModalCycleId].quantity_mismatch_details.length > 0 ? (
                  <div className="space-y-2">
                    {compareResults[compareModalCycleId].quantity_mismatch_details?.map((item) => {
                      const cycle = trade_cycles.find((c) => c.id === compareModalCycleId);
                      if (!cycle) return null;

                      const quantityMultiplier = cycleQuantityMultiplier(cycle);
                      const effectiveMultiplier = multiplierAllowed ? quantityMultiplier : 1;

                      const masterNetBase =
                        (item.master_buy_quantity ?? 0) - (item.master_sell_quantity ?? 0);
                      const tcNetActual =
                        (item.trade_cycle_buy_quantity ?? 0) -
                        (item.trade_cycle_sell_quantity ?? 0);
                      const targetNetActual = masterNetBase * effectiveMultiplier;

                      if (targetNetActual === tcNetActual) {
                        return (
                          <div
                            key={`qty-${item.instrument}`}
                            className="flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="flex flex-col">
                              <span className="badge badge-info badge-outline">
                                {item.user_instrument || item.instrument}
                              </span>
                              <span className="text-xs opacity-70 mt-1">
                                B: {item.trade_cycle_buy_quantity}/
                                {item.master_buy_quantity * effectiveMultiplier} • S:{" "}
                                {item.trade_cycle_sell_quantity}/
                                {item.master_sell_quantity * effectiveMultiplier} (Net equal)
                              </span>
                            </div>
                            <span className="text-xs opacity-60">No action</span>
                          </div>
                        );
                      }

                      const diffActual = targetNetActual - tcNetActual;
                      const baseQty = Math.abs(diffActual) / (effectiveMultiplier || 1);
                      if (baseQty <= 0) return null;

                      const displayQty = Math.abs(diffActual);
                      const actionKey = diffActual > 0
                        ? `${cycle.id}-${item.instrument}-BUY`
                        : `${cycle.id}-${item.instrument}-SELL`;

                      return (
                        <div
                          key={`qty-${item.instrument}`}
                          className="flex flex-wrap items-center justify-between gap-2"
                        >
                          <div className="flex flex-col">
                            <span className="badge badge-info badge-outline">
                              {item.user_instrument || item.instrument}
                            </span>
                            <span className="text-xs opacity-70 mt-1">
                              B: {item.trade_cycle_buy_quantity}/{item.master_buy_quantity} • S:{" "}
                              {item.trade_cycle_sell_quantity}/{item.master_sell_quantity} (Net: {tcNetActual} → {targetNetActual})
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {diffActual > 0 ? (
                              <button
                                className="btn btn-xs btn-primary"
                                onClick={() =>
                                  handlePlaceCompareOrder(
                                    cycle,
                                    item.instrument,
                                    "BUY",
                                    Math.round(baseQty),
                                    item.exchange
                                  )
                                }
                                disabled={placingCompareOrder === actionKey || completedOrders.has(actionKey)}
                              >
                                {placingCompareOrder === actionKey ? (
                                  <span className="loading loading-spinner loading-xs"></span>
                                ) : completedOrders.has(actionKey) ? (
                                  "✓ Placed"
                                ) : (
                                  `Buy ${displayQty}`
                                )}
                              </button>
                            ) : (
                              <button
                                className="btn btn-xs btn-secondary"
                                onClick={() =>
                                  handlePlaceCompareOrder(
                                    cycle,
                                    item.instrument,
                                    "SELL",
                                    Math.round(baseQty),
                                    item.exchange
                                  )
                                }
                                disabled={placingCompareOrder === actionKey || completedOrders.has(actionKey)}
                              >
                                {placingCompareOrder === actionKey ? (
                                  <span className="loading loading-spinner loading-xs"></span>
                                ) : completedOrders.has(actionKey) ? (
                                  "✓ Placed"
                                ) : (
                                  `Sell ${displayQty}`
                                )}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="opacity-60">None</div>
                )}
              </div>
            </div>

            <div className="modal-action">
              {(() => {
                const cycle = trade_cycles.find((c) => c.id === compareModalCycleId);
                const matchAllItems = cycle ? getMatchAllItems(cycle.id) : [];
                return (
                  <>
                    {matchAllItems.length > 0 && (
                      <button
                        className="btn btn-primary"
                        onClick={() => cycle && handlePlaceMatchAll(cycle)}
                        disabled={placingMatchAllCycleId === compareModalCycleId}
                      >
                        {placingMatchAllCycleId === compareModalCycleId ? (
                          <span className="loading loading-spinner loading-sm"></span>
                        ) : (
                          `Match All (${matchAllItems.length} order${matchAllItems.length !== 1 ? "s" : ""})`
                        )}
                      </button>
                    )}
                    <button className="btn" onClick={() => setCompareModalCycleId(null)}>
                      Close
                    </button>
                  </>
                );
              })()}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
