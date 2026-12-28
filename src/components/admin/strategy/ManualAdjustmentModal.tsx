"use client";

import { useEffect, useRef, useState } from "react";
import { X, Plus, Minus, Trash2, Pencil, Check } from "lucide-react";
import { authFetch } from "@/utils/api";
import { formatBookExpiryDate } from "@/services/adjustments";
import useAlert from "@/hooks/useAlert";

export interface AdjustmentLeg {
    leg_index: number;
    action: string;
    instrument: string;
    quantity: number;
    price: number | null;
    order_type: string;
    exchange: string;
    lot_size: number;
    token: string;
}

export interface ManualAdjustmentInitialValues {
    title?: string;
    notes?: string;
    autoTrade?: boolean;
    exchange?: string;
    legs?: AdjustmentLeg[];
    expiry?: string;
    heading?: string;
    requireEntrySpread?: boolean;
}

interface Props {
    strategyId: number;
    underlyings?: string[];
    underlyingTokens?: Record<string, number>;
    initialValues?: ManualAdjustmentInitialValues;
    onClose: () => void;
    onSuccess: () => void;
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"] as const;

/** Wait until strike nudges pause, then validate and quote once. */
const STRIKE_QUOTE_DELAY_MS = 400;

/** Listed expiries in the next 4 calendar months, this month included. */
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

function isoToInstrumentExpiry(iso: string): string {
    const [year, month, day] = iso.slice(0, 10).split("-");
    const name = MONTHS[Number(month) - 1];
    if (!year || !name || !day) return "";
    return `${year.slice(-2)} ${name} ${day}`;
}

function instrumentExpiryToIso(expiry: string): string {
    const [yy, mon, dd] = expiry.trim().split(/\s+/);
    const month = MONTHS.indexOf((mon ?? "").toUpperCase() as (typeof MONTHS)[number]) + 1;
    const day = Number(dd);
    const yearNum = Number(yy);
    if (!month || !Number.isFinite(day) || !Number.isFinite(yearNum)) return "";
    const year = yearNum < 100 ? 2000 + yearNum : yearNum;
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function withCurrentExpiry(listed: string[], current: string): string[] {
    if (!current || listed.includes(current)) return listed;
    return [...listed, current].sort();
}

function concreteExchanges(exchange: string): string[] {
    if (exchange === "NFO_BFO") return ["NFO", "BFO"];
    if (exchange === "MCX_NCO") return ["MCX", "NCO"];
    return [exchange || "NFO"];
}

function tokenForUnderlying(map: Record<string, number>, symbol: string): string | null {
    const upper = symbol.trim().toUpperCase();
    if (!upper) return null;
    if (map[upper] != null) return String(map[upper]);
    for (const [key, value] of Object.entries(map)) {
        if (key.toUpperCase() === upper) return String(value);
    }
    return null;
}

function atmStrike(spot: number, step: number): number {
    if (!(spot > 0) || !(step > 0)) return 0;
    const places = Math.min(6, Math.max(decimalPlaces(spot), decimalPlaces(step)));
    const factor = 10 ** places;
    return Math.round(Math.round(spot / step) * step * factor) / factor;
}

interface ParsedInstrument {
    symbol: string;
    expiry: string;
    strike: number;
    optionType: "CE" | "PE";
    period: string | null;
}

function formatStrike(strike: number): string {
    if (!Number.isFinite(strike)) return "";
    const text = String(strike);
    if (!text.includes(".")) return text;
    return text.replace(/0+$/, "").replace(/\.$/, "");
}

function decimalPlaces(value: number): number {
    const text = String(value);
    const dot = text.indexOf(".");
    return dot === -1 ? 0 : text.length - dot - 1;
}

function addStrike(strike: number, step: number, direction: 1 | -1): number | null {
    const places = Math.min(6, Math.max(decimalPlaces(strike), decimalPlaces(step)));
    const factor = 10 ** places;
    const next = (Math.round(strike * factor) + direction * Math.round(step * factor)) / factor;
    if (!Number.isFinite(next) || next <= 0) return null;
    return next;
}

function parseInstrument(instrument: string): ParsedInstrument | null {
    const parts = instrument.split(",").map((part) => part.trim());
    if (parts.length !== 4 && parts.length !== 5) return null;
    const [symbol, expiry, strikeText, optionRaw, period] = parts;
    const strike = Number(strikeText);
    const optionType = optionRaw?.toUpperCase();
    if (!symbol || !expiry || !Number.isFinite(strike) || (optionType !== "CE" && optionType !== "PE")) {
        return null;
    }
    return {
        symbol,
        expiry,
        strike,
        optionType,
        period: period ? period.toUpperCase() : null,
    };
}

function buildInstrument(parsed: ParsedInstrument, strike: number, optionType: string): string {
    const core = `${parsed.symbol},${parsed.expiry},${formatStrike(strike)},${optionType}`;
    return parsed.period ? `${core},${parsed.period}` : core;
}

interface LegDraft {
    action: string;
    symbol: string;
    expiryIso: string;
    strike: number;
    optionType: "CE" | "PE";
    period: string | null;
    price: number | null;
    exchange: string;
    lot_size: number;
    quantity: number;
    token: string;
    /** Set when the stored instrument cannot be parsed. */
    rawInstrument: string | null;
}

function emptyDraft(exchange: string): LegDraft {
    return {
        action: "BUY",
        symbol: "",
        expiryIso: "",
        strike: 0,
        optionType: "CE",
        period: null,
        price: null,
        exchange,
        lot_size: 1,
        quantity: 1,
        token: "",
        rawInstrument: null,
    };
}

function draftFromLeg(leg: AdjustmentLeg): LegDraft {
    const parsed = parseInstrument(leg.instrument);
    if (!parsed) {
        return {
            ...emptyDraft(leg.exchange || "NFO"),
            action: leg.action === "SELL" ? "SELL" : "BUY",
            price: leg.price,
            exchange: leg.exchange || "NFO",
            lot_size: lotSizeOf(leg),
            quantity: leg.quantity,
            token: leg.token,
            rawInstrument: leg.instrument,
        };
    }
    return {
        action: leg.action === "SELL" ? "SELL" : "BUY",
        symbol: parsed.symbol,
        expiryIso: instrumentExpiryToIso(parsed.expiry),
        strike: parsed.strike,
        optionType: parsed.optionType,
        period: parsed.period,
        price: leg.price,
        exchange: leg.exchange || "NFO",
        lot_size: lotSizeOf(leg),
        quantity: leg.quantity,
        token: leg.token,
        rawInstrument: null,
    };
}

function draftInstrument(draft: LegDraft): string {
    if (draft.rawInstrument != null) return draft.rawInstrument.trim();
    const expiry = isoToInstrumentExpiry(draft.expiryIso);
    const core = `${draft.symbol},${expiry},${formatStrike(draft.strike)},${draft.optionType}`;
    return draft.period ? `${core},${draft.period}` : core;
}

function lotSizeOf(leg: AdjustmentLeg): number {
    return leg.lot_size > 0 ? leg.lot_size : 1;
}

interface QuoteLevel {
    price?: number;
}

interface QuoteRow {
    last_price?: number;
    instrument_token?: number;
    depth?: {
        buy?: QuoteLevel[];
        sell?: QuoteLevel[];
    };
}

function positivePrice(value: unknown): number | null {
    const price = Number(value);
    return Number.isFinite(price) && price > 0 ? price : null;
}

/** BUY joins the bid, SELL joins the offer. Falls back to last price. */
function limitPriceFromQuote(quote: QuoteRow | null, action: string): number | null {
    if (!quote) return null;
    const levels = action === "SELL" ? quote.depth?.sell : quote.depth?.buy;
    return positivePrice(levels?.[0]?.price) ?? positivePrice(quote.last_price);
}

interface HeldQuote {
    index: number;
    strike: number;
    optionType: "CE" | "PE";
    gen: number;
    timer: ReturnType<typeof setTimeout>;
}

async function quoteForToken(token: string): Promise<QuoteRow | null> {
    const res = await authFetch("market/quotes/", {}, { instruments: token });
    if (!res.ok) return null;
    const body = await res.json();
    const data = body?.data as Record<string, QuoteRow | undefined> | undefined;
    if (!data) return null;
    if (data[token]) return data[token] ?? null;
    const tokenNum = Number(token);
    if (!Number.isFinite(tokenNum)) return null;
    if (data[String(tokenNum)]) return data[String(tokenNum)] ?? null;
    return (
        Object.values(data).find((row) => row != null && Number(row.instrument_token) === tokenNum) ??
        null
    );
}

export default function ManualAdjustmentModal({
    strategyId,
    underlyings = [],
    underlyingTokens = {},
    initialValues,
    onClose,
    onSuccess,
    apiScope = "admin",
}: Props & { apiScope?: "admin" | "trader" }) {
    const heading =
        initialValues?.heading ??
        ((initialValues?.legs?.length ?? 0) > 0 ? "Duplicate Adjustment" : "Add Manual Adjustment");
    const [title, setTitle] = useState(initialValues?.title ?? "");
    const [notes, setNotes] = useState(initialValues?.notes ?? "");
    const [autoTrade, setAutoTrade] = useState(initialValues?.autoTrade ?? false);
    const [requireEntrySpread, setRequireEntrySpread] = useState(
        initialValues?.requireEntrySpread === true
    );
    const [exchange, setExchange] = useState(initialValues?.exchange ?? "NFO");
    const [legs, setLegs] = useState<AdjustmentLeg[]>(initialValues?.legs ?? []);
    const [editor, setEditor] = useState<{ index: number | "new"; draft: LegDraft } | null>(null);
    const [expiryChoices, setExpiryChoices] = useState<string[]>([]);
    const [preparingAdd, setPreparingAdd] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [strikeSteps, setStrikeSteps] = useState<Record<string, number | null>>({});
    const [resolving, setResolving] = useState<Record<number, boolean>>({});
    const [draftQuotePending, setDraftQuotePending] = useState(false);
    const [strikeHold, setStrikeHold] = useState<Record<number, number>>({});
    const strikeStepRequested = useRef<Set<string>>(new Set());
    const resolvingRef = useRef<Set<number>>(new Set());
    const expiryCache = useRef<Map<string, string[]>>(new Map());
    const resolveGen = useRef(0);
    const mountedRef = useRef(true);
    const editorRef = useRef(editor);
    editorRef.current = editor;
    const legsRef = useRef(legs);
    legsRef.current = legs;
    const strikeHoldRef = useRef(strikeHold);
    strikeHoldRef.current = strikeHold;
    const strikeQuoteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const resolveInflight = useRef<Promise<LegDraft | null> | null>(null);
    const heldQuotes = useRef<Map<number, HeldQuote>>(new Map());
    const liveQuoteGens = useRef<Set<number>>(new Set());
    const legInflightGen = useRef<Map<number, number>>(new Map());
    const quoteGenSeq = useRef(0);
    const savingEdit = useRef(false);
    const alert = useAlert();
    const formOpen = editor !== null;
    const strategyUnderlyings = underlyings.map((name) => name.trim()).filter(Boolean);

    useEffect(() => {
        mountedRef.current = true;
        const quotes = heldQuotes.current;
        const strikeTimer = strikeQuoteTimer;
        return () => {
            mountedRef.current = false;
            if (strikeTimer.current) clearTimeout(strikeTimer.current);
            for (const quote of quotes.values()) clearTimeout(quote.timer);
        };
    }, []);

    useEffect(() => {
        const symbols = new Set<string>();
        for (const leg of legs) {
            const parsed = parseInstrument(leg.instrument);
            if (parsed) symbols.add(parsed.symbol);
        }
        for (const symbol of symbols) {
            if (strikeStepRequested.current.has(symbol)) continue;
            strikeStepRequested.current.add(symbol);
            void (async () => {
                let step: number | null = null;
                try {
                    const res = await authFetch(`market/get/${encodeURIComponent(symbol)}`);
                    if (res.ok) {
                        const data = await res.json();
                        const parsedStep = Number(data.strike_step);
                        if (Number.isFinite(parsedStep) && parsedStep > 0) step = parsedStep;
                    }
                } catch {
                    step = null;
                }
                if (mountedRef.current) {
                    setStrikeSteps((prev) => ({ ...prev, [symbol]: step }));
                }
            })();
        }
    }, [legs]);

    function commitEditor(next: { index: number | "new"; draft: LegDraft } | null) {
        editorRef.current = next;
        setEditor(next);
    }

    function updateLegs(recipe: (prev: AdjustmentLeg[]) => AdjustmentLeg[]) {
        const next = recipe(legsRef.current);
        legsRef.current = next;
        setLegs(next);
    }

    function syncHold(next: Record<number, number>) {
        strikeHoldRef.current = next;
        setStrikeHold(next);
    }

    function clearStrikeQuoteTimer() {
        if (!strikeQuoteTimer.current) return;
        clearTimeout(strikeQuoteTimer.current);
        strikeQuoteTimer.current = null;
        setDraftQuotePending(false);
    }

    function cancelHeldStrikes() {
        for (const quote of heldQuotes.current.values()) clearTimeout(quote.timer);
        heldQuotes.current.clear();
        liveQuoteGens.current.clear();
        if (Object.keys(strikeHoldRef.current).length > 0) syncHold({});
    }

    function releaseHold(index: number, gen: number) {
        if (!liveQuoteGens.current.has(gen)) return;
        liveQuoteGens.current.delete(gen);
        if (strikeHoldRef.current[index] == null) return;
        const next = { ...strikeHoldRef.current };
        delete next[index];
        syncHold(next);
    }

    function underlyingChoices(current: string): string[] {
        const names = [...strategyUnderlyings];
        if (current && !names.some((name) => name.toUpperCase() === current.toUpperCase())) {
            names.unshift(current);
        }
        return names;
    }

    function exchangesToTry(preferred: string): string[] {
        const mixed = concreteExchanges(exchange);
        if (mixed.length === 1) return [preferred || mixed[0]];
        const first = mixed.includes(preferred) ? preferred : mixed[0];
        return [first, ...mixed.filter((item) => item !== first)];
    }

    async function fetchStep(symbol: string): Promise<number | null> {
        const known = strikeSteps[symbol];
        if (typeof known === "number") return known;
        try {
            const res = await authFetch(`market/get/${encodeURIComponent(symbol)}`);
            if (!res.ok) return null;
            const data = await res.json();
            const step = Number(data.strike_step);
            if (!Number.isFinite(step) || step <= 0) return null;
            if (mountedRef.current) setStrikeSteps((prev) => ({ ...prev, [symbol]: step }));
            return step;
        } catch {
            return null;
        }
    }

    async function listedExpiries(symbol: string, legExchange: string): Promise<string[]> {
        const cacheKey = `${legExchange}:${symbol}`;
        const cached = expiryCache.current.get(cacheKey);
        if (cached) return cached;
        try {
            const res = await authFetch("optionchain/expiries/", {}, {
                underlying_symbol: symbol,
                exchange: legExchange || "NFO",
            });
            const data = await res.json();
            const list: string[] = Array.isArray(data?.expiries) ? data.expiries : [];
            const listed = expiriesWithinMonths(list);
            expiryCache.current.set(cacheKey, listed);
            return listed;
        } catch {
            return [];
        }
    }

    async function expiriesFor(symbol: string, preferredExchange: string): Promise<{ expiries: string[]; exchange: string }> {
        const attempts = exchangesToTry(preferredExchange);
        for (const legExchange of attempts) {
            const listed = await listedExpiries(symbol, legExchange);
            if (listed.length > 0) return { expiries: listed, exchange: legExchange };
        }
        return { expiries: [], exchange: attempts[0] || "NFO" };
    }

    async function spotFor(symbol: string, legExchange: string): Promise<number | null> {
        let token = tokenForUnderlying(underlyingTokens, symbol);
        if (!token) {
            const commodity = legExchange === "MCX" || legExchange === "NCO";
            const instrumentType = commodity ? "FUT" : "EQ";
            const underlyingExchange = exchange === "MCX_NCO" ? "MCX" : legExchange;
            const exchangeParam = commodity ? `&exchange=${encodeURIComponent(underlyingExchange)}` : "";
            try {
                const res = await authFetch(
                    `market/instruments/search/?instrument_type=${instrumentType}&q=${encodeURIComponent(symbol)}${exchangeParam}`
                );
                if (res.ok) {
                    const rows = (await res.json()) as { tradingsymbol?: string; name?: string; instrument_token?: number }[];
                    const upper = symbol.toUpperCase();
                    const match = (Array.isArray(rows) ? rows : []).find((row) => {
                        const trading = String(row?.tradingsymbol ?? "");
                        const name = String(row?.name ?? "");
                        return trading.split(" ")[0].toUpperCase() === upper || name.toUpperCase() === upper || trading.toUpperCase() === upper;
                    });
                    if (match?.instrument_token != null) token = String(match.instrument_token);
                }
            } catch {
                token = null;
            }
        }
        if (!token) return null;
        try {
            return positivePrice((await quoteForToken(token))?.last_price);
        } catch {
            return null;
        }
    }

    async function resolveDraft(index: number | "new", next: LegDraft): Promise<LegDraft | null> {
        const gen = ++resolveGen.current;
        const key = index === "new" ? -1 : index;
        const expiry = isoToInstrumentExpiry(next.expiryIso);
        if (!next.symbol || !expiry || !(next.strike > 0)) return null;
        setResolving((prev) => ({ ...prev, [key]: true }));
        try {
            let found: {
                exists?: boolean;
                message?: string;
                lot_size?: number;
                strike?: number;
                instrument_token?: number | string;
                exchange?: string;
            } | null = null;
            let usedExchange = next.exchange || "NFO";
            for (const legExchange of exchangesToTry(next.exchange)) {
                try {
                    const res = await authFetch(
                        "market/instruments/validate?security=" +
                            encodeURIComponent(next.symbol) +
                            "&date=" +
                            encodeURIComponent(expiry) +
                            "&strike=" +
                            encodeURIComponent(formatStrike(next.strike)) +
                            "&option=" +
                            next.optionType +
                            "&exchange=" +
                            encodeURIComponent(legExchange)
                    );
                    const data = await res.json();
                    if (gen !== resolveGen.current) return null;
                    if (res.ok && data?.exists) {
                        found = data;
                        usedExchange = typeof data.exchange === "string" && data.exchange ? data.exchange : legExchange;
                        break;
                    }
                    found = data;
                } catch {
                    if (gen !== resolveGen.current) return null;
                }
            }
            if (gen !== resolveGen.current || !mountedRef.current) return null;
            if (!found?.exists) {
                alert.error(found?.message || "That contract is not listed.");
                const current = editorRef.current;
                if (
                    current?.index === index &&
                    current.draft.symbol === next.symbol &&
                    current.draft.expiryIso === next.expiryIso &&
                    current.draft.optionType === next.optionType &&
                    current.draft.strike === next.strike
                ) {
                    commitEditor({ index, draft: { ...current.draft, token: "" } });
                }
                return null;
            }
            const apiLot = Number(found.lot_size);
            const lot = Number.isFinite(apiLot) && apiLot > 0 ? apiLot : next.lot_size > 0 ? next.lot_size : 1;
            const listedStrike = Number(found.strike);
            const strike = Number.isFinite(listedStrike) ? listedStrike : next.strike;
            const token =
                found.instrument_token != null && found.instrument_token !== ""
                    ? String(found.instrument_token)
                    : "";
            const action = editorRef.current?.index === index ? editorRef.current.draft.action : next.action;
            let quoted: number | null = null;
            try {
                quoted = token ? limitPriceFromQuote(await quoteForToken(token), action) : null;
            } catch {
                quoted = null;
            }
            if (gen !== resolveGen.current || !mountedRef.current) return null;
            const current = editorRef.current;
            if (!current || current.index !== index) return null;
            const live = current.draft;
            if (live.symbol !== next.symbol || live.expiryIso !== next.expiryIso || live.optionType !== next.optionType || live.strike !== next.strike) {
                return null;
            }
            const prevLot = live.lot_size > 0 ? live.lot_size : 1;
            const lots = Math.max(1, Math.round(live.quantity / prevLot));
            const draft: LegDraft = {
                ...live,
                exchange: usedExchange,
                strike,
                token,
                lot_size: lot,
                quantity: lots * lot,
                price: quoted ?? live.price,
            };
            commitEditor({ index, draft });
            return draft;
        } catch {
            if (gen === resolveGen.current) alert.error("Could not validate the contract.");
            return null;
        } finally {
            if (gen === resolveGen.current) setResolving((prev) => ({ ...prev, [key]: false }));
        }
    }

    function trackResolve(index: number | "new", next: LegDraft): Promise<LegDraft | null> {
        const task = resolveDraft(index, next);
        resolveInflight.current = task;
        void task.finally(() => {
            if (resolveInflight.current === task) resolveInflight.current = null;
        });
        return task;
    }

    async function loadExpiryChoices(index: number | "new", symbol: string, preferredExchange: string, currentIso: string) {
        const { expiries, exchange: resolvedExchange } = await expiriesFor(symbol, preferredExchange);
        const live = editorRef.current;
        if (!mountedRef.current || live?.index !== index || live.draft.symbol !== symbol) {
            return { expiries, exchange: resolvedExchange };
        }
        setExpiryChoices(withCurrentExpiry(expiries, currentIso));
        return { expiries, exchange: resolvedExchange };
    }

    function startEdit(index: number) {
        clearStrikeQuoteTimer();
        const leg = legsRef.current[index];
        if (!leg) return;
        const draft = draftFromLeg(leg);
        commitEditor({ index, draft });
        if (!draft.rawInstrument && draft.symbol) {
            setExpiryChoices(draft.expiryIso ? [draft.expiryIso] : []);
            void loadExpiryChoices(index, draft.symbol, draft.exchange, draft.expiryIso);
        } else {
            setExpiryChoices([]);
        }
    }

    function cancelEdit() {
        clearStrikeQuoteTimer();
        const current = editorRef.current;
        resolveGen.current += 1;
        if (current) {
            const key = current.index === "new" ? -1 : current.index;
            setResolving((prev) => ({ ...prev, [key]: false }));
        }
        commitEditor(null);
        setExpiryChoices([]);
    }

    async function saveEdit() {
        if (savingEdit.current) return;
        savingEdit.current = true;
        try {
            const opened = editorRef.current;
            if (!opened) return;
            const index = opened.index;
            let draft = opened.draft;
            const requestedStrike = draft.strike;

            if (strikeQuoteTimer.current) {
                clearStrikeQuoteTimer();
                const resolved = await trackResolve(index, draft);
                if (!resolved) {
                    const live = editorRef.current;
                    if (live && live.index === index && live.draft.strike !== requestedStrike) {
                        alert.error("Still checking that contract.");
                    }
                    return;
                }
                draft = resolved;
            } else if (resolveInflight.current) {
                const resolved = await resolveInflight.current;
                const live = editorRef.current;
                if (!live || live.index !== index) return;
                if (
                    !resolved ||
                    resolved.strike !== live.draft.strike ||
                    resolved.symbol !== live.draft.symbol ||
                    resolved.expiryIso !== live.draft.expiryIso ||
                    resolved.optionType !== live.draft.optionType
                ) {
                    alert.error("Still checking that contract.");
                    return;
                }
                draft = resolved;
            }

            const hasPrice = draft.price !== null && draft.price !== undefined && draft.price !== 0;
            const price = hasPrice ? Number(draft.price) : null;
            if (hasPrice && (!Number.isFinite(price) || (price ?? 0) <= 0)) {
                alert.error("Price must be empty or a positive number.");
                return;
            }
            const instrument = draftInstrument(draft);
            if (!instrument || (draft.rawInstrument == null && !draft.token)) {
                alert.error(draft.rawInstrument == null ? "That contract is not listed." : "Instrument is required.");
                return;
            }
            const saved: AdjustmentLeg = {
                leg_index: index === "new" ? legsRef.current.length + 1 : legsRef.current[index]?.leg_index ?? index + 1,
                action: draft.action === "SELL" ? "SELL" : "BUY",
                instrument,
                quantity: draft.quantity,
                price,
                order_type: "LIMIT",
                exchange: draft.exchange || "NFO",
                lot_size: draft.lot_size > 0 ? draft.lot_size : 1,
                token: draft.token,
            };
            if (index === "new") {
                updateLegs((prev) => [...prev, { ...saved, leg_index: prev.length + 1 }]);
            } else {
                updateLegs((prev) => prev.map((leg, i) => (i === index ? { ...leg, ...saved, leg_index: leg.leg_index } : leg)));
            }
            cancelEdit();
        } finally {
            savingEdit.current = false;
        }
    }

    function patchDraft(patch: Partial<LegDraft>, resolve: boolean) {
        const current = editorRef.current;
        if (!current) return;
        if (resolve) clearStrikeQuoteTimer();
        const next: LegDraft = { ...current.draft, ...patch };
        commitEditor({ index: current.index, draft: next });
        if (resolve && next.rawInstrument == null) void trackResolve(current.index, next);
    }

    async function onUnderlyingChange(symbol: string) {
        const current = editorRef.current;
        if (!current || current.draft.rawInstrument != null) return;
        clearStrikeQuoteTimer();
        const { expiries, exchange: resolvedExchange } = await expiriesFor(symbol, current.draft.exchange);
        if (!mountedRef.current || editorRef.current?.index !== current.index) return;
        const live = editorRef.current.draft;
        const expiryIso = expiries.includes(live.expiryIso) ? live.expiryIso : expiries[0] ?? "";
        setExpiryChoices(withCurrentExpiry(expiries, expiryIso));
        const step = await fetchStep(symbol);
        const spot = await spotFor(symbol, resolvedExchange);
        if (!mountedRef.current || editorRef.current?.index !== current.index) return;
        const strike = spot && step ? atmStrike(spot, step) : editorRef.current.draft.strike;
        const next: LegDraft = {
            ...editorRef.current.draft,
            symbol,
            exchange: resolvedExchange,
            expiryIso,
            strike: strike > 0 ? strike : editorRef.current.draft.strike,
            period: null,
            token: "",
            price: null,
        };
        commitEditor({ index: current.index, draft: next });
        if (next.expiryIso && next.strike > 0) void trackResolve(current.index, next);
        else alert.error(`No listed expiry for ${symbol}.`);
    }

    function onExpiryChange(expiryIso: string) {
        patchDraft({ expiryIso, period: null, token: "", price: null }, true);
    }

    function onOptionChange(optionType: "CE" | "PE") {
        patchDraft({ optionType, token: "" }, true);
    }

    function stepDraftStrike(direction: 1 | -1) {
        const current = editorRef.current;
        if (!current || current.draft.rawInstrument != null) return;
        const step = strikeSteps[current.draft.symbol];
        if (typeof step !== "number") return;
        const strike = addStrike(current.draft.strike, step, direction);
        if (strike == null) return;
        resolveGen.current += 1;
        const index = current.index;
        const key = index === "new" ? -1 : index;
        setResolving((prev) => ({ ...prev, [key]: false }));
        const next: LegDraft = { ...current.draft, strike, token: "", price: null };
        commitEditor({ index, draft: next });
        if (strikeQuoteTimer.current) clearTimeout(strikeQuoteTimer.current);
        setDraftQuotePending(true);
        strikeQuoteTimer.current = setTimeout(() => {
            strikeQuoteTimer.current = null;
            setDraftQuotePending(false);
            const live = editorRef.current;
            if (!live || live.index !== index || live.draft.strike !== strike || live.draft.symbol !== next.symbol) return;
            void trackResolve(index, live.draft);
        }, STRIKE_QUOTE_DELAY_MS);
    }

    function setDraftLots(lots: number) {
        const current = editorRef.current;
        if (!current) return;
        const nextLots = Math.max(1, Math.round(lots));
        const lot = current.draft.lot_size > 0 ? current.draft.lot_size : 1;
        commitEditor({ index: current.index, draft: { ...current.draft, quantity: nextLots * lot } });
    }

    async function startAdd() {
        if (strategyUnderlyings.length === 0) {
            alert.error("This strategy has no underlyings.");
            return;
        }
        const symbol = strategyUnderlyings[0];
        const preferred = concreteExchanges(exchange)[0];
        setPreparingAdd(true);
        try {
            const { expiries, exchange: resolvedExchange } = await expiriesFor(symbol, preferred);
            const preferredIso = (initialValues?.expiry ?? "").slice(0, 10);
            const expiryIso = expiries.includes(preferredIso) ? preferredIso : expiries[0] ?? "";
            if (!expiryIso) {
                alert.error(`No expiries listed for ${symbol}.`);
                return;
            }
            const step = await fetchStep(symbol);
            const spot = await spotFor(symbol, resolvedExchange);
            const strike = spot && step ? atmStrike(spot, step) : 0;
            if (!(strike > 0)) {
                alert.error(`No spot price for ${symbol}.`);
                return;
            }
            if (!mountedRef.current) return;
            const draft: LegDraft = {
                ...emptyDraft(resolvedExchange),
                symbol,
                expiryIso,
                strike,
                exchange: resolvedExchange,
            };
            setExpiryChoices(expiries);
            commitEditor({ index: "new", draft });
            void trackResolve("new", draft);
        } finally {
            if (mountedRef.current) setPreparingAdd(false);
        }
    }

    function setLots(index: number, lots: number) {
        const nextLots = Math.max(1, Math.round(lots));
        updateLegs((prev) =>
            prev.map((leg, i) =>
                i === index ? { ...leg, quantity: nextLots * lotSizeOf(leg) } : leg
            )
        );
    }

    function armHeldQuote(index: number, strike: number, optionType: "CE" | "PE") {
        const existing = heldQuotes.current.get(index);
        if (existing) {
            clearTimeout(existing.timer);
            liveQuoteGens.current.delete(existing.gen);
        }
        const gen = ++quoteGenSeq.current;
        liveQuoteGens.current.add(gen);
        const timer = setTimeout(() => {
            const current = heldQuotes.current.get(index);
            if (current?.gen !== gen) return;
            heldQuotes.current.delete(index);
            void retargetLeg(index, strike, optionType, gen);
        }, STRIKE_QUOTE_DELAY_MS);
        heldQuotes.current.set(index, { index, strike, optionType, gen, timer });
    }

    function stepHeldStrike(index: number, direction: 1 | -1, symbol: string, optionType: "CE" | "PE", listedStrike: number) {
        const step = strikeSteps[symbol];
        if (typeof step !== "number") return;
        const base = strikeHoldRef.current[index] ?? listedStrike;
        const next = addStrike(base, step, direction);
        if (next == null) return;
        syncHold({ ...strikeHoldRef.current, [index]: next });
        armHeldQuote(index, next, optionType);
    }

    async function retargetLeg(index: number, nextStrike: number, nextOption: "CE" | "PE", gen: number) {
        if (!liveQuoteGens.current.has(gen)) return;
        const leg = legsRef.current[index];
        if (!leg) {
            releaseHold(index, gen);
            return;
        }
        const parsed = parseInstrument(leg.instrument);
        if (!parsed) {
            releaseHold(index, gen);
            return;
        }
        if (parsed.strike === nextStrike && parsed.optionType === nextOption) {
            releaseHold(index, gen);
            return;
        }

        resolvingRef.current.add(index);
        legInflightGen.current.set(index, gen);
        setResolving((prev) => ({ ...prev, [index]: true }));
        try {
            const legExchange = leg.exchange || "NFO";
            const res = await authFetch(
                "market/instruments/validate?security=" +
                    encodeURIComponent(parsed.symbol) +
                    "&date=" +
                    encodeURIComponent(parsed.expiry) +
                    "&strike=" +
                    encodeURIComponent(formatStrike(nextStrike)) +
                    "&option=" +
                    nextOption +
                    "&exchange=" +
                    encodeURIComponent(legExchange)
            );
            const data = await res.json();
            if (!liveQuoteGens.current.has(gen)) return;
            if (!res.ok || !data?.exists) {
                alert.error(data?.message || "That contract is not listed.");
                releaseHold(index, gen);
                return;
            }
            const current = legsRef.current[index] ?? leg;
            const apiLot = Number(data.lot_size);
            const lot = Number.isFinite(apiLot) && apiLot > 0 ? apiLot : lotSizeOf(current);
            const listedStrike = Number(data.strike);
            const strike = Number.isFinite(listedStrike) ? listedStrike : nextStrike;
            const token =
                data.instrument_token != null && data.instrument_token !== ""
                    ? String(data.instrument_token)
                    : current.token;
            let quoted: number | null = null;
            try {
                quoted = limitPriceFromQuote(await quoteForToken(token), current.action);
            } catch {
                quoted = null;
            }
            if (!liveQuoteGens.current.has(gen)) return;
            const latest = legsRef.current[index] ?? current;
            const price = quoted ?? latest.price;
            updateLegs((prev) =>
                prev.map((row, i) => {
                    if (i !== index) return row;
                    const rowParsed = parseInstrument(row.instrument) ?? parsed;
                    const lots = Math.max(1, Math.round(row.quantity / lotSizeOf(row)));
                    return {
                        ...row,
                        instrument: buildInstrument(rowParsed, strike, nextOption),
                        token,
                        lot_size: lot,
                        quantity: lots * lot,
                        price,
                        order_type: "LIMIT",
                    };
                })
            );
            releaseHold(index, gen);
        } catch {
            if (liveQuoteGens.current.has(gen)) {
                alert.error("Could not validate the contract.");
                releaseHold(index, gen);
            }
        } finally {
            resolvingRef.current.delete(index);
            if (legInflightGen.current.get(index) === gen) {
                legInflightGen.current.delete(index);
                setResolving((prev) => ({ ...prev, [index]: false }));
            }
        }
    }

    function removeLeg(index: number) {
        cancelHeldStrikes();
        updateLegs((prev) => {
            const updated = prev.filter((_, i) => i !== index);
            return updated.map((l, i) => ({ ...l, leg_index: i + 1 }));
        });
        const current = editorRef.current;
        if (!current || current.index === "new") return;
        if (current.index === index) commitEditor(null);
        else if (current.index > index) commitEditor({ ...current, index: current.index - 1 });
    }

    async function handleSubmit() {
        if (Object.keys(strikeHoldRef.current).length > 0 || heldQuotes.current.size > 0) {
            alert.error("Still checking a strike price.");
            return;
        }
        if (legsRef.current.length === 0) {
            alert.error("Please add at least one leg before submitting.");
            return;
        }

        setSubmitting(true);
        try {
            const payload = {
                title: title || null,
                notes: notes || null,
                is_active: true,
                auto_trade: autoTrade,
                require_entry_spread: requireEntrySpread,
                legs: legsRef.current.map((leg) => ({ ...leg, order_type: "LIMIT" })),
            };

            const pushPath =
                apiScope === "trader"
                    ? `trader/strategies/${strategyId}/push-allocate-adjustment/`
                    : `strategies/${strategyId}/push-allocate-adjustment/`;
            const res = await authFetch(pushPath, {
                method: "POST",
                body: JSON.stringify(payload),
            });

            const data = await res.json();

            if (!res.ok) {
                alert.error(data?.detail || "Failed to create adjustment");
                return;
            }

            // The API returns a message when an active adjustment already exists
            if (data?.message) {
                alert.error(data.message);
                return;
            }

            alert.success("Manual adjustment created successfully");
            onSuccess();
            onClose();
        } catch {
            alert.error("Error submitting adjustment");
        } finally {
            setSubmitting(false);
        }
    }

    return (
        <div className="modal modal-open">
            <div className="modal-box w-11/12 max-w-5xl max-h-[90vh] overflow-y-auto">

                {/* Header */}
                <div className="flex items-center justify-between mb-5">
                    <h3 className="font-bold text-xl">
                        {heading}
                    </h3>
                    <button onClick={onClose} className="btn btn-ghost btn-sm btn-circle">
                        <X size={18} />
                    </button>
                </div>

                {/* Metadata */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
                    <div className="form-control">
                        <label className="label"><span className="label-text">Title</span></label>
                        <input
                            type="text"
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                            placeholder="e.g. Roll adjustment"
                            className="input input-bordered w-full"
                        />
                    </div>

                    <div className="form-control">
                        <label className="label"><span className="label-text">Exchange</span></label>
                        <select
                            value={exchange}
                            onChange={(e) => {
                                setExchange(e.target.value);
                                clearStrikeQuoteTimer();
                                commitEditor(null);
                            }}
                            className="select select-bordered w-full"
                            disabled={formOpen}
                        >
                            <option value="NFO">NFO</option>
                            <option value="BFO">BFO</option>
                            <option value="MCX">MCX</option>
                            <option value="NCO">NCO</option>
                            <option value="NFO_BFO">NFO + BFO (mixed)</option>
                            <option value="MCX_NCO">MCX + NCO (mixed)</option>
                        </select>
                    </div>

                    <div className="form-control">
                        <label className="label cursor-pointer gap-3 justify-start">
                            <span className="label-text">Auto Trade</span>
                            <input
                                type="checkbox"
                                checked={autoTrade}
                                onChange={(e) => setAutoTrade(e.target.checked)}
                                className="toggle toggle-primary"
                            />
                        </label>
                    </div>

                    <div className="form-control">
                        <label
                            className="label cursor-pointer gap-3 justify-start"
                            title="Wait for the builder entry spread condition before placing each batch"
                        >
                            <span className="label-text">Require entry spread</span>
                            <input
                                type="checkbox"
                                checked={requireEntrySpread}
                                onChange={(e) => setRequireEntrySpread(e.target.checked)}
                                className="toggle toggle-primary"
                            />
                        </label>
                    </div>
                </div>

                <div className="divider my-2" />

                {/* Legs section */}
                <div className="mb-4">
                    <div className="flex items-center justify-between mb-3">
                        <h4 className="font-semibold text-base">
                            Legs
                            {legs.length > 0 && (
                                <span className="ml-2 badge badge-neutral badge-sm">{legs.length}</span>
                            )}
                        </h4>
                        {!formOpen && (
                            <button
                                className="btn btn-sm btn-outline gap-1"
                                onClick={() => void startAdd()}
                                disabled={preparingAdd || strategyUnderlyings.length === 0}
                                title={strategyUnderlyings.length === 0 ? "No underlyings on this strategy" : "Add leg"}
                            >
                                {preparingAdd ? <span className="loading loading-spinner loading-xs" /> : <Plus size={14} />}
                                Add Leg
                            </button>
                        )}
                    </div>

                    {/* Legs table */}
                    {(legs.length > 0 || editor?.index === "new") && (
                        <div className="overflow-x-auto rounded-lg border border-base-300 mb-4">
                            <table className="table table-sm">
                                <thead>
                                    <tr>
                                        <th>#</th>
                                        <th>Action</th>
                                        <th>Instrument</th>
                                        <th>Lots</th>
                                        <th>Price</th>
                                        <th>Order</th>
                                        <th>Exch</th>
                                        <th />
                                    </tr>
                                </thead>
                                <tbody>
                                    {(() => {
                                        const rows = legs.map((leg, i) => ({
                                            key: String(i),
                                            index: i as number | "new",
                                            label: leg.leg_index,
                                            leg,
                                            draft: editor?.index === i ? editor.draft : null,
                                            resolveKey: i,
                                        }));
                                        if (editor?.index === "new") {
                                            const draft = editor.draft;
                                            rows.push({
                                                key: "new",
                                                index: "new",
                                                label: legs.length + 1,
                                                leg: {
                                                    leg_index: legs.length + 1,
                                                    action: draft.action,
                                                    instrument: draftInstrument(draft),
                                                    quantity: draft.quantity,
                                                    price: draft.price,
                                                    order_type: "LIMIT",
                                                    exchange: draft.exchange,
                                                    lot_size: draft.lot_size,
                                                    token: draft.token,
                                                },
                                                draft,
                                                resolveKey: -1,
                                            });
                                        }
                                        return rows.map((row) => {
                                        const { leg, draft, resolveKey } = row;
                                        const isEditing = draft !== null;
                                        const rowBusy = resolving[resolveKey] === true;
                                        const heldStrike = !isEditing && row.index !== "new" ? strikeHold[row.index] : undefined;
                                        const pricePending = isEditing ? draftQuotePending || rowBusy : heldStrike != null || rowBusy;
                                        return (
                                        <tr key={row.key} className={isEditing ? "bg-primary/5" : undefined}>
                                            <td className="font-mono">{row.label}</td>
                                            <td>
                                                {isEditing && draft ? (
                                                    <select
                                                        className="select select-bordered select-xs w-[5.5rem]"
                                                        value={draft.action}
                                                        onChange={(e) =>
                                                            patchDraft({ action: e.target.value === "SELL" ? "SELL" : "BUY" }, false)
                                                        }
                                                    >
                                                        <option value="BUY">BUY</option>
                                                        <option value="SELL">SELL</option>
                                                    </select>
                                                ) : (
                                                    <span className={`badge badge-sm ${leg.action === "BUY" ? "badge-success" : "badge-error"}`}>
                                                        {leg.action}
                                                    </span>
                                                )}
                                            </td>
                                            <td className="font-mono text-xs">
                                                {isEditing && draft?.rawInstrument != null ? (
                                                    <input
                                                        className="input input-bordered input-xs w-56 font-mono"
                                                        value={draft.rawInstrument}
                                                        onChange={(e) => patchDraft({ rawInstrument: e.target.value }, false)}
                                                    />
                                                ) : isEditing && draft ? (
                                                    (() => {
                                                        const step = strikeSteps[draft.symbol];
                                                        const stepKnown = typeof step === "number";
                                                        const stepTitle = stepKnown
                                                            ? `Move strike by ${step}. Price updates when you stop.`
                                                            : step === null
                                                              ? `No strike step for ${draft.symbol}`
                                                              : "Loading strike step";
                                                        return (
                                                            <div className="flex min-w-72 flex-col gap-1">
                                                                <div className="flex items-center gap-1">
                                                                    <select
                                                                        className="select select-bordered select-xs max-w-32"
                                                                        aria-label="Underlying"
                                                                        value={draft.symbol}
                                                                        disabled={rowBusy}
                                                                        onChange={(e) => void onUnderlyingChange(e.target.value)}
                                                                    >
                                                                        {underlyingChoices(draft.symbol).map((name) => (
                                                                            <option key={name} value={name}>{name}</option>
                                                                        ))}
                                                                    </select>
                                                                    <select
                                                                        className="select select-bordered select-xs"
                                                                        aria-label="Expiry"
                                                                        value={draft.expiryIso}
                                                                        disabled={rowBusy || expiryChoices.length === 0}
                                                                        onChange={(e) => onExpiryChange(e.target.value)}
                                                                    >
                                                                        {expiryChoices.length === 0 && <option value="">Loading…</option>}
                                                                        {expiryChoices.map((iso) => (
                                                                            <option key={iso} value={iso}>{formatBookExpiryDate(iso)}</option>
                                                                        ))}
                                                                    </select>
                                                                </div>
                                                                <div className="flex items-center gap-1">
                                                                    <button
                                                                        type="button"
                                                                        className="btn btn-ghost btn-xs btn-square"
                                                                        aria-label="Decrease strike"
                                                                        title={stepTitle}
                                                                        disabled={!stepKnown || submitting}
                                                                        onClick={() => stepDraftStrike(-1)}
                                                                    >
                                                                        <Minus size={12} />
                                                                    </button>
                                                                    <span className="min-w-14 text-center tabular-nums">
                                                                        {formatStrike(draft.strike)}
                                                                    </span>
                                                                    <select
                                                                        className="select select-bordered select-xs w-16"
                                                                        aria-label="Option type"
                                                                        value={draft.optionType}
                                                                        disabled={rowBusy}
                                                                        onChange={(e) => onOptionChange(e.target.value === "PE" ? "PE" : "CE")}
                                                                    >
                                                                        <option value="CE">CE</option>
                                                                        <option value="PE">PE</option>
                                                                    </select>
                                                                    <button
                                                                        type="button"
                                                                        className="btn btn-ghost btn-xs btn-square"
                                                                        aria-label="Increase strike"
                                                                        title={stepTitle}
                                                                        disabled={!stepKnown || submitting}
                                                                        onClick={() => stepDraftStrike(1)}
                                                                    >
                                                                        <Plus size={12} />
                                                                    </button>
                                                                </div>
                                                            </div>
                                                        );
                                                    })()
                                                ) : (
                                                    (() => {
                                                        const parsed = parseInstrument(leg.instrument);
                                                        if (!parsed) return leg.instrument;
                                                        const step = strikeSteps[parsed.symbol];
                                                        const stepKnown = typeof step === "number";
                                                        const stepTitle = stepKnown
                                                            ? `Move strike by ${step}. Price updates when you stop.`
                                                            : step === null
                                                              ? `No strike step for ${parsed.symbol}`
                                                              : "Loading strike step";
                                                        const strikeLocked = formOpen || submitting;
                                                        const shownStrike = heldStrike ?? parsed.strike;
                                                        return (
                                                            <div className="flex min-w-64 flex-col gap-1">
                                                                <span className="text-[10px] text-base-content/60">
                                                                    {parsed.symbol}
                                                                    {stepKnown ? ` · step ${step}` : step === undefined ? " · step …" : ""}
                                                                    {` · ${parsed.expiry}`}
                                                                </span>
                                                                <div className="flex items-center gap-1">
                                                                    <button
                                                                        type="button"
                                                                        className="btn btn-ghost btn-xs btn-square"
                                                                        aria-label="Decrease strike"
                                                                        title={stepTitle}
                                                                        disabled={!stepKnown || strikeLocked}
                                                                        onClick={() => {
                                                                            if (row.index === "new") return;
                                                                            stepHeldStrike(row.index, -1, parsed.symbol, parsed.optionType, parsed.strike);
                                                                        }}
                                                                    >
                                                                        <Minus size={12} />
                                                                    </button>
                                                                    <span className="min-w-16 text-center tabular-nums">
                                                                        {formatStrike(shownStrike)} {parsed.optionType}
                                                                    </span>
                                                                    <button
                                                                        type="button"
                                                                        className="btn btn-ghost btn-xs btn-square"
                                                                        aria-label="Increase strike"
                                                                        title={stepTitle}
                                                                        disabled={!stepKnown || strikeLocked}
                                                                        onClick={() => {
                                                                            if (row.index === "new") return;
                                                                            stepHeldStrike(row.index, 1, parsed.symbol, parsed.optionType, parsed.strike);
                                                                        }}
                                                                    >
                                                                        <Plus size={12} />
                                                                    </button>
                                                                </div>
                                                            </div>
                                                        );
                                                    })()
                                                )}
                                            </td>
                                            <td>
                                                {(() => {
                                                    const lot = isEditing && draft
                                                        ? (draft.lot_size > 0 ? draft.lot_size : 1)
                                                        : lotSizeOf(leg);
                                                    const quantity = isEditing && draft ? draft.quantity : leg.quantity;
                                                    const rawLots = quantity / lot;
                                                    const lots = Number.isInteger(rawLots) ? rawLots : Math.round(rawLots * 100) / 100;
                                                    const locked = rowBusy || submitting || (formOpen && !isEditing);
                                                    return (
                                                        <div className="flex flex-col gap-0.5">
                                                            <div className="flex items-center gap-0.5">
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-ghost btn-xs btn-square"
                                                                    aria-label="Remove one lot"
                                                                    disabled={lots <= 1 || locked}
                                                                    onClick={() => {
                                                                        if (isEditing) setDraftLots(lots - 1);
                                                                        else if (row.index !== "new") setLots(row.index, lots - 1);
                                                                    }}
                                                                >
                                                                    <Minus size={12} />
                                                                </button>
                                                                <input
                                                                    type="number"
                                                                    min={1}
                                                                    step={1}
                                                                    aria-label="Lots"
                                                                    className="input input-bordered input-xs w-14 text-center tabular-nums"
                                                                    value={lots}
                                                                    disabled={locked}
                                                                    onChange={(e) => {
                                                                        const next = Number(e.target.value);
                                                                        if (!Number.isFinite(next) || next < 1) return;
                                                                        if (isEditing) setDraftLots(next);
                                                                        else if (row.index !== "new") setLots(row.index, next);
                                                                    }}
                                                                />
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-ghost btn-xs btn-square"
                                                                    aria-label="Add one lot"
                                                                    title={`Add ${lot} quantity`}
                                                                    disabled={locked}
                                                                    onClick={() => {
                                                                        if (isEditing) setDraftLots(lots + 1);
                                                                        else if (row.index !== "new") setLots(row.index, lots + 1);
                                                                    }}
                                                                >
                                                                    <Plus size={12} />
                                                                </button>
                                                            </div>
                                                            <span className="text-[10px] text-base-content/50 tabular-nums">
                                                                qty {quantity}
                                                            </span>
                                                        </div>
                                                    );
                                                })()}
                                            </td>
                                            <td>
                                                {isEditing && draft ? (
                                                    <input
                                                        type="number"
                                                        min={0}
                                                        step="0.05"
                                                        className="input input-bordered input-xs w-24"
                                                        placeholder={pricePending ? "…" : ""}
                                                        value={draft.price ?? ""}
                                                        disabled={pricePending || submitting}
                                                        onChange={(e) =>
                                                            patchDraft({
                                                                price:
                                                                    e.target.value === ""
                                                                        ? null
                                                                        : Number(e.target.value),
                                                            }, false)
                                                        }
                                                    />
                                                ) : pricePending ? (
                                                    "…"
                                                ) : (
                                                    leg.price ?? "—"
                                                )}
                                            </td>
                                            <td>
                                                <span className="badge badge-outline badge-xs">LIMIT</span>
                                            </td>
                                            <td className="text-xs">{isEditing && draft ? draft.exchange : leg.exchange}</td>
                                            <td>
                                                <div className="flex items-center gap-0.5">
                                                    {isEditing ? (
                                                        <>
                                                            <button
                                                                type="button"
                                                                onClick={saveEdit}
                                                                className="btn btn-ghost btn-xs text-success"
                                                                title={pricePending ? "Check price and save" : "Save leg"}
                                                            >
                                                                <Check size={12} />
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={cancelEdit}
                                                                className="btn btn-ghost btn-xs"
                                                                title="Cancel edit"
                                                            >
                                                                <X size={12} />
                                                            </button>
                                                        </>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                if (row.index !== "new") startEdit(row.index);
                                                            }}
                                                            className="btn btn-ghost btn-xs"
                                                            title={pricePending ? "Wait for the strike price" : "Edit leg"}
                                                            disabled={formOpen || pricePending}
                                                        >
                                                            <Pencil size={12} />
                                                        </button>
                                                    )}
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            if (row.index !== "new") removeLeg(row.index);
                                                        }}
                                                        className="btn btn-ghost btn-xs text-error"
                                                        title="Remove leg"
                                                        disabled={isEditing}
                                                    >
                                                        <Trash2 size={12} />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                        );
                                        });
                                    })()}
                                </tbody>
                            </table>
                        </div>
                    )}

                    {legs.length === 0 && editor?.index !== "new" && (
                        <p className="text-sm opacity-40 text-center py-6">
                            No legs added yet — click &ldquo;Add Leg&rdquo; to start.
                        </p>
                    )}
                </div>

                {/* Footer */}
                <div className="modal-action mt-4 pt-4 border-t border-base-300">
                    <button onClick={onClose} className="btn btn-ghost" disabled={submitting}>
                        Cancel
                    </button>
                    <button
                        onClick={handleSubmit}
                        disabled={submitting || legs.length === 0 || formOpen || Object.keys(strikeHold).length > 0}
                        title={Object.keys(strikeHold).length > 0 ? "Waiting for the strike price" : undefined}
                        className="btn btn-primary"
                    >
                        {submitting
                            ? <span className="loading loading-spinner loading-sm" />
                            : "Submit Adjustment"
                        }
                    </button>
                </div>
            </div>
        </div>
    );
}
