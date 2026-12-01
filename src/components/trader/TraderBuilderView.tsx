"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AsyncSelect from "react-select/async";
import type { StylesConfig } from "react-select";
import {
  Check,
  ChevronDown,
  Minus,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Zap,
} from "lucide-react";
import useAlert from "@/hooks/useAlert";
import { authFetch } from "@/utils/api";
import { formatDateOnly } from "@/utils/formatDate";
import {
  activateTraderBuilder,
  checkTraderBuilder,
  createTraderBuilder,
  createTraderLeg,
  deleteTraderBuilder,
  listTraderBuilders,
  listTraderSuperGroups,
  listTraderTemplates,
  refreshTraderBuilder,
  updateTraderBuilder,
  updateTraderLeg,
} from "@/services/trader";
import type { BuilderTab, MarketViewOption, TraderSuperGroup } from "@/types/trader";
import type {
  BuilderLeg,
  BuilderLegUpdate,
  LegPresetConfig,
  StrategyBuilder,
  StrategyTemplate,
} from "@/types/builder";

const VIEW_OPTIONS: { id: MarketViewOption; label: string }[] = [
  { id: "BULLISH", label: "Bullish" },
  { id: "BEARISH", label: "Bearish" },
  { id: "NEUTRAL", label: "Neutral" },
  { id: "OTHER", label: "Other" },
  { id: "CUSTOM", label: "Custom" },
];

type UnderlyingOption = {
  label: string;
  value: string;
  token: string;
  lot_size: number;
};

const underlyingSelectStyles: StylesConfig<UnderlyingOption, false> = {
  control: (base, state) => ({
    ...base,
    minHeight: 36,
    backgroundColor: "var(--color-base-100)",
    borderColor: state.isFocused ? "var(--color-primary)" : "var(--color-base-300)",
    boxShadow: state.isFocused ? "0 0 0 1px var(--color-primary)" : "none",
    "&:hover": { borderColor: "var(--color-base-content)" },
  }),
  menu: (base) => ({
    ...base,
    backgroundColor: "var(--color-base-100)",
    border: "1px solid var(--color-base-300)",
    boxShadow: "0 4px 12px rgba(0,0,0,0.25)",
  }),
  menuPortal: (base) => ({ ...base, zIndex: 60 }),
  menuList: (base) => ({
    ...base,
    backgroundColor: "var(--color-base-100)",
  }),
  option: (base, state) => ({
    ...base,
    backgroundColor: state.isSelected
      ? "var(--color-primary)"
      : state.isFocused
        ? "var(--color-base-200)"
        : "transparent",
    color: state.isSelected ? "var(--color-primary-content)" : "var(--color-base-content)",
    cursor: "pointer",
  }),
  singleValue: (base) => ({
    ...base,
    color: "var(--color-base-content)",
  }),
  input: (base) => ({
    ...base,
    color: "var(--color-base-content)",
    backgroundColor: "transparent",
  }),
  placeholder: (base) => ({
    ...base,
    color: "color-mix(in oklch, var(--color-base-content) 45%, transparent)",
  }),
  indicatorSeparator: (base) => ({
    ...base,
    backgroundColor: "var(--color-base-300)",
  }),
  dropdownIndicator: (base) => ({
    ...base,
    color: "color-mix(in oklch, var(--color-base-content) 60%, transparent)",
  }),
  clearIndicator: (base) => ({
    ...base,
    color: "color-mix(in oklch, var(--color-base-content) 60%, transparent)",
    "&:hover": { color: "var(--color-error)" },
  }),
  noOptionsMessage: (base) => ({
    ...base,
    color: "var(--color-base-content)",
    backgroundColor: "var(--color-base-100)",
  }),
  loadingMessage: (base) => ({
    ...base,
    color: "var(--color-base-content)",
    backgroundColor: "var(--color-base-100)",
  }),
};

function calculateAtmStrike(currentPrice: number, strikeStep: number): number {
  if (!strikeStep) return 0;
  return Math.round(currentPrice / strikeStep) * strikeStep;
}

/** Every listed expiry through the next 4 calendar months, sorted ascending. */
function expiriesWithinMonths(expiries: string[], months = 4): string[] {
  const now = new Date();
  const cutoff = new Date(now.getFullYear(), now.getMonth() + months, 0);
  const cutoffIso = [
    cutoff.getFullYear(),
    String(cutoff.getMonth() + 1).padStart(2, "0"),
    String(cutoff.getDate()).padStart(2, "0"),
  ].join("-");
  const dates = new Set<string>();
  for (const raw of expiries) {
    if (!raw || raw.length < 10) continue;
    const iso = raw.slice(0, 10);
    if (iso <= cutoffIso) dates.add(iso);
  }
  return Array.from(dates).sort();
}

/** Last expiry date per calendar month, sorted ascending. */
function monthlyExpiriesFromList(expiries: string[]): string[] {
  const byMonth = new Map<string, string>();
  for (const d of expiries) {
    if (!d || d.length < 7) continue;
    byMonth.set(d.slice(0, 7), d);
  }
  return Array.from(byMonth.values()).sort();
}

function whenChoiceOptions(
  config: LegPresetConfig | null | undefined
): Record<string, string[]> {
  const map: Record<string, string[]> = {};
  for (const leg of config?.legs ?? []) {
    if (!leg.when) continue;
    for (const [key, values] of Object.entries(leg.when)) {
      const merged = new Set([...(map[key] ?? []), ...values]);
      map[key] = Array.from(merged).sort();
    }
  }
  return map;
}

function defaultWhenChoices(
  config: LegPresetConfig | null | undefined
): Record<string, string> {
  const defaults: Record<string, string> = {};
  for (const [key, values] of Object.entries(whenChoiceOptions(config))) {
    defaults[key] =
      key === "calendar_mode" && values.includes("PE") ? "PE" : (values[0] ?? "");
  }
  return defaults;
}

function statusTone(status: string): string {
  if (status === "ACTIVE") return "border-success/40 text-success bg-success/10";
  if (status === "CHECKING" || status === "PRECHECK" || status === "SAAS_CHECKING") {
    return "border-warning/40 text-warning bg-warning/10";
  }
  if (status === "INACTIVE" || status === "EXITED") {
    return "border-error/30 text-error bg-error/10";
  }
  return "border-base-300 text-base-content/60 bg-base-200/60";
}

function formatQuote(value: number | null | undefined): string {
  if (value == null || Number.isNaN(Number(value))) return "—";
  return Number(value).toFixed(2);
}

function LegRow({
  leg,
  onPatch,
}: {
  leg: BuilderLeg;
  onPatch: (legId: number, patch: BuilderLegUpdate) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [strikeOffset, setStrikeOffset] = useState(0);
  const step = Number(leg.strike_step);
  const canStep = Number.isFinite(step) && step > 0;
  const stepRef = useRef(step);
  const offsetRef = useRef(0);
  const baseRef = useRef({
    strike: Number(leg.strike),
    distance: Number(leg.strike_distance),
  });
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inflight = useRef(false);
  stepRef.current = step;

  const [, setStrikeSync] = useState(0);
  useEffect(() => {
    if (offsetRef.current !== 0) return;
    const strike = Number(leg.strike);
    const distance = Number(leg.strike_distance);
    if (
      baseRef.current.strike === strike &&
      baseRef.current.distance === distance
    ) {
      return;
    }
    baseRef.current = { strike, distance };
    setStrikeSync((n) => n + 1);
  }, [leg.strike, leg.strike_distance]);

  useEffect(() => {
    return () => {
      if (flushTimer.current) clearTimeout(flushTimer.current);
    };
  }, []);

  const run = async (patch: BuilderLegUpdate) => {
    if (saving || leg.id == null) return;
    setSaving(true);
    try {
      await onPatch(leg.id, patch);
    } catch {
      // handleLegPatch already reported the error.
    } finally {
      setSaving(false);
    }
  };

  const flushStrike = () => {
    if (leg.id == null) return;
    if (inflight.current) {
      if (flushTimer.current) clearTimeout(flushTimer.current);
      flushTimer.current = setTimeout(flushStrike, 250);
      return;
    }
    const sent = offsetRef.current;
    const stepNow = stepRef.current;
    if (!sent || !Number.isFinite(stepNow) || stepNow <= 0) return;
    const base = baseRef.current;
    inflight.current = true;
    void onPatch(leg.id, {
      strike_type: "FIXED",
      strike: base.strike + sent * stepNow,
      strike_distance: base.distance + sent,
    })
      .then(() => {
        if (offsetRef.current === sent) {
          baseRef.current = {
            strike: base.strike + sent * stepNow,
            distance: base.distance + sent,
          };
          offsetRef.current = 0;
          setStrikeOffset(0);
          return;
        }
        baseRef.current = {
          strike: base.strike + sent * stepNow,
          distance: base.distance + sent,
        };
        offsetRef.current -= sent;
        setStrikeOffset(offsetRef.current);
        if (flushTimer.current) clearTimeout(flushTimer.current);
        flushTimer.current = setTimeout(flushStrike, 250);
      })
      .catch(() => {
        // handleLegPatch already reported the error; keep the stepped strike on screen.
      })
      .finally(() => {
        inflight.current = false;
      });
  };

  const stepStrike = (direction: 1 | -1) => {
    if (!canStep || leg.id == null) return;
    const next = offsetRef.current + direction;
    offsetRef.current = next;
    setStrikeOffset(next);
    if (flushTimer.current) clearTimeout(flushTimer.current);
    flushTimer.current = setTimeout(flushStrike, 450);
  };

  const shownStrike = baseRef.current.strike + strikeOffset * (canStep ? step : 0);
  const shownDistance = baseRef.current.distance + strikeOffset;
  const strikePending = strikeOffset !== 0;

  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-lg border border-base-300/80 bg-base-200/40 px-3 py-2.5 sm:grid-cols-3 lg:grid-cols-7">
      <div>
        <p className="text-[10px] uppercase tracking-wide text-base-content/45">Leg</p>
        <p className="text-sm font-medium tabular-nums">{leg.leg_index}</p>
      </div>
      <div>
        <p className="text-[10px] uppercase tracking-wide text-base-content/45">Symbol</p>
        <p className="truncate text-sm font-medium">{leg.symbol}</p>
      </div>
      <div>
        <p className="text-[10px] uppercase tracking-wide text-base-content/45">Side</p>
        <div className="mt-0.5 flex flex-wrap gap-1">
          <button
            type="button"
            className={`rounded px-1.5 py-0.5 text-xs font-medium ${
              leg.action === "BUY"
                ? "bg-primary/15 text-primary"
                : "bg-warning/15 text-warning"
            }`}
            title="Toggle buy / sell"
            disabled={saving}
            onClick={() =>
              void run({ action: leg.action === "BUY" ? "SELL" : "BUY" })
            }
          >
            {leg.action}
          </button>
          <button
            type="button"
            className={`rounded px-1.5 py-0.5 text-xs font-medium ${
              leg.option_type === "CE"
                ? "bg-success/15 text-success"
                : "bg-error/15 text-error"
            }`}
            title="Toggle CE / PE"
            disabled={saving}
            onClick={() =>
              void run({ option_type: leg.option_type === "CE" ? "PE" : "CE" })
            }
          >
            {leg.option_type}
          </button>
        </div>
      </div>
      <div>
        <p className="text-[10px] uppercase tracking-wide text-base-content/45">Strike</p>
        <div className="mt-0.5 flex items-center gap-1">
          <button
            type="button"
            className="btn btn-ghost btn-xs btn-square"
            title={`Down one strike step (${step || "—"})`}
            disabled={!canStep}
            onClick={() => stepStrike(-1)}
          >
            <Minus className="h-3 w-3" />
          </button>
          <p className="text-sm font-medium tabular-nums">{shownStrike}</p>
          <button
            type="button"
            className="btn btn-ghost btn-xs btn-square"
            title={`Up one strike step (${step || "—"})`}
            disabled={!canStep}
            onClick={() => stepStrike(1)}
          >
            <Plus className="h-3 w-3" />
          </button>
        </div>
        <p className="text-[10px] text-base-content/45">
          {strikePending ? "FIXED" : leg.strike_type} ·{" "}
          {shownDistance > 0 ? `+${shownDistance}` : shownDistance}
        </p>
      </div>
      <div>
        <p className="text-[10px] uppercase tracking-wide text-base-content/45">Expiry</p>
        <p className="text-sm tabular-nums">{formatDateOnly(leg.expiry)}</p>
      </div>
      <div>
        <p className="text-[10px] uppercase tracking-wide text-base-content/45">Price</p>
        <p
          className={`text-sm font-medium tabular-nums ${
            strikePending ? "text-base-content/40" : ""
          }`}
        >
          {strikePending ? "…" : formatQuote(leg.price)}
        </p>
      </div>
      <div>
        <p className="text-[10px] uppercase tracking-wide text-base-content/45">Bid / Ask</p>
        <p
          className={`text-sm tabular-nums ${strikePending ? "text-base-content/40" : ""}`}
        >
          {strikePending ? "…" : `${formatQuote(leg.bid)} / ${formatQuote(leg.ask)}`}
        </p>
      </div>
    </div>
  );
}

function BuilderCard({
  builder,
  onRefresh,
  onEdit,
  onDelete,
  onPatchLeg,
  onAddLeg,
}: {
  builder: StrategyBuilder;
  onRefresh: (id: number) => Promise<void>;
  onEdit: (builder: StrategyBuilder) => void;
  onDelete: (id: number) => Promise<void>;
  onPatchLeg: (builderId: number, legId: number, patch: BuilderLegUpdate) => Promise<void>;
  onAddLeg: (builder: StrategyBuilder) => Promise<void>;
}) {
  const [legsOpen, setLegsOpen] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [addingLeg, setAddingLeg] = useState(false);
  const legs = useMemo(
    () => [...(builder.builder_legs ?? [])].sort((a, b) => a.leg_index - b.leg_index),
    [builder.builder_legs]
  );

  return (
    <article className="overflow-hidden rounded-2xl border border-base-300/80 bg-base-100/90 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-base-300/70 px-4 py-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate text-base font-semibold tracking-tight">{builder.name}</h3>
            <span className="font-mono text-xs text-base-content/40">#{builder.id}</span>
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${statusTone(
                builder.status
              )}`}
            >
              {builder.status}
            </span>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-base-content/55">
            <span>{builder.exchange}</span>
            <span className="tabular-nums">Entry {builder.entry_ws}%</span>
            <span className="tabular-nums">Exit {builder.exit_ws}%</span>
            <span className="tabular-nums">
              Calc{" "}
              {builder.calculated_ws != null
                ? `${Number(builder.calculated_ws).toFixed(2)}%`
                : "—"}
            </span>
            <span className="tabular-nums">
              Margin {Number(builder.margin_required || 0).toLocaleString("en-IN")}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            className={`btn btn-ghost btn-xs btn-square ${refreshing ? "animate-spin" : ""}`}
            title="Refresh"
            onClick={() => {
              setRefreshing(true);
              void onRefresh(builder.id).finally(() => setRefreshing(false));
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-xs btn-square"
            title="Edit"
            onClick={() => onEdit(builder)}
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-xs btn-square text-error"
            title="Delete"
            disabled={deleting}
            onClick={() => {
              if (!confirm(`Delete builder "${builder.name}"?`)) return;
              setDeleting(true);
              void onDelete(builder.id).finally(() => setDeleting(false));
            }}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="px-4 py-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <button
            type="button"
            className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-base-content/50"
            onClick={() => setLegsOpen((v) => !v)}
          >
            <ChevronDown
              className={`h-3.5 w-3.5 transition-transform ${legsOpen ? "rotate-180" : ""}`}
            />
            Legs ({legs.length})
          </button>
          <button
            type="button"
            className="btn btn-outline btn-xs gap-1"
            disabled={addingLeg}
            onClick={() => {
              setAddingLeg(true);
              void onAddLeg(builder).finally(() => setAddingLeg(false));
            }}
          >
            {addingLeg ? (
              <span className="loading loading-spinner loading-xs" />
            ) : (
              <Plus className="h-3 w-3" />
            )}
            Add leg
          </button>
        </div>
        {legsOpen ? (
          legs.length ? (
            <div className="space-y-1.5">
              {legs.map((leg, i) => (
                <LegRow
                  key={leg.id ?? `leg-${builder.id}-${i}`}
                  leg={leg}
                  onPatch={(legId, patch) => onPatchLeg(builder.id, legId, patch)}
                />
              ))}
            </div>
          ) : (
            <p className="rounded-lg bg-base-200/50 py-4 text-center text-xs italic text-base-content/45">
              No legs configured
            </p>
          )
        ) : null}
      </div>
    </article>
  );
}

export default function TraderBuilderView() {
  const alert = useAlert();
  const [tab, setTab] = useState<BuilderTab>("create");
  const [builders, setBuilders] = useState<StrategyBuilder[]>([]);
  const [loading, setLoading] = useState(false);
  const [marketView, setMarketView] = useState<MarketViewOption>("BULLISH");
  const [templates, setTemplates] = useState<StrategyTemplate[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<number | null>(null);
  const [underlying, setUnderlying] = useState<UnderlyingOption | null>(null);
  const [strikeStep, setStrikeStep] = useState(50);
  const [atmStrike, setAtmStrike] = useState<number | null>(null);
  const [lots, setLots] = useState(1);
  const [expiryOptions, setExpiryOptions] = useState<string[]>([]);
  const [expiry, setExpiry] = useState("");
  const [nearExpiry, setNearExpiry] = useState("");
  const [farExpiry, setFarExpiry] = useState("");
  const [whenChoices, setWhenChoices] = useState<Record<string, string>>({});
  const [marginRequired, setMarginRequired] = useState(100000);
  const [entryWs, setEntryWs] = useState(-10);
  const [exitWs, setExitWs] = useState(10);
  const [busy, setBusy] = useState<"check" | "activate" | "add" | null>(null);
  const [createdBuilder, setCreatedBuilder] = useState<StrategyBuilder | null>(null);
  const [editing, setEditing] = useState<StrategyBuilder | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [editForm, setEditForm] = useState({
    name: "",
    entry_ws: 0,
    exit_ws: 0,
    margin_required: 0,
    status: "PRECHECK",
    trader_supergroup_ids: [] as number[],
  });
  const [supergroups, setSupergroups] = useState<TraderSuperGroup[]>([]);
  const [loadingSupergroups, setLoadingSupergroups] = useState(false);
  const [selectedSupergroupIds, setSelectedSupergroupIds] = useState<number[]>([]);
  const selectionReq = useRef(0);
  const pendingCreate = useRef<Promise<StrategyBuilder> | null>(null);

  const selectedTemplate = useMemo(
    () => templates.find((t) => t.id === selectedTemplateId) ?? null,
    [templates, selectedTemplateId]
  );
  const presetInputs = selectedTemplate?.leg_preset_config?.inputs ?? [];
  const whenOptions = useMemo(
    () => whenChoiceOptions(selectedTemplate?.leg_preset_config),
    [selectedTemplate]
  );

  const loadList = useCallback(async () => {
    if (tab === "create") return;
    setLoading(true);
    try {
      const data = await listTraderBuilders({ tab, pageSize: 50 });
      setBuilders(data.results ?? []);
    } catch (e) {
      alert.error(e instanceof Error ? e.message : "Failed to load builders");
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    let cancelled = false;
    async function loadSupergroups() {
      setLoadingSupergroups(true);
      try {
        const rows = await listTraderSuperGroups();
        if (!cancelled) setSupergroups(rows);
      } catch (e) {
        if (!cancelled) {
          alert.error(e instanceof Error ? e.message : "Failed to load supergroups");
        }
      } finally {
        if (!cancelled) setLoadingSupergroups(false);
      }
    }
    void loadSupergroups();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function loadTemplates() {
      if (marketView === "CUSTOM") {
        setTemplates([]);
        setSelectedTemplateId(null);
        return;
      }
      try {
        const rows = await listTraderTemplates(marketView);
        if (cancelled) return;
        setTemplates(rows);
        setSelectedTemplateId(rows[0]?.id ?? null);
        if (rows[0]?.minimum_capital) setMarginRequired(rows[0].minimum_capital);
      } catch (e) {
        if (!cancelled) {
          alert.error(e instanceof Error ? e.message : "Failed to load templates");
        }
      }
    }
    void loadTemplates();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marketView]);

  useEffect(() => {
    setWhenChoices(defaultWhenChoices(selectedTemplate?.leg_preset_config));
  }, [selectedTemplate]);

  useEffect(() => {
    const inputs = selectedTemplate?.leg_preset_config?.inputs ?? [];
    const needsExpiry = inputs.includes("expiry");
    const needsNear = inputs.includes("near_expiry");
    const needsFar = inputs.includes("far_expiry");
    if (!underlying || (!needsExpiry && !needsNear && !needsFar)) {
      setExpiryOptions([]);
      setExpiry("");
      setNearExpiry("");
      setFarExpiry("");
      return;
    }

    const symbol = underlying.value.split(" ")[0] || underlying.value;
    let cancelled = false;
    async function loadExpiries() {
      try {
        const exRes = await authFetch(
          "optionchain/expiries/",
          {},
          { underlying_symbol: symbol, exchange: "NFO" }
        );
        const exData = exRes.ok ? await exRes.json() : {};
        const list: string[] = Array.isArray(exData.expiries) ? exData.expiries : [];
        const listed = expiriesWithinMonths(list);
        const monthlies = monthlyExpiriesFromList(listed);
        if (cancelled) return;
        setExpiryOptions(listed);
        setExpiry(needsExpiry ? (listed[0] ?? "") : "");
        setNearExpiry(needsNear ? (listed[0] ?? "") : "");
        setFarExpiry(needsFar ? (monthlies[1] ?? listed[1] ?? "") : "");
      } catch {
        if (cancelled) return;
        setExpiryOptions([]);
        setExpiry("");
        setNearExpiry("");
        setFarExpiry("");
      }
    }
    void loadExpiries();
    return () => {
      cancelled = true;
    };
  }, [underlying, selectedTemplate]);

  const loadUnderlyingOptions = async (inputValue: string) => {
    if (!inputValue) return [];
    try {
      const response = await authFetch(
        `market/instruments/search/?instrument_type=EQ&q=${encodeURIComponent(inputValue)}`
      );
      if (!response.ok) return [];
      const data = await response.json();
      return (Array.isArray(data) ? data : []).map(
        (item: {
          tradingsymbol: string;
          name: string;
          exchange: string;
          instrument_token: number;
          lot_size: number;
        }) => ({
          label: `${item.tradingsymbol} - ${item.name} - ${item.exchange}`,
          value: item.tradingsymbol,
          token: String(item.instrument_token),
          lot_size: item.lot_size || 1,
        })
      );
    } catch {
      return [];
    }
  };

  const handleUnderlyingChange = async (option: UnderlyingOption | null) => {
    const req = ++selectionReq.current;
    setUnderlying(option);
    setCreatedBuilder(null);
    setAtmStrike(null);
    if (!option) return;

    const symbol = option.value.split(" ")[0] || option.value;
    let step = strikeStep;
    try {
      const stepRes = await authFetch(`market/get/${encodeURIComponent(symbol)}`);
      if (stepRes.ok) {
        const data = await stepRes.json();
        const next = Number(data.strike_step);
        if (Number.isFinite(next) && next > 0) step = next;
      }
    } catch {
      // keep step
    }
    if (req !== selectionReq.current) return;
    setStrikeStep(step);

    let atm: number | null = null;
    try {
      const quoteRes = await authFetch("market/quotes/", {}, { instruments: option.token });
      if (quoteRes.ok) {
        const payload = await quoteRes.json();
        const quote = payload?.data?.[option.token];
        const spot = Number(quote?.last_price ?? quote?.ltp);
        if (Number.isFinite(spot) && spot > 0) atm = calculateAtmStrike(spot, step);
      }
    } catch {
      // ATM stays unset
    }
    if (req !== selectionReq.current) return;
    if (atm != null) setAtmStrike(atm);

    const inputs = selectedTemplate?.leg_preset_config?.inputs ?? [];
    const needsExpiry = inputs.includes("expiry") || !selectedTemplate?.leg_preset_config;
    const needsNear = inputs.includes("near_expiry");
    const needsFar = inputs.includes("far_expiry");
    let listed: string[] = [];
    let monthlies: string[] = [];
    if (needsExpiry || needsNear || needsFar) {
      try {
        const exRes = await authFetch(
          "optionchain/expiries/",
          {},
          { underlying_symbol: symbol, exchange: "NFO" }
        );
        const exData = exRes.ok ? await exRes.json() : {};
        const list: string[] = Array.isArray(exData.expiries) ? exData.expiries : [];
        listed = expiriesWithinMonths(list);
        monthlies = monthlyExpiriesFromList(listed);
      } catch {
        listed = [];
      }
    }
    if (req !== selectionReq.current) return;
    const nextExpiry = needsExpiry ? (listed[0] ?? "") : "";
    const nextNear = needsNear ? (listed[0] ?? "") : "";
    const nextFar = needsFar ? (monthlies[1] ?? listed[1] ?? "") : "";
    setExpiryOptions(listed);
    setExpiry(nextExpiry);
    setNearExpiry(nextNear);
    setFarExpiry(nextFar);

    if (!selectedTemplateId || atm == null || atm <= 0) {
      if (selectedTemplateId && (atm == null || atm <= 0)) {
        alert.error("ATM strike unavailable — reselect underlying");
      }
      return;
    }

    const templateName = selectedTemplate?.name?.trim() || "Custom";
    const payload: Record<string, unknown> = {
      name: `${templateName} - ${symbol}`,
      exchange: "NFO",
      status: "PRECHECK",
      entry_ws: entryWs,
      exit_ws: exitWs,
      exit_pnl: 100,
      entry_condition: "LESS",
      margin_required: marginRequired,
      strategy_template_id: selectedTemplateId,
      supergroup_ids: [],
      trader_supergroup_ids: selectedSupergroupIds,
    };
    if (selectedTemplate?.leg_preset_config) {
      if (needsExpiry && !nextExpiry) {
        alert.error("No expiry listed for this underlying");
        return;
      }
      if (needsNear && !nextNear) {
        alert.error("No near expiry listed for this underlying");
        return;
      }
      if (needsFar && !nextFar) {
        alert.error("No far expiry listed for this underlying");
        return;
      }
      const preset: Record<string, unknown> = {
        symbol,
        token: option.token,
        strike_step: step,
        lot_size: option.lot_size || 1,
        lots,
        atm_strike: atm,
        strike_distance: 0,
      };
      if (inputs.includes("expiry")) preset.expiry = nextExpiry;
      if (inputs.includes("near_expiry")) preset.near_expiry = nextNear;
      if (inputs.includes("far_expiry")) preset.far_expiry = nextFar;
      for (const [key, value] of Object.entries(whenChoices)) {
        if (!value) {
          alert.error(`Select ${key.replaceAll("_", " ")}`);
          return;
        }
        preset[key] = value;
      }
      payload.leg_preset = preset;
    }

    const job = (async () => {
      const created = await createTraderBuilder(payload as never);
      if (!selectedTemplate?.leg_preset_config) {
        if (!nextExpiry) throw new Error("No expiry listed for this underlying");
        const lotSize = option.lot_size || 1;
        await createTraderLeg({
          strategy_builder_id: created.id,
          leg_index: 1,
          strike_type: "FIXED",
          strike_step: step,
          strike_distance: 0,
          strike: atm,
          token: option.token,
          symbol,
          expiry: nextExpiry,
          option_type: "CE",
          action: "BUY",
          price: 0,
          quantity: lotSize * Math.max(1, lots),
          lot_size: lotSize,
          exchange: "NFO",
        });
      }
      try {
        return await refreshTraderBuilder(created.id);
      } catch {
        return created;
      }
    })();
    pendingCreate.current = job;
    try {
      const ready = await job;
      if (req !== selectionReq.current) return;
      setCreatedBuilder(ready);
    } catch (e) {
      if (req === selectionReq.current) {
        alert.error(e instanceof Error ? e.message : "Failed to create legs");
      }
    } finally {
      if (pendingCreate.current === job) pendingCreate.current = null;
    }
  };

  const buildPayload = () => {
    const symbol = underlying?.value?.split(" ")[0] || underlying?.value || "";
    const templateName = selectedTemplate?.name?.trim() || "Custom";
    const name = symbol ? `${templateName} - ${symbol}` : templateName;
    const payload: Record<string, unknown> = {
      name,
      exchange: "NFO",
      status: "PRECHECK",
      entry_ws: entryWs,
      exit_ws: exitWs,
      exit_pnl: 100,
      entry_condition: "LESS",
      margin_required: marginRequired,
      strategy_template_id: selectedTemplateId,
      supergroup_ids: [],
      trader_supergroup_ids: selectedSupergroupIds,
    };
    if (selectedTemplate?.leg_preset_config && underlying) {
      if (atmStrike == null || atmStrike <= 0) {
        throw new Error("ATM strike unavailable — reselect underlying");
      }
      const preset: Record<string, unknown> = {
        symbol,
        token: underlying.token,
        strike_step: strikeStep,
        lot_size: underlying.lot_size || 1,
        lots,
        atm_strike: atmStrike,
        strike_distance: 0,
      };
      if (presetInputs.includes("expiry")) {
        if (!expiry) throw new Error("Select an expiry");
        preset.expiry = expiry;
      }
      if (presetInputs.includes("near_expiry")) {
        if (!nearExpiry) throw new Error("Select a near expiry");
        preset.near_expiry = nearExpiry;
      }
      if (presetInputs.includes("far_expiry")) {
        if (!farExpiry) throw new Error("Select a far expiry");
        preset.far_expiry = farExpiry;
      }
      for (const [key, value] of Object.entries(whenChoices)) {
        if (!value) throw new Error(`Select ${key.replaceAll("_", " ")}`);
        preset[key] = value;
      }
      payload.leg_preset = preset;
    }
    return payload;
  };

  const ensureBuilder = async (): Promise<StrategyBuilder> => {
    if (createdBuilder) return createdBuilder;
    if (pendingCreate.current) return pendingCreate.current;
    if (marketView !== "CUSTOM" && !selectedTemplateId) {
      throw new Error("Select a template first");
    }
    if (!underlying) throw new Error("Select an underlying first");
    const created = await createTraderBuilder(buildPayload() as never);
    setCreatedBuilder(created);
    return created;
  };

  const appendAtmLeg = async (builder: StrategyBuilder, useForm: boolean) => {
    const existing = [...(builder.builder_legs ?? [])].sort(
      (a, b) => a.leg_index - b.leg_index
    );
    const sample = existing[0];
    if (!useForm && !sample) {
      throw new Error("Add the first leg from Create");
    }
    const step = Number(sample?.strike_step) || strikeStep;
    const legSymbol = useForm
      ? underlying?.value?.split(" ")[0] || underlying?.value || sample?.symbol || ""
      : sample?.symbol || "";
    const token = useForm ? underlying?.token || sample?.token || "" : sample?.token || "";
    let chosenExpiry = (
      (useForm ? expiry || nearExpiry : "") ||
      sample?.expiry ||
      (useForm ? expiryOptions[0] : "") ||
      ""
    ).slice(0, 10);
    if (!chosenExpiry && legSymbol) {
      const exRes = await authFetch(
        "optionchain/expiries/",
        {},
        { underlying_symbol: legSymbol, exchange: "NFO" }
      );
      const exData = exRes.ok ? await exRes.json() : {};
      const list: string[] = Array.isArray(exData.expiries) ? exData.expiries : [];
      chosenExpiry = (expiriesWithinMonths(list)[0] || "").slice(0, 10);
    }
    if (!legSymbol || !token) throw new Error("Select an underlying first");
    if (!chosenExpiry) throw new Error("Select an expiry");
    const atm =
      useForm && atmStrike != null && atmStrike > 0
        ? atmStrike
        : sample
          ? Number(sample.strike) - Number(sample.strike_distance) * step
          : 0;
    if (!Number.isFinite(atm) || atm <= 0) {
      throw new Error("ATM strike unavailable — reselect underlying");
    }
    const lotSize = (useForm ? underlying?.lot_size : 0) || sample?.lot_size || 1;
    const created = await createTraderLeg({
      strategy_builder_id: builder.id,
      leg_index: existing.length + 1,
      strike_type: "FIXED",
      strike_step: step,
      strike_distance: 0,
      strike: atm,
      token,
      symbol: legSymbol,
      expiry: chosenExpiry,
      option_type: "CE",
      action: "BUY",
      price: 0,
      quantity: useForm ? lotSize * Math.max(1, lots) : sample?.quantity || lotSize,
      lot_size: lotSize,
      exchange: sample?.exchange || "NFO",
    });
    try {
      applyBuilder(await refreshTraderBuilder(builder.id));
    } catch (e) {
      applyBuilder({
        ...builder,
        builder_legs: [...existing, created],
      });
      throw new Error(e instanceof Error ? e.message : "Leg added, quote refresh failed");
    }
  };

  const handleAddLeg = async (builder?: StrategyBuilder) => {
    if (!builder) setBusy("add");
    try {
      const target = builder ?? (await ensureBuilder());
      await appendAtmLeg(target, !builder);
      alert.success("Leg added");
    } catch (e) {
      alert.error(e instanceof Error ? e.message : "Add leg failed");
    } finally {
      if (!builder) setBusy(null);
    }
  };

  const handleCheckFirst = async () => {
    setBusy("check");
    try {
      const builder = await ensureBuilder();
      const updated = await checkTraderBuilder(builder.id);
      setCreatedBuilder(updated);
      alert.success("Builder is checking");
    } catch (e) {
      alert.error(e instanceof Error ? e.message : "Check failed");
    } finally {
      setBusy(null);
    }
  };

  const handleActivate = async () => {
    if (selectedSupergroupIds.length === 0) {
      alert.error("Select at least one supergroup before activating");
      return;
    }
    setBusy("activate");
    try {
      let builder = await ensureBuilder();
      const currentIds = builder.trader_supergroup_ids ?? [];
      const same =
        currentIds.length === selectedSupergroupIds.length &&
        selectedSupergroupIds.every((id) => currentIds.includes(id));
      if (!same) {
        builder = await updateTraderBuilder(builder.id, {
          trader_supergroup_ids: selectedSupergroupIds,
        });
        setCreatedBuilder(builder);
      }
      const updated = await activateTraderBuilder(builder.id);
      setCreatedBuilder(updated);
      alert.success("Strategy created");
      setTab("active");
    } catch (e) {
      alert.error(e instanceof Error ? e.message : "Activate failed");
    } finally {
      setBusy(null);
    }
  };

  const toggleSupergroup = async (groupId: number, checked: boolean) => {
    const next = checked
      ? [...selectedSupergroupIds, groupId]
      : selectedSupergroupIds.filter((id) => id !== groupId);
    setSelectedSupergroupIds(next);
    if (!createdBuilder) return;
    try {
      const updated = await updateTraderBuilder(createdBuilder.id, {
        trader_supergroup_ids: next,
      });
      setCreatedBuilder(updated);
    } catch (e) {
      setSelectedSupergroupIds(selectedSupergroupIds);
      alert.error(e instanceof Error ? e.message : "Failed to update supergroups");
    }
  };

  const openEdit = (builder: StrategyBuilder) => {
    setEditing(builder);
    setEditForm({
      name: builder.name,
      entry_ws: Number(builder.entry_ws),
      exit_ws: Number(builder.exit_ws),
      margin_required: Number(builder.margin_required),
      status: builder.status,
      trader_supergroup_ids: [...(builder.trader_supergroup_ids ?? [])],
    });
  };

  const saveEdit = async () => {
    if (!editing) return;
    setEditBusy(true);
    try {
      const updated = await updateTraderBuilder(editing.id, {
        name: editForm.name,
        entry_ws: editForm.entry_ws,
        exit_ws: editForm.exit_ws,
        margin_required: editForm.margin_required,
        status: editForm.status,
        trader_supergroup_ids: editForm.trader_supergroup_ids,
      });
      setBuilders((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      if (createdBuilder?.id === updated.id) {
        setCreatedBuilder(updated);
        setSelectedSupergroupIds([...(updated.trader_supergroup_ids ?? [])]);
      }
      setEditing(null);
      alert.success("Builder updated");
    } catch (e) {
      alert.error(e instanceof Error ? e.message : "Update failed");
    } finally {
      setEditBusy(false);
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await deleteTraderBuilder(id);
      setBuilders((prev) => prev.filter((b) => b.id !== id));
      if (createdBuilder?.id === id) setCreatedBuilder(null);
      alert.success("Builder deleted");
    } catch (e) {
      alert.error(e instanceof Error ? e.message : "Delete failed");
    }
  };

  const applyBuilder = (updated: StrategyBuilder) => {
    setBuilders((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
    setCreatedBuilder((prev) => (prev?.id === updated.id ? updated : prev));
  };

  const handleRefresh = async (id: number) => {
    const updated = await refreshTraderBuilder(id);
    applyBuilder(updated);
  };

  const handleLegPatch = async (
    builderId: number,
    legId: number,
    patch: BuilderLegUpdate
  ) => {
    try {
      const updatedLeg = await updateTraderLeg(legId, patch);
      const merge = (builder: StrategyBuilder): StrategyBuilder => ({
        ...builder,
        builder_legs: (builder.builder_legs ?? []).map((row) =>
          row.id === updatedLeg.id
            ? {
                ...row,
                ...updatedLeg,
                bid: updatedLeg.bid ?? row.bid,
                ask: updatedLeg.ask ?? row.ask,
                spread: updatedLeg.spread ?? row.spread,
              }
            : row
        ),
      });
      setBuilders((prev) => prev.map((b) => (b.id === builderId ? merge(b) : b)));
      setCreatedBuilder((prev) => (prev?.id === builderId ? merge(prev) : prev));
      try {
        applyBuilder(await refreshTraderBuilder(builderId));
      } catch (e) {
        alert.error(
          e instanceof Error ? e.message : "Leg saved, quote refresh failed"
        );
      }
    } catch (e) {
      alert.error(e instanceof Error ? e.message : "Leg update failed");
      throw e;
    }
  };

  const previewLegs = useMemo(() => {
    const legs = [...(createdBuilder?.builder_legs ?? [])];
    legs.sort((a, b) => a.leg_index - b.leg_index);
    return legs;
  }, [createdBuilder]);

  return (
    <div className="flex h-full w-full flex-col gap-5 p-4 lg:p-6">
      <header className="relative z-10 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Builder</h1>
          <p className="mt-0.5 text-sm text-base-content/50">
            Create, check, and run strategies on your desk
          </p>
        </div>
        <div className="relative z-10 inline-flex rounded-xl border border-base-300 bg-base-100 p-1">
          {(
            [
              ["create", "Create"],
              ["active", "Active"],
              ["others", "Others"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`cursor-pointer rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors ${
                tab === id
                  ? "bg-base-300 text-base-content"
                  : "text-base-content/55 hover:bg-base-200/70 hover:text-base-content"
              }`}
              onClick={() => {
                setTab(id);
                if (id === "create") setCreatedBuilder(null);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      {tab === "create" ? (
        <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-2">
          <section className="space-y-4 rounded-2xl border border-base-300/80 bg-base-100/90 p-4 shadow-sm">
            <div className="flex flex-wrap gap-1.5">
              {VIEW_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`cursor-pointer rounded-full px-3 py-1 text-xs font-semibold tracking-wide transition-colors ${
                    marketView === opt.id
                      ? "bg-primary text-primary-content"
                      : "bg-base-200 text-base-content/65 hover:bg-base-300"
                  }`}
                  onClick={() => {
                    setMarketView(opt.id);
                    setCreatedBuilder(null);
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {marketView !== "CUSTOM" ? (
              <div className="flex w-full flex-col gap-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-base-content/45">
                  Template
                </span>
                <select
                  className="select select-bordered select-sm w-full"
                  value={selectedTemplateId ?? ""}
                  onChange={(e) => {
                    const id = e.target.value ? Number(e.target.value) : null;
                    setSelectedTemplateId(id);
                    const tmpl = templates.find((t) => t.id === id);
                    if (tmpl?.minimum_capital) setMarginRequired(tmpl.minimum_capital);
                    setCreatedBuilder(null);
                  }}
                >
                  <option value="">Select template…</option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div className="flex w-full flex-col gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-base-content/45">
                Underlying
              </span>
              <AsyncSelect
                cacheOptions
                defaultOptions={false}
                loadOptions={loadUnderlyingOptions}
                value={underlying}
                onChange={(opt) => {
                  void handleUnderlyingChange(opt as UnderlyingOption | null);
                }}
                placeholder="Search underlying…"
                classNamePrefix="react-select"
                className="w-full"
                menuPortalTarget={
                  typeof document !== "undefined" ? document.body : null
                }
                styles={underlyingSelectStyles}
              />
              {atmStrike != null ? (
                <span className="text-xs tabular-nums text-base-content/45">
                  ATM {atmStrike} · step {strikeStep}
                </span>
              ) : null}
            </div>

            {presetInputs.includes("expiry") ? (
              <div className="flex w-full flex-col gap-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-base-content/45">
                  Expiry
                </span>
                <select
                  className="select select-bordered select-sm w-full"
                  value={expiry}
                  disabled={!expiryOptions.length}
                  onChange={(e) => {
                    setExpiry(e.target.value);
                    setCreatedBuilder(null);
                  }}
                >
                  <option value="">
                    {expiryOptions.length ? "Select expiry…" : "Select underlying first"}
                  </option>
                  {expiryOptions.map((d) => (
                    <option key={d} value={d}>
                      {formatDateOnly(d)}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {presetInputs.includes("near_expiry") || presetInputs.includes("far_expiry") ? (
              <div className="grid grid-cols-2 gap-3">
                {presetInputs.includes("near_expiry") ? (
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-base-content/45">
                      Near expiry
                    </span>
                    <select
                      className="select select-bordered select-sm w-full"
                      value={nearExpiry}
                      disabled={!expiryOptions.length}
                      onChange={(e) => {
                        setNearExpiry(e.target.value);
                        setCreatedBuilder(null);
                      }}
                    >
                      <option value="">
                        {expiryOptions.length ? "Select…" : "Select underlying first"}
                      </option>
                      {expiryOptions.map((d) => (
                        <option key={`near-${d}`} value={d}>
                          {formatDateOnly(d)}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
                {presetInputs.includes("far_expiry") ? (
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-base-content/45">
                      Far expiry
                    </span>
                    <select
                      className="select select-bordered select-sm w-full"
                      value={farExpiry}
                      disabled={!expiryOptions.length}
                      onChange={(e) => {
                        setFarExpiry(e.target.value);
                        setCreatedBuilder(null);
                      }}
                    >
                      <option value="">
                        {expiryOptions.length ? "Select…" : "Select underlying first"}
                      </option>
                      {expiryOptions.map((d) => (
                        <option key={`far-${d}`} value={d}>
                          {formatDateOnly(d)}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
              </div>
            ) : null}

            {Object.entries(whenOptions).map(([key, values]) => (
              <div key={key} className="flex w-full flex-col gap-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-base-content/45">
                  {key === "calendar_mode" ? "Calendar legs" : key.replaceAll("_", " ")}
                </span>
                <select
                  className="select select-bordered select-sm w-full"
                  value={whenChoices[key] ?? ""}
                  onChange={(e) => {
                    setWhenChoices((prev) => ({ ...prev, [key]: e.target.value }));
                    setCreatedBuilder(null);
                  }}
                >
                  {values.map((value) => (
                    <option key={value} value={value}>
                      {key === "calendar_mode"
                        ? value === "CE"
                          ? "Call (CE)"
                          : value === "PE"
                            ? "Put (PE)"
                            : "Both CE and PE"
                        : value}
                    </option>
                  ))}
                </select>
              </div>
            ))}

            <div className="grid grid-cols-2 gap-3">
              {(
                [
                  ["Lots", lots, (v: number) => setLots(Math.max(1, v)), 1],
                  ["Margin", marginRequired, setMarginRequired, 0],
                  ["Entry WS %", entryWs, setEntryWs, undefined],
                  ["Exit WS %", exitWs, setExitWs, undefined],
                ] as const
              ).map(([label, value, setter, min]) => (
                <div key={label} className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-base-content/45">
                    {label}
                  </span>
                  <input
                    type="number"
                    min={min}
                    className="input input-bordered input-sm w-full"
                    value={value}
                    onChange={(e) =>
                      (setter as (n: number) => void)(Number(e.target.value) || 0)
                    }
                  />
                </div>
              ))}
            </div>

            <div className="flex w-full flex-col gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-base-content/45">
                Supergroups
              </span>
              <div className="h-28 overflow-y-auto rounded-btn border border-base-300 bg-base-100 p-2 space-y-1">
                {supergroups.length === 0 ? (
                  <p className="px-1 text-sm text-base-content/50">
                    {loadingSupergroups
                      ? "Loading supergroups…"
                      : "No supergroups yet — create one under Supergroups"}
                  </p>
                ) : (
                  supergroups.map((sg) => (
                    <label
                      key={sg.id}
                      className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 text-sm hover:bg-base-200"
                    >
                      <input
                        type="checkbox"
                        className="checkbox checkbox-xs checkbox-primary"
                        checked={selectedSupergroupIds.includes(sg.id)}
                        onChange={(e) => void toggleSupergroup(sg.id, e.target.checked)}
                        disabled={loadingSupergroups || busy != null}
                      />
                      <span>
                        {sg.name}
                        <span className="ml-1 text-xs text-base-content/45">
                          ({sg.profiles.length})
                        </span>
                      </span>
                    </label>
                  ))
                )}
              </div>
              <span className="text-xs text-base-content/50">
                Required to activate — strategy goes only to profiles in ticked groups
              </span>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              {createdBuilder ? (
                <>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() =>
                      void refreshTraderBuilder(createdBuilder.id).then(setCreatedBuilder)
                    }
                  >
                    Refresh
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => openEdit(createdBuilder)}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm text-error"
                    onClick={() => {
                      if (!confirm(`Delete builder "${createdBuilder.name}"?`)) return;
                      void handleDelete(createdBuilder.id);
                    }}
                  >
                    Delete
                  </button>
                </>
              ) : null}
            </div>

            {createdBuilder ? (
              <p className="text-xs tabular-nums text-base-content/50">
                #{createdBuilder.id} · {createdBuilder.status}
                {createdBuilder.calculated_ws != null
                  ? ` · spread ${Number(createdBuilder.calculated_ws).toFixed(2)}`
                  : ""}
              </p>
            ) : null}
          </section>

          <section className="flex min-h-0 flex-col rounded-2xl border border-base-300/80 bg-base-100/90 p-4 shadow-sm">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-base-content/45">
                Legs ({previewLegs.length})
              </h2>
              <button
                type="button"
                className="btn btn-outline btn-xs gap-1"
                disabled={busy != null}
                onClick={() => void handleAddLeg()}
              >
                {busy === "add" ? (
                  <span className="loading loading-spinner loading-xs" />
                ) : (
                  <Plus className="h-3 w-3" />
                )}
                Add leg
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {previewLegs.length === 0 ? (
                <div className="rounded-xl border border-dashed border-base-300 py-12 text-center text-sm text-base-content/45">
                  Select an underlying to create the legs.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {previewLegs.map((leg, i) => (
                    <LegRow
                      key={leg.id ?? `preview-${i}`}
                      leg={leg}
                      onPatch={(legId, patch) => {
                        if (!createdBuilder) return Promise.resolve();
                        return handleLegPatch(createdBuilder.id, legId, patch);
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
            <div className="mt-3 flex justify-end gap-2 border-t border-base-300/70 pt-3">
              <button
                type="button"
                className="btn btn-outline btn-sm gap-1.5"
                disabled={busy != null}
                onClick={() => void handleCheckFirst()}
              >
                {busy === "check" ? (
                  <span className="loading loading-spinner loading-xs" />
                ) : (
                  <Zap className="h-3.5 w-3.5" />
                )}
                Check
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm gap-1.5"
                disabled={busy != null}
                onClick={() => void handleActivate()}
              >
                {busy === "activate" ? (
                  <span className="loading loading-spinner loading-xs" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                Activate
              </button>
            </div>
          </section>
        </div>
      ) : loading ? (
        <div className="flex justify-center py-16">
          <span className="loading loading-spinner loading-md text-primary" />
        </div>
      ) : builders.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-base-300 bg-base-100/60 px-6 py-14 text-center text-sm text-base-content/50">
          No builders in this tab.
        </div>
      ) : (
        <div className="space-y-3">
          {builders.map((builder) => (
            <BuilderCard
              key={builder.id}
              builder={builder}
              onRefresh={handleRefresh}
              onEdit={openEdit}
              onDelete={handleDelete}
              onPatchLeg={handleLegPatch}
              onAddLeg={(builder) => handleAddLeg(builder)}
            />
          ))}
        </div>
      )}

      {editing ? (
        <dialog className="modal modal-open">
          <div className="modal-box max-w-md space-y-4">
            <h3 className="text-lg font-semibold">Edit builder #{editing.id}</h3>
            <div className="flex flex-col gap-1.5">
              <span className="text-xs text-base-content/60">Name</span>
              <input
                className="input input-bordered input-sm w-full"
                value={editForm.name}
                onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <span className="text-xs text-base-content/60">Entry WS %</span>
                <input
                  type="number"
                  className="input input-bordered input-sm w-full"
                  value={editForm.entry_ws}
                  onChange={(e) =>
                    setEditForm((f) => ({ ...f, entry_ws: Number(e.target.value) }))
                  }
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-xs text-base-content/60">Exit WS %</span>
                <input
                  type="number"
                  className="input input-bordered input-sm w-full"
                  value={editForm.exit_ws}
                  onChange={(e) =>
                    setEditForm((f) => ({ ...f, exit_ws: Number(e.target.value) }))
                  }
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-xs text-base-content/60">Margin</span>
                <input
                  type="number"
                  className="input input-bordered input-sm w-full"
                  value={editForm.margin_required}
                  onChange={(e) =>
                    setEditForm((f) => ({
                      ...f,
                      margin_required: Number(e.target.value),
                    }))
                  }
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-xs text-base-content/60">Status</span>
                <select
                  className="select select-bordered select-sm w-full"
                  value={editForm.status}
                  onChange={(e) =>
                    setEditForm((f) => ({ ...f, status: e.target.value }))
                  }
                >
                  {[
                    "PRECHECK",
                    "CHECKING",
                    "ACTIVE",
                    "EXIT_CHECKING",
                    "EXIT_STARTED",
                    "EXITED",
                    "INACTIVE",
                  ].map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="text-xs text-base-content/60">Supergroups</span>
              <div className="h-28 overflow-y-auto rounded-btn border border-base-300 bg-base-100 p-2 space-y-1">
                {supergroups.length === 0 ? (
                  <p className="px-1 text-sm text-base-content/50">
                    {loadingSupergroups ? "Loading…" : "No supergroups available"}
                  </p>
                ) : (
                  supergroups.map((sg) => (
                    <label
                      key={sg.id}
                      className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 text-sm hover:bg-base-200"
                    >
                      <input
                        type="checkbox"
                        className="checkbox checkbox-xs checkbox-primary"
                        checked={editForm.trader_supergroup_ids.includes(sg.id)}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setEditForm((f) => ({
                            ...f,
                            trader_supergroup_ids: checked
                              ? [...f.trader_supergroup_ids, sg.id]
                              : f.trader_supergroup_ids.filter((id) => id !== sg.id),
                          }));
                        }}
                      />
                      <span>
                        {sg.name}
                        <span className="ml-1 text-xs text-base-content/45">
                          ({sg.profiles.length})
                        </span>
                      </span>
                    </label>
                  ))
                )}
              </div>
            </div>
            <div className="modal-action">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setEditing(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={editBusy}
                onClick={() => void saveEdit()}
              >
                {editBusy ? (
                  <span className="loading loading-spinner loading-xs" />
                ) : null}
                Save
              </button>
            </div>
          </div>
          <form method="dialog" className="modal-backdrop">
            <button type="button" onClick={() => setEditing(null)}>
              close
            </button>
          </form>
        </dialog>
      ) : null}
    </div>
  );
}
