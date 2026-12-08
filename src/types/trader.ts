import type { StrategyBuilder, StrategyTemplate } from "@/types/builder";

export type TraderView = "builder" | "strategies" | "profiles" | "supergroups" | "alerts";
export type BuilderTab = "create" | "active" | "others";
export type MarketViewOption = "BULLISH" | "BEARISH" | "NEUTRAL" | "OTHER" | "CUSTOM";

export interface TraderProfile {
  id: number;
  user_id: number;
  username: string;
  first_name: string;
  last_name: string;
  broker_name?: string | null;
  margin_equity?: number | null;
  is_active: boolean;
  ready_for_trade: boolean;
  strategies_paused: boolean;
  risk_profile?: string | null;
}

export interface TraderSuperGroup {
  id: number;
  name: string;
  description: string;
  profiles: TraderProfile[];
  created_at: string;
  updated_at: string;
}

export interface TraderSubscription {
  id: number;
  client_id: number;
  client_username: string;
  client_first_name: string;
  status: "pending" | "active" | "ended" | string;
  profiles: TraderProfile[];
  created_at: string;
}

export interface TraderInvite {
  id: number;
  code: string;
  expires_at?: string | null;
  max_uses: number;
  use_count: number;
  created_at: string;
  join_path: string;
}

export interface AcceptInviteResult {
  subscription_id: number;
  status: string;
  trader_id: number;
  trader_username: string;
}

export interface TraderStrategyRow {
  id: number;
  name: string;
  description?: string | null;
  margin_required: number;
  created_at: string;
  is_active: boolean;
  builder_id?: number | null;
  builder_status?: string | null;
  completed: boolean;
  completed_at?: string | null;
  auto_match_count?: number;
  auto_match_max?: number | null;
  auto_approve_count?: number;
  auto_approve_max?: number | null;
  master_role?: string | null;
  wpnl_total?: number | string | null;
  mid_wpnl_total?: number | string | null;
  atm_spread?: number | string | null;
  atm_strike_spread?: number | string | null;
  famous_strike_spread?: number | string | null;
  straddle_level?: number | string | null;
  wpnl_updated_at?: string | null;
  spread_updated_at?: string | null;
  pnl_total?: number | string | null;
  pnl_updated_at?: string | null;
  margin_span?: number | string | null;
  margin_exposure?: number | string | null;
  margin_premium?: number | string | null;
  margin_total?: number | string | null;
  margin_blocked?: number | string | null;
  margin_updated_at?: string | null;
  greek_updated_at?: string | null;
  greek_spot_by_underlying?: Record<string, number> | null;
  greek_delta_by_underlying?: Record<string, number> | null;
  wpnl_spot_by_underlying?: Record<string, number> | null;
  spread_spot_by_underlying?: Record<string, number> | null;
  underlying_names?: string[];
  delta_band_min?: number | string | null;
  delta_band_max?: number | string | null;
  last_version?: number | null;
  last_approved?: boolean | null;
  last_completed?: boolean | null;
  position_mismatch_count?: number;
  position_mismatch_details?: {
    trade_cycle_id: number;
    client_name?: string;
    missing?: number;
    extra?: number;
    buy_mismatch?: number;
    sell_mismatch?: number;
  }[];
  position_mismatch_at?: string | null;
}

export interface TraderSpotSnapshot {
  underlying: string;
  spot_price: number | string;
  quoted_spot?: number | string | null;
  future_price?: number | string | null;
  future_expiry?: string | null;
  captured_at: string;
}

export interface TraderStrategyDetail {
  id: number;
  name: string;
  description?: string | null;
  margin_required?: number;
  exchange?: string;
  underlying_names?: string[];
  underlying_instrument_tokens?: Record<string, number>;
  multiplier_allowed?: boolean;
  created_at: string;
  source?: string | null;
  is_active: boolean;
  builder_id?: number | null;
  completed: boolean;
  completed_at?: string | null;
  trade_cycle_count?: number;
  adjustment_count?: number;
  leg_count?: number;
  wpnl_total?: number | string | null;
  mid_wpnl_total?: number | string | null;
  atm_spread?: number | string | null;
  atm_strike_spread?: number | string | null;
  famous_strike_spread?: number | string | null;
  straddle_level?: number | string | null;
  wpnl_updated_at?: string | null;
  spread_updated_at?: string | null;
  pnl_total?: number | string | null;
  pnl_updated_at?: string | null;
  latest_spot_snapshots?: TraderSpotSnapshot[];
  recent_spot_snapshots?: TraderSpotSnapshot[];
}

export interface TraderStrategyCounts {
  strategy_id: number;
  pending_orders_count: number;
  open_orders_count: number;
  trade_cycle_count: number;
}

export interface TraderPremiumNotionalAmounts {
  call_premium: number;
  put_premium: number;
  call_notional: number;
  put_notional: number;
  buy_call_premium?: number;
  buy_put_premium?: number;
  buy_call_notional?: number;
  buy_put_notional?: number;
  short_call_premium?: number;
  short_put_premium?: number;
  short_call_notional?: number;
  short_put_notional?: number;
}

export interface TraderPremiumNotional {
  strategy_id: number;
  master_trade_cycle_id: number | null;
  spot_by_underlying: Record<string, number>;
  by_expiry: (TraderPremiumNotionalAmounts & { expiry: string })[];
  totals: TraderPremiumNotionalAmounts;
}

export interface TraderStrategyLeg {
  id: number;
  leg_index: number;
  instrument: string;
  exchange: string;
  action: string;
  quantity: number;
  price: number | null;
  order_type: string;
  lot_size?: number | null;
}

export interface TraderStrategyPositions {
  strategy_id: number;
  adjustment_id: number | null;
  version?: number | null;
  legs: TraderStrategyLeg[];
}

export interface TraderAdjustment {
  id: number;
  version: number;
  title: string | null;
  notes?: string | null;
  approved: boolean;
  completed: boolean;
  spread?: number | string | null;
  created_at: string;
  legs: TraderStrategyLeg[];
}

export interface TraderTradeCycleRow {
  id: number;
  name: string;
  state: string;
  sub_state: string;
  is_master: boolean;
  locked_reason?: string | null;
  client?: { username?: string | null } | null;
  no_of_orders?: number;
  open_orders_count?: number;
  no_of_positions?: number;
  pnl_total?: number | null;
}

export interface TraderMetricSnapshot {
  id: number;
  created_at: string;
  pnl?: number | null;
  mid_pnl?: number | null;
  spread?: number | null;
  atm_strike_spread?: number | null;
  famous_strike_spread?: number | null;
  straddle_level?: number | null;
  margin_utilised?: number | null;
  spot?: Record<string, number> | null;
}

/** Live master-cycle PnL row pushed on ``ws/trader/live-pnl/``. */
export interface LivePnlRow {
  strategy_id: number;
  live_pnl: number;
  snapshot_pnl: number;
  snapshot_at: string | null;
  partial: boolean;
  /** Live underlying LTP by symbol, from Redis ticks on the same socket. */
  spots?: Record<string, number>;
}

export interface LivePnlMessage {
  type: "live_pnl";
  as_of: string;
  rows: LivePnlRow[];
}

export interface Paginated<T> {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
}

export type { StrategyBuilder, StrategyTemplate };
