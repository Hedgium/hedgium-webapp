import React, { useState, useEffect, useRef, useMemo } from 'react';
import AsyncSelect from 'react-select/async';
import type { StylesConfig } from 'react-select';
import {
    StrategyBuilder,
    StrategyBuilderCreate,
    StrategyBuilderUpdate,
    StrategyTemplate,
    LegPresetConfig,
    LegPresetInputs,
    LegStrikeOverride,
    LegStrikeType,
} from '@/types/builder';
import UnderlyingDividendSection from '@/components/admin/builder/UnderlyingDividendSection';
import { authFetch } from '@/utils/api';

interface SuperGroup {
    id: number;
    name: string;
    description?: string;
    plan_id?: number;
    risk_profile?: string;
}

interface UnderlyingOption {
    label: string;
    value: string;
    token: string;
    lot_size: number;
}

interface InstrumentSearchResult {
    tradingsymbol: string;
    name: string;
    instrument_token: number;
    exchange: string;
    lot_size: number;
}

/** Every listed expiry in the next 4 calendar months (this month included), sorted ascending. */
function expiriesWithinMonths(expiries: string[], months = 4): string[] {
    const now = new Date();
    const cutoff = new Date(now.getFullYear(), now.getMonth() + months, 0);
    const cutoffIso = [
        cutoff.getFullYear(),
        String(cutoff.getMonth() + 1).padStart(2, '0'),
        String(cutoff.getDate()).padStart(2, '0'),
    ].join('-');
    const dates = new Set<string>();
    for (const raw of expiries) {
        if (!raw || raw.length < 10) continue;
        const iso = raw.slice(0, 10);
        if (iso <= cutoffIso) dates.add(iso);
    }
    return Array.from(dates).sort();
}

/** Last expiry date per calendar month (monthly contracts), sorted ascending. */
function monthlyExpiriesFromList(expiries: string[]): string[] {
    const byMonth = new Map<string, string>();
    for (const d of expiries) {
        if (!d || d.length < 7) continue;
        byMonth.set(d.slice(0, 7), d);
    }
    return Array.from(byMonth.values()).sort();
}

type PresetLeg = LegPresetConfig['legs'][number];

function whenChoiceOptionsFromConfig(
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

function defaultWhenChoices(config: LegPresetConfig | null | undefined): Record<string, string> {
    const options = whenChoiceOptionsFromConfig(config);
    const defaults: Record<string, string> = {};
    for (const [key, values] of Object.entries(options)) {
        // Prefer PE for calendar_mode to match prior form default.
        if (key === 'calendar_mode' && values.includes('PE')) {
            defaults[key] = 'PE';
        } else {
            defaults[key] = values[0] ?? '';
        }
    }
    return defaults;
}

function defaultLegStrikeEdits(config: LegPresetConfig | null | undefined): Array<number | null> {
    return (config?.legs ?? []).map((leg) => {
        if (leg.strike_pct != null) return Number(leg.strike_pct);
        if (leg.strike_distance != null) return Number(leg.strike_distance);
        return null;
    });
}

function defaultLegStrikeType(leg: PresetLeg): LegStrikeType {
    return leg.strike_type === 'DYNAMIC' ? 'DYNAMIC' : 'FIXED';
}

function defaultLegStrikeTypes(
    config: LegPresetConfig | null | undefined
): LegStrikeType[] {
    return (config?.legs ?? []).map(defaultLegStrikeType);
}

function defaultLegNoLegs(leg: PresetLeg): number {
    const n = leg.no_legs;
    return typeof n === 'number' && Number.isInteger(n) && n >= 1 ? n : 1;
}

function defaultLegNoLegsList(config: LegPresetConfig | null | undefined): number[] {
    return (config?.legs ?? []).map(defaultLegNoLegs);
}

function legMatchesWhen(leg: PresetLeg, choices: Record<string, string>): boolean {
    if (!leg.when) return true;
    return Object.entries(leg.when).every(([key, allowed]) => allowed.includes(choices[key]));
}

function resolveStrikeDistancePreview(
    leg: PresetLeg,
    strikeValue: number,
    atmStrike: number,
    strikeStep: number
): number {
    if (leg.strike_pct != null) {
        if (strikeStep === 0) return 0;
        return Math.round((atmStrike * strikeValue) / 100 / strikeStep);
    }
    return Math.trunc(strikeValue);
}

const reactSelectStyles: StylesConfig<UnderlyingOption> = {
    control: (base, state) => ({
        ...base,
        backgroundColor: 'var(--color-base-100)',
        borderColor: state.isFocused ? 'var(--color-primary)' : 'var(--color-base-300)',
        boxShadow: state.isFocused ? '0 0 0 1px var(--color-primary)' : 'none',
        '&:hover': { borderColor: 'var(--color-base-content)' },
    }),
    menu: (base) => ({
        ...base,
        backgroundColor: 'var(--color-base-100)',
        border: '1px solid var(--color-base-300)',
    }),
    option: (base, state) => ({
        ...base,
        backgroundColor: state.isSelected
            ? 'var(--color-primary)'
            : state.isFocused
            ? 'var(--color-base-200)'
            : 'transparent',
        color: state.isSelected ? 'var(--color-primary-content)' : 'var(--color-base-content)',
    }),
    singleValue: (base) => ({ ...base, color: 'var(--color-base-content)' }),
    input: (base) => ({ ...base, color: 'var(--color-base-content)' }),
};

/** Fallback when system config has not loaded yet. Matches seeded SystemConfig. */
const ADJUSTMENT_DEFAULTS = {
    spot_dev_pct_min: -1,
    spot_dev_pct_max: 1,
    shift_strike_distance_itm: 0.5,
    sell_exposure_limit_lacs: 30,
};

interface BuilderFormProps {
    initialData?: StrategyBuilder;
    onSubmit: (data: StrategyBuilderCreate | StrategyBuilderUpdate) => void | Promise<void>;
    onCancel: () => void;
    /** Client variant hides staff-only fields (supergroups, status select, dividends). */
    variant?: "admin" | "client";
}

export default function BuilderForm({
    initialData,
    onSubmit,
    onCancel,
    variant = "admin",
}: BuilderFormProps) {
    const isClient = variant === "client";
    const [formData, setFormData] = useState<Partial<StrategyBuilderCreate>>({
        name: '',
        exchange: 'NFO',
        status: isClient ? 'SAAS_CHECKING' : 'PRECHECK',
        entry_ws: -10,
        trigger_ws: 0,
        exit_ws: 10,
        entry_condition: 'LESS',
        exit_pnl: 50000,
        strategy_template_id: null, // Default or fetch from API
        margin_required: 0,
        multiplier_allowed: false,
        order_value_factor: null,
        adjustment_required: true,
        batch_required: true,
        auto_approve_adjustments: false,
        auto_approve_max: null,
        auto_match_allowed: false,
        auto_match_max: null,
        supergroup_ids: [],
        delta_band_min: -25,
        delta_band_max: 25,
        spot_dev_pct_min: ADJUSTMENT_DEFAULTS.spot_dev_pct_min,
        spot_dev_pct_max: ADJUSTMENT_DEFAULTS.spot_dev_pct_max,
        num_lots_delta_band_adjust: 2,
        adjustment_strike_distance: 1,
        shift_enabled: true,
        compulsory_shift_enabled: false,
        shift_strike_distance_itm: ADJUSTMENT_DEFAULTS.shift_strike_distance_itm,
        shift_strike_distance_otm: 5,
        sell_exposure_limit_lacs: ADJUSTMENT_DEFAULTS.sell_exposure_limit_lacs,
    });
    const [supergroups, setSupergroups] = useState<SuperGroup[]>([]);
    const [loadingSupergroups, setLoadingSupergroups] = useState(false);
    const [strategyTemplates, setStrategyTemplates] = useState<StrategyTemplate[]>([]);
    const [loadingTemplates, setLoadingTemplates] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const submittingRef = useRef(false);

    const [presetSymbol, setPresetSymbol] = useState('');
    const [presetToken, setPresetToken] = useState('');
    const [presetStrikeStep, setPresetStrikeStep] = useState(50);
    const [presetLotSize, setPresetLotSize] = useState(75);
    const [presetLots, setPresetLots] = useState(1);
    const [presetExpiry, setPresetExpiry] = useState('');
    const [presetNearExpiry, setPresetNearExpiry] = useState('');
    const [presetFarExpiry, setPresetFarExpiry] = useState('');
    const [presetExpiryOptions, setPresetExpiryOptions] = useState<string[]>([]);
    const [whenChoices, setWhenChoices] = useState<Record<string, string>>({});
    const [legStrikeEdits, setLegStrikeEdits] = useState<Array<number | null>>([]);
    const [legStrikeTypes, setLegStrikeTypes] = useState<LegStrikeType[]>([]);
    const [legNoLegs, setLegNoLegs] = useState<number[]>([]);
    const [presetSpotPrice, setPresetSpotPrice] = useState<number | null>(null);
    const [presetAtmStrike, setPresetAtmStrike] = useState<number | null>(null);

    const calculateATMStrike = (currentPrice: number, strikeStep: number): number => {
        if (strikeStep === 0) return 0;
        return Math.round(currentPrice / strikeStep) * strikeStep;
    };

    const selectedTemplate = useMemo(
        () => strategyTemplates.find((t) => t.id === formData.strategy_template_id),
        [strategyTemplates, formData.strategy_template_id]
    );
    const legPresetConfig = selectedTemplate?.leg_preset_config ?? null;
    const isCreate = !initialData;
    const usePresetCreate = isCreate && Boolean(legPresetConfig);

    const whenChoiceOptions = useMemo(
        () => whenChoiceOptionsFromConfig(legPresetConfig),
        [legPresetConfig]
    );

    const visiblePresetLegs = useMemo(() => {
        if (!legPresetConfig?.legs) return [];
        return legPresetConfig.legs
            .map((leg, index) => ({ leg, index }))
            .filter(({ leg }) => legMatchesWhen(leg, whenChoices));
    }, [legPresetConfig, whenChoices]);

    const resetPresetInputs = (config: LegPresetConfig | null = null) => {
        setPresetSymbol('');
        setPresetToken('');
        setPresetStrikeStep(50);
        setPresetLotSize(75);
        setPresetLots(1);
        setPresetExpiry('');
        setPresetNearExpiry('');
        setPresetFarExpiry('');
        setPresetExpiryOptions([]);
        setWhenChoices(defaultWhenChoices(config));
        setLegStrikeEdits(defaultLegStrikeEdits(config));
        setLegStrikeTypes(defaultLegStrikeTypes(config));
        setLegNoLegs(defaultLegNoLegsList(config));
        setPresetSpotPrice(null);
        setPresetAtmStrike(null);
    };

    useEffect(() => {
        if (initialData) {
            setFormData({
                name: initialData.name,
                exchange: initialData.exchange,
                status: initialData.status,
                entry_ws: initialData.entry_ws,
                trigger_ws: initialData.trigger_ws ?? 0,
                exit_ws: initialData.exit_ws,
                entry_condition: initialData.entry_condition,
                exit_pnl: initialData.exit_pnl ?? 50000,
                strategy_template_id: initialData.strategy_template?.id || 1,
                margin_required: initialData.margin_required || 0,
                multiplier_allowed: initialData.multiplier_allowed ?? false,
                order_value_factor:
                    initialData.order_value_factor == null
                        ? null
                        : Number(initialData.order_value_factor),
                adjustment_required: initialData.adjustment_required ?? true,
                batch_required: initialData.batch_required ?? true,
                auto_approve_adjustments: initialData.auto_approve_adjustments ?? false,
                auto_approve_max:
                    initialData.auto_approve_max == null
                        ? null
                        : Number(initialData.auto_approve_max),
                auto_match_allowed: initialData.auto_match_allowed ?? false,
                auto_match_max:
                    initialData.auto_match_max == null
                        ? null
                        : Number(initialData.auto_match_max),
                supergroup_ids: initialData.supergroup_ids || [],
                delta_band_min:
                    initialData.delta_band_min === undefined || initialData.delta_band_min === null
                        ? null
                        : Number(initialData.delta_band_min),
                delta_band_max:
                    initialData.delta_band_max === undefined || initialData.delta_band_max === null
                        ? null
                        : Number(initialData.delta_band_max),
                spot_dev_pct_min:
                    initialData.spot_dev_pct_min === undefined || initialData.spot_dev_pct_min === null
                        ? null
                        : Number(initialData.spot_dev_pct_min),
                spot_dev_pct_max:
                    initialData.spot_dev_pct_max === undefined || initialData.spot_dev_pct_max === null
                        ? null
                        : Number(initialData.spot_dev_pct_max),
                num_lots_delta_band_adjust:
                    initialData.num_lots_delta_band_adjust == null
                        ? null
                        : Number(initialData.num_lots_delta_band_adjust),
                adjustment_strike_distance:
                    initialData.adjustment_strike_distance == null
                        ? 0
                        : Number(initialData.adjustment_strike_distance),
                shift_enabled: initialData.shift_enabled ?? false,
                compulsory_shift_enabled: initialData.compulsory_shift_enabled ?? false,
                shift_strike_distance_itm:
                    initialData.shift_strike_distance_itm == null
                        ? null
                        : Number(initialData.shift_strike_distance_itm),
                shift_strike_distance_otm:
                    initialData.shift_strike_distance_otm == null
                        ? null
                        : Number(initialData.shift_strike_distance_otm),
                sell_exposure_limit_lacs:
                    initialData.sell_exposure_limit_lacs == null
                        ? null
                        : Number(initialData.sell_exposure_limit_lacs),
            });
        }
    }, [initialData]);

    useEffect(() => {
        if (initialData) return;
        let cancelled = false;
        const loadAdjustmentDefaults = async () => {
            try {
                const response = await authFetch('builder/adjustment-defaults/');
                if (!response.ok || cancelled) return;
                const data = await response.json();
                setFormData((prev) => {
                    const next = { ...prev };
                    (Object.keys(ADJUSTMENT_DEFAULTS) as (keyof typeof ADJUSTMENT_DEFAULTS)[]).forEach((field) => {
                        const configured = Number(data[field]);
                        if (!Number.isFinite(configured)) return;
                        if (prev[field] === ADJUSTMENT_DEFAULTS[field]) {
                            next[field] = configured;
                        }
                    });
                    return next;
                });
            } catch (error) {
                console.error('Error fetching adjustment defaults:', error);
            }
        };
        void loadAdjustmentDefaults();
        return () => {
            cancelled = true;
        };
    }, [initialData]);

    useEffect(() => {
        const fetchTemplates = async () => {
            setLoadingTemplates(true);
            try {
                const response = await authFetch('strategies/templates/?page_size=100', {
                    method: 'GET',
                });
                if (response.ok) {
                    const data = await response.json();
                    setStrategyTemplates(data.results || []);
                }
            } catch (error) {
                console.error('Error fetching templates:', error);
            } finally {
                setLoadingTemplates(false);
            }
        };
        fetchTemplates();
    }, []);

    // When creating new: once templates load, set first template and its margin_required
    useEffect(() => {
        if (initialData || strategyTemplates.length === 0) return;
        const first = strategyTemplates[0];
        setFormData(prev => {
            if (prev.strategy_template_id != null) return prev;
            return {
                ...prev,
                strategy_template_id: first.id,
                margin_required: first.minimum_capital ?? 0,
            };
        });
    }, [strategyTemplates, initialData]);

    useEffect(() => {
        if (isClient) return;
        const fetchSupergroups = async () => {
            setLoadingSupergroups(true);
            try {
                const response = await authFetch('subscriptions/supergroups/', {
                    method: 'GET',
                });
                if (response.ok) {
                    const data = await response.json();
                    setSupergroups(data.results || []);
                }
            } catch (error) {
                console.error('Error fetching supergroups:', error);
            } finally {
                setLoadingSupergroups(false);
            }
        };
        fetchSupergroups();
    }, [isClient]);

    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
        const { name, value, type } = e.target;
        
        // Handle strategy_template_id change - auto-populate margin_required
        if (name === 'strategy_template_id') {
            const templateId = value === '' ? null : parseInt(value, 10);
            const selected = templateId != null ? strategyTemplates.find(t => t.id === templateId) : null;
            resetPresetInputs(selected?.leg_preset_config ?? null);
            setFormData(prev => ({
                ...prev,
                [name]: templateId,
                name: isCreate && selected?.leg_preset_config ? '' : prev.name,
                margin_required: selected?.minimum_capital || prev.margin_required || 0,
                ...(isCreate
                    ? { adjustment_required: selected?.adjustment_required ?? true }
                    : {}),
            }));
            return;
        }

        if (name === 'exchange') {
            setPresetSymbol('');
            setPresetToken('');
            setPresetSpotPrice(null);
            setPresetAtmStrike(null);
            setPresetExpiry('');
            setPresetNearExpiry('');
            setPresetFarExpiry('');
            setPresetExpiryOptions([]);
            setFormData(prev => ({
                ...prev,
                exchange: value,
                ...(usePresetCreate ? { name: '' } : {}),
            }));
            return;
        }

        const nullableNumeric = new Set([
            'delta_band_min',
            'delta_band_max',
            'spot_dev_pct_min',
            'spot_dev_pct_max',
            'num_lots_delta_band_adjust',
            'auto_approve_max',
            'auto_match_max',
            'shift_strike_distance_itm',
            'shift_strike_distance_otm',
            'sell_exposure_limit_lacs',
            'order_value_factor',
        ]);
        if (nullableNumeric.has(name)) {
            if (value === '') {
                setFormData(prev => ({ ...prev, [name]: null }));
                return;
            }
            const n = parseFloat(value);
            setFormData(prev => ({
                ...prev,
                [name]: Number.isFinite(n) ? n : null,
            }));
            return;
        }

        if (type === 'checkbox') {
            setFormData(prev => ({
                ...prev,
                [name]: (e.target as HTMLInputElement).checked
            }));
            return;
        }
        
        setFormData(prev => ({
            ...prev,
            [name]: name === 'strike_step' || name === 'strike_multiplier' || name === 'strategy_template_id' || name === 'adjustment_strike_distance' ? parseInt(value) :
                name === 'entry_ws' || name === 'trigger_ws' || name === 'exit_ws' || name === 'margin_required' ? parseFloat(value) : value
        }));
    };

    const toggleSupergroup = (id: number, checked: boolean) => {
        setFormData(prev => {
            const current = prev.supergroup_ids ?? [];
            return {
                ...prev,
                supergroup_ids: checked
                    ? [...current, id]
                    : current.filter(sgId => sgId !== id),
            };
        });
    };

    const loadUnderlyingOptions = async (inputValue: string) => {
        if (!inputValue) return [];
        try {
            const instrumentType = formData.exchange === 'MCX' || formData.exchange === 'NCO' || formData.exchange === 'MCX_NCO' ? 'FUT' : 'EQ';
            const exchangeParam =
                formData.exchange === 'MCX' || formData.exchange === 'NCO'
                    ? `&exchange=${formData.exchange}`
                    : formData.exchange === 'MCX_NCO'
                        ? '&exchange=MCX,NCO'
                        : '';
            const response = await authFetch(
                `market/instruments/search/?instrument_type=${instrumentType}&q=${encodeURIComponent(inputValue)}${exchangeParam}`
            );
            const data: InstrumentSearchResult[] = await response.json();
            return data.map((item) => ({
                label: `${item.tradingsymbol} - ${item.name} - ${item.exchange}`,
                value: item.tradingsymbol,
                token: item.instrument_token.toString(),
                lot_size: item.lot_size,
            }));
        } catch {
            return [];
        }
    };

    const fetchUnderlyingSpot = async (token: string): Promise<number | null> => {
        try {
            const response = await authFetch('market/quotes/', {}, { instruments: token });
            const data = await response.json();
            const quote = data.data?.[token];
            const lastPrice = Number(quote?.last_price);
            return Number.isFinite(lastPrice) ? lastPrice : null;
        } catch {
            return null;
        }
    };

    const handlePresetUnderlyingChange = async (option: UnderlyingOption | null) => {
        if (!option) {
            setPresetSymbol('');
            setPresetToken('');
            setPresetSpotPrice(null);
            setPresetAtmStrike(null);
            setPresetExpiry('');
            setPresetNearExpiry('');
            setPresetFarExpiry('');
            setPresetExpiryOptions([]);
            if (usePresetCreate) {
                setFormData(prev => ({ ...prev, name: '' }));
            }
            return;
        }
        const parts = option.label.split(' - ');
        const firstWord = option.value.split(' ')[0];
        const symbol = formData.exchange === 'MCX' || formData.exchange === 'NCO' || formData.exchange === 'MCX_NCO' ? parts[1] : firstWord;
        setPresetSymbol(symbol);
        setPresetToken(option.token);
        // Store symbol only; final "Template - SYMBOL" is composed once on submit.
        setFormData(prev => ({
            ...prev,
            name: symbol,
        }));

        if (option.lot_size > 0) {
            setPresetLotSize(option.lot_size);
        }
        let strikeStep = presetStrikeStep;
        try {
            const response = await authFetch(`market/get/${symbol}`);
            if (response.ok) {
                const data = await response.json();
                const step = Number(data.strike_step);
                if (Number.isFinite(step) && step > 0) {
                    strikeStep = step;
                    setPresetStrikeStep(step);
                }
            }
        } catch {
            // strike step stays at current value
        }
        const spot = await fetchUnderlyingSpot(option.token);
        if (spot != null) {
            setPresetSpotPrice(spot);
            setPresetAtmStrike(calculateATMStrike(spot, strikeStep));
        } else {
            setPresetSpotPrice(null);
            setPresetAtmStrike(null);
        }

        const inputs = legPresetConfig?.inputs ?? [];
        const needsExpiry = inputs.includes('expiry');
        const needsNearFar =
            inputs.includes('near_expiry') || inputs.includes('far_expiry');
        if (!needsExpiry && !needsNearFar) {
            setPresetExpiryOptions([]);
            return;
        }
        try {
            const exchange = formData.exchange || 'NFO';
            const exRes = await authFetch('optionchain/expiries/', {}, {
                underlying_symbol: symbol,
                exchange,
            });
            const exData = await exRes.json();
            const list: string[] = Array.isArray(exData.expiries) ? exData.expiries : [];
            const listed = expiriesWithinMonths(list);
            const monthlies = monthlyExpiriesFromList(listed);
            setPresetExpiryOptions(listed);
            if (needsExpiry) {
                setPresetExpiry(listed[0] ?? '');
            }
            if (inputs.includes('near_expiry')) {
                setPresetNearExpiry(listed[0] ?? '');
            }
            if (inputs.includes('far_expiry')) {
                setPresetFarExpiry(monthlies[1] ?? listed[1] ?? '');
            }
        } catch {
            setPresetExpiryOptions([]);
            if (needsExpiry) setPresetExpiry('');
            if (inputs.includes('near_expiry')) setPresetNearExpiry('');
            if (inputs.includes('far_expiry')) setPresetFarExpiry('');
        }
    };

    const presetReady = useMemo(() => {
        if (!legPresetConfig?.inputs?.length || !presetSymbol || !presetToken || presetAtmStrike == null) {
            return false;
        }
        const values: Record<string, string | number> = {
            symbol: presetSymbol,
            token: presetToken,
            strike_step: presetStrikeStep,
            lot_size: presetLotSize,
            lots: presetLots,
            expiry: presetExpiry,
            near_expiry: presetNearExpiry,
            far_expiry: presetFarExpiry,
            ...whenChoices,
        };
        const inputsOk = legPresetConfig.inputs.every((key) => {
            if (key === 'strike_distance' || key === 'lot_size') return true;
            const value = values[key];
            return value !== '' && value !== null && value !== undefined;
        });
        if (!inputsOk) return false;
        return legPresetConfig.legs.every((leg, index) => {
            if (!legMatchesWhen(leg, whenChoices)) return true;
            const edited = legStrikeEdits[index];
            return edited != null && Number.isFinite(edited);
        });
    }, [
        legPresetConfig,
        presetSymbol,
        presetToken,
        presetStrikeStep,
        presetLotSize,
        presetLots,
        presetExpiry,
        presetNearExpiry,
        presetFarExpiry,
        whenChoices,
        legStrikeEdits,
        presetAtmStrike,
    ]);

    const buildLegOverrides = (): Array<LegStrikeOverride | null> | undefined => {
        if (!legPresetConfig?.legs?.length) return undefined;
        return legPresetConfig.legs.map((leg, index) => {
            if (!legMatchesWhen(leg, whenChoices)) return null;
            const edited = legStrikeEdits[index];
            const strikeType = legStrikeTypes[index] ?? defaultLegStrikeType(leg);
            const defaultType = defaultLegStrikeType(leg);
            const typeChanged = strikeType !== defaultType;
            const noLegs = legNoLegs[index] ?? defaultLegNoLegs(leg);
            const noLegsChanged = noLegs !== defaultLegNoLegs(leg);

            const override: LegStrikeOverride = {};
            if (edited != null && Number.isFinite(edited)) {
                if (leg.strike_pct != null) {
                    if (edited !== Number(leg.strike_pct)) {
                        override.strike_pct = edited;
                    }
                } else if (edited !== Number(leg.strike_distance)) {
                    override.strike_distance = Math.trunc(edited);
                }
            }
            if (typeChanged) {
                override.strike_type = strikeType;
            }
            if (noLegsChanged) {
                override.no_legs = noLegs;
            }
            return Object.keys(override).length ? override : null;
        });
    };

    const buildLegPresetPayload = (): LegPresetInputs | undefined => {
        if (!legPresetConfig || !presetReady || presetAtmStrike == null) return undefined;
        const payload: LegPresetInputs = {
            symbol: presetSymbol,
            token: presetToken,
            strike_step: presetStrikeStep,
            lot_size: presetLotSize,
            lots: presetLots,
            atm_strike: presetAtmStrike,
            strike_distance: 0,
        };
        if (legPresetConfig.inputs.includes('expiry')) {
            payload.expiry = presetExpiry;
        }
        if (legPresetConfig.inputs.includes('near_expiry')) {
            payload.near_expiry = presetNearExpiry;
        }
        if (legPresetConfig.inputs.includes('far_expiry')) {
            payload.far_expiry = presetFarExpiry;
        }
        if (whenChoices.calendar_mode) {
            payload.calendar_mode = whenChoices.calendar_mode as LegPresetInputs['calendar_mode'];
        }
        const overrides = buildLegOverrides();
        if (overrides && overrides.some((entry) => entry != null)) {
            payload.leg_overrides = overrides;
        }
        return payload;
    };

    const updateLegStrikeEdit = (index: number, raw: string) => {
        const n = parseFloat(raw);
        setLegStrikeEdits((prev) => {
            const next = [...prev];
            next[index] = Number.isFinite(n) ? n : null;
            return next;
        });
    };

    const updateLegStrikeType = (index: number, value: LegStrikeType) => {
        setLegStrikeTypes((prev) => {
            const next = [...prev];
            next[index] = value;
            return next;
        });
    };

    const updateLegNoLegs = (index: number, raw: string) => {
        const n = parseInt(raw, 10);
        setLegNoLegs((prev) => {
            const next = [...prev];
            next[index] = Number.isFinite(n) ? Math.max(1, n) : 1;
            return next;
        });
    };

    const handleSubmit = async (e?: React.FormEvent | React.KeyboardEvent) => {
        if (e) {
            e.preventDefault();
        }
        if (submittingRef.current) return;
        const orderValueFactor = formData.order_value_factor;
        if (
            orderValueFactor != null &&
            (!Number.isFinite(Number(orderValueFactor)) || Number(orderValueFactor) <= 0)
        ) {
            alert('Order value factor must be greater than 0, or left empty to use the profile factor.');
            return;
        }
        if (formData.auto_approve_adjustments) {
            const approveMax = formData.auto_approve_max;
            if (approveMax == null || !Number.isFinite(Number(approveMax)) || Number(approveMax) < 1) {
                alert('Auto approve max must be at least 1 when auto-approve adjustments is enabled.');
                return;
            }
        }
        if (formData.auto_match_allowed) {
            const max = formData.auto_match_max;
            if (max == null || !Number.isFinite(Number(max)) || Number(max) < 1) {
                alert('Auto match max must be at least 1 when auto match is enabled.');
                return;
            }
        }
        const spotMin = formData.spot_dev_pct_min;
        if (spotMin != null && Number.isFinite(Number(spotMin)) && Number(spotMin) > -0.01) {
            alert('Spot deviation min cannot be greater than -0.01.');
            return;
        }
        const spotMax = formData.spot_dev_pct_max;
        if (spotMax != null && Number.isFinite(Number(spotMax)) && Number(spotMax) < 0.01) {
            alert('Spot deviation max cannot be less than 0.01.');
            return;
        }
        if (!initialData && legPresetConfig && !presetReady) {
            alert('Please complete all leg setup fields before submitting.');
            return;
        }
        submittingRef.current = true;
        setIsSubmitting(true);
        try {
            const payload = { ...formData } as StrategyBuilderCreate;
            if (isClient) {
                payload.status = "SAAS_CHECKING";
                payload.supergroup_ids = [];
            }
            const legPreset = buildLegPresetPayload();
            if (!initialData && legPreset) {
                payload.leg_preset = legPreset;
                // Compose once here so template name cannot be stacked from form state.
                const templateName = selectedTemplate?.name?.trim() ?? '';
                const symbol = presetSymbol.trim();
                payload.name = templateName && symbol
                    ? `${templateName} - ${symbol}`
                    : symbol || templateName || payload.name || '';
            }
            await Promise.resolve(onSubmit(payload));
        } finally {
            submittingRef.current = false;
            setIsSubmitting(false);
        }
    };

    const optionalNumberValue = (v: unknown): string | number => {
        if (v == null) return '';
        if (typeof v === 'number') return Number.isNaN(v) ? '' : v;
        return '';
    };

    const templateSelect = (
        <div className="form-control">
            <label className="label py-0">
                <span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Strategy Template</span>
            </label>
            <select
                name="strategy_template_id"
                value={formData.strategy_template_id ?? ''}
                onChange={handleChange}
                className="select select-bordered select-sm h-9 w-full"
                disabled={loadingTemplates}
            >
                <option value="">Select template...</option>
                {strategyTemplates.map((template) => (
                    <option key={template.id} value={template.id}>
                        {template.name}
                    </option>
                ))}
            </select>
        </div>
    );

    const exchangeSelect = (
        <div className="form-control">
            <label className="label py-0">
                <span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Exchange</span>
            </label>
            <select
                name="exchange"
                value={formData.exchange}
                onChange={handleChange}
                className="select select-bordered select-sm h-9 w-full"
            >
                <option value="NSE">NSE</option>
                <option value="BSE">BSE</option>
                <option value="NFO">NFO</option>
                <option value="BFO">BFO</option>
                <option value="MCX">MCX</option>
                <option value="NCO">NCO</option>
                <option value="NFO_BFO">NFO_BFO</option>
                <option value="MCX_NCO">MCX_NCO</option>
            </select>
        </div>
    );

    return (
        <form onSubmit={handleSubmit} className="space-y-3" aria-busy={isSubmitting}>
            <div className="join join-vertical w-full border border-base-300 rounded-box overflow-hidden bg-base-100">
            {isCreate ? (
            <div className="collapse collapse-arrow join-item border-0 !rounded-none min-h-0">
                <input
                    type="checkbox"
                    defaultChecked
                    aria-label="Show or hide Leg setup"
                    className="min-h-0"
                />
                <div className="collapse-title min-h-0 py-3 text-sm font-semibold text-base-content after:!top-1/2 after:!-translate-y-1/2">
                    Leg setup
                </div>
                <div className="collapse-content pt-0">
                <div className="px-0 pb-4 sm:px-1">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {templateSelect}
                    {exchangeSelect}

                    {legPresetConfig ? (
                    <>
                    {legPresetConfig.inputs.includes('symbol') ? (
                        <div className="form-control md:col-span-2">
                            <label className="label py-0">
                                <span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Underlying</span>
                            </label>
                            <AsyncSelect
                                cacheOptions
                                defaultOptions
                                loadOptions={loadUnderlyingOptions}
                                onChange={handlePresetUnderlyingChange}
                                value={
                                    presetSymbol
                                        ? {
                                              label: presetSymbol,
                                              value: presetSymbol,
                                              token: presetToken,
                                              lot_size: presetLotSize,
                                          }
                                        : null
                                }
                                placeholder="Search symbol (e.g. NIFTY)..."
                                styles={reactSelectStyles}
                            />
                            <label className="label py-0">
                                <span className="text-xs text-base-content/60">
                                    Token: {presetToken || '—'}, strike step: {presetStrikeStep}
                                    {presetSpotPrice != null ? `, spot: ${presetSpotPrice}` : ''}
                                    {presetAtmStrike != null ? `, ATM: ${presetAtmStrike}` : ''}
                                    {selectedTemplate && presetSymbol
                                        ? ` · saves as: ${selectedTemplate.name} - ${presetSymbol}`
                                        : ''}
                                </span>
                            </label>
                        </div>
                    ) : null}

                    {legPresetConfig.inputs.includes('lots') ? (
                        <div className="form-control">
                            <label className="label py-0">
                                <span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Lots</span>
                            </label>
                            <input
                                type="number"
                                min={1}
                                value={presetLots}
                                onChange={(e) => setPresetLots(Math.max(1, parseInt(e.target.value, 10) || 1))}
                                className="input input-bordered input-sm h-9 w-full"
                            />
                        </div>
                    ) : null}

                    {legPresetConfig.inputs.includes('expiry') ? (
                        <div className="form-control">
                            <label className="label py-0">
                                <span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Expiry</span>
                            </label>
                            <select
                                value={presetExpiry}
                                onChange={(e) => setPresetExpiry(e.target.value)}
                                className="select select-bordered select-sm h-9 w-full"
                                required
                                disabled={!presetExpiryOptions.length}
                            >
                                <option value="">
                                    {presetExpiryOptions.length ? 'Select expiry...' : 'Select underlying first'}
                                </option>
                                {presetExpiryOptions.map((d) => (
                                    <option key={d} value={d}>{d}</option>
                                ))}
                            </select>
                        </div>
                    ) : null}

                    {legPresetConfig.inputs.includes('near_expiry') ? (
                        <div className="form-control">
                            <label className="label py-0">
                                <span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Near expiry</span>
                            </label>
                            <select
                                value={presetNearExpiry}
                                onChange={(e) => setPresetNearExpiry(e.target.value)}
                                className="select select-bordered select-sm h-9 w-full"
                                required
                                disabled={!presetExpiryOptions.length}
                            >
                                <option value="">
                                    {presetExpiryOptions.length ? 'Select near expiry...' : 'Select underlying first'}
                                </option>
                                {presetExpiryOptions.map((d) => (
                                    <option key={`near-${d}`} value={d}>{d}</option>
                                ))}
                            </select>
                        </div>
                    ) : null}

                    {legPresetConfig.inputs.includes('far_expiry') ? (
                        <div className="form-control">
                            <label className="label py-0">
                                <span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Far expiry</span>
                            </label>
                            <select
                                value={presetFarExpiry}
                                onChange={(e) => setPresetFarExpiry(e.target.value)}
                                className="select select-bordered select-sm h-9 w-full"
                                required
                                disabled={!presetExpiryOptions.length}
                            >
                                <option value="">
                                    {presetExpiryOptions.length ? 'Select far expiry...' : 'Select underlying first'}
                                </option>
                                {presetExpiryOptions.map((d) => (
                                    <option key={`far-${d}`} value={d}>{d}</option>
                                ))}
                            </select>
                        </div>
                    ) : null}

                    {Object.entries(whenChoiceOptions).map(([key, values]) => (
                        <div className="form-control" key={key}>
                            <label className="label py-0">
                                <span className="label-text text-sm font-medium text-base-content/80 mb-1.5">
                                    {key === 'calendar_mode' ? 'Calendar legs' : key}
                                </span>
                            </label>
                            <select
                                value={whenChoices[key] ?? ''}
                                onChange={(e) =>
                                    setWhenChoices((prev) => ({ ...prev, [key]: e.target.value }))
                                }
                                className="select select-bordered select-sm h-9 w-full"
                            >
                                {values.map((value) => (
                                    <option key={value} value={value}>
                                        {key === 'calendar_mode'
                                            ? value === 'CE'
                                                ? 'Call (CE) — 2 legs'
                                                : value === 'PE'
                                                    ? 'Put (PE) — 2 legs'
                                                    : 'Both CE and PE — 4 legs'
                                            : value}
                                    </option>
                                ))}
                            </select>
                        </div>
                    ))}

                    {visiblePresetLegs.length > 0 ? (
                        <div className="form-control md:col-span-2">
                            <label className="label py-0">
                                <span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Legs</span>
                            </label>
                            <div className="space-y-2 rounded-box border border-base-300 p-3">
                                {visiblePresetLegs.map(({ leg, index }) => {
                                    const isPct = leg.strike_pct != null;
                                    const edited = legStrikeEdits[index];
                                    const strikeType =
                                        legStrikeTypes[index] ?? defaultLegStrikeType(leg);
                                    const noLegs =
                                        legNoLegs[index] ?? defaultLegNoLegs(leg);
                                    const resolved =
                                        edited != null &&
                                        Number.isFinite(edited) &&
                                        presetAtmStrike != null
                                            ? resolveStrikeDistancePreview(
                                                  leg,
                                                  edited,
                                                  presetAtmStrike,
                                                  presetStrikeStep
                                              )
                                            : null;
                                    const resolvedStrike =
                                        resolved != null && presetAtmStrike != null
                                            ? presetAtmStrike + resolved * presetStrikeStep
                                            : null;
                                    return (
                                        <div
                                            key={index}
                                            className="grid grid-cols-1 sm:grid-cols-[6.5rem_1fr_4.5rem_7.5rem_auto] gap-2 items-center"
                                        >
                                            <span className="text-sm font-medium">
                                                {leg.action} {leg.option_type}
                                            </span>
                                            <div className="form-control">
                                                <label className="label py-0">
                                                    <span className="text-xs text-base-content/60">
                                                        {isPct ? 'pct' : 'strike_distance'}
                                                    </span>
                                                </label>
                                                <input
                                                    type="number"
                                                    step={isPct ? 'any' : '1'}
                                                    value={edited ?? ''}
                                                    onChange={(e) =>
                                                        updateLegStrikeEdit(index, e.target.value)
                                                    }
                                                    className="input input-bordered input-sm h-9 w-full"
                                                />
                                            </div>
                                            <div className="form-control">
                                                <label className="label py-0">
                                                    <span className="text-xs text-base-content/60">
                                                        no_legs
                                                    </span>
                                                </label>
                                                <input
                                                    type="number"
                                                    min={1}
                                                    step={1}
                                                    value={noLegs}
                                                    onChange={(e) =>
                                                        updateLegNoLegs(index, e.target.value)
                                                    }
                                                    className="input input-bordered input-sm h-9 w-full"
                                                />
                                            </div>
                                            <div className="form-control">
                                                <label className="label py-0">
                                                    <span className="text-xs text-base-content/60">
                                                        type
                                                    </span>
                                                </label>
                                                <select
                                                    value={strikeType}
                                                    onChange={(e) =>
                                                        updateLegStrikeType(
                                                            index,
                                                            e.target.value as LegStrikeType
                                                        )
                                                    }
                                                    className="select select-bordered select-sm h-9 w-full"
                                                >
                                                    <option value="FIXED">FIXED</option>
                                                    <option value="DYNAMIC">DYNAMIC</option>
                                                </select>
                                            </div>
                                            <span className="text-xs text-base-content/60 sm:pt-4">
                                                {resolved != null
                                                    ? `→ ${resolved} dist${
                                                          resolvedStrike != null
                                                              ? ` (${resolvedStrike})`
                                                              : ''
                                                      }`
                                                    : '—'}
                                            </span>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    ) : null}
                    </>
                    ) : null}
                </div>
                </div>
                </div>
            </div>
            ) : null}

            <div className={`collapse collapse-arrow join-item border-0 !rounded-none min-h-0${isCreate ? ' border-t border-base-300' : ''}`}>
                <input
                    type="checkbox"
                    aria-label="Show or hide General"
                    className="min-h-0"
                />
                <div className="collapse-title min-h-0 py-3 text-sm font-semibold text-base-content after:!top-1/2 after:!-translate-y-1/2">
                    General
                </div>
                <div className="collapse-content pt-0">
                <div className="px-0 pb-4 sm:px-1">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {!isCreate ? templateSelect : null}
            {!isCreate ? exchangeSelect : null}

                {!usePresetCreate ? (
                <div className="form-control">
                    <label className="label py-0"><span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Name</span></label>
                    <input 
                        type="text" 
                        name="name" 
                        value={formData.name} 
                        onChange={handleChange}
                        onKeyDown={(e) => {
                            if (e.key === "Enter") {
                                handleSubmit(e);
                            }
                        }}
                        className="input input-bordered input-sm h-9 w-full" 
                        required 
                    />
                </div>
                ) : null}
                <div className="form-control">
                    <label className="label py-0"><span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Status</span></label>
                    {isClient ? (
                        <input
                            type="text"
                            value="SAAS_CHECKING"
                            readOnly
                            className="input input-bordered input-sm h-9 w-full bg-base-200"
                        />
                    ) : (
                        <select name="status" value={formData.status} onChange={handleChange} className="select select-bordered select-sm h-9 w-full">
                            <option value="PRECHECK">PRECHECK</option>
                            <option value="CHECKING">CHECKING</option>
                            <option value="SAAS_CHECKING">SAAS_CHECKING</option>
                            <option value="ACTIVE">ACTIVE</option>
                            <option value="EXIT_CHECKING">EXIT_CHECKING</option>
                            <option value="EXITED">EXITED</option>
                            <option value="INACTIVE">INACTIVE</option>
                        </select>
                    )}
                </div>
                {/* <div className="form-control">
                    <label className="label"><span className="label-text">Strike Step</span></label>
                    <input type="number" name="strike_step" value={formData.strike_step} onChange={handleChange} className="input input-bordered w-full" />
                </div>
                <div className="form-control">
                    <label className="label"><span className="label-text">Strike Multiplier</span></label>
                    <input type="number" name="strike_multiplier" value={formData.strike_multiplier} onChange={handleChange} className="input input-bordered w-full" />
                </div> */}
                <div className="form-control">
                    <label className="label py-0"><span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Entry WS (%)</span></label>
                    <input 
                        type="number" 
                        step="0.01" 
                        required 
                        name="entry_ws" 
                        value={formData.entry_ws} 
                        onChange={handleChange}
                        onKeyDown={(e) => {
                            if (e.key === "Enter") {
                                handleSubmit(e);
                            }
                        }}
                        className="input input-bordered input-sm h-9 w-full" 
                    />
                </div>
                <div className="form-control">
                    <label className="label py-0"><span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Trigger WS (%)</span></label>
                    <input 
                        type="number" 
                        step="0.01" 
                        name="trigger_ws" 
                        value={formData.trigger_ws ?? 0} 
                        onChange={handleChange}
                        onKeyDown={(e) => {
                            if (e.key === "Enter") {
                                handleSubmit(e);
                            }
                        }}
                        className="input input-bordered input-sm h-9 w-full" 
                    />
                </div>
                <div className="form-control">
                    <label className="label py-0"><span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Exit WS (%)</span></label>
                    <input 
                        type="number" 
                        step="0.01" 
                        required 
                        name="exit_ws" 
                        value={formData.exit_ws} 
                        onChange={handleChange}
                        onKeyDown={(e) => {
                            if (e.key === "Enter") {
                                handleSubmit(e);
                            }
                        }}
                        className="input input-bordered input-sm h-9 w-full" 
                    />
                </div>

                <div className="form-control">
                    <label className="label py-0"><span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Entry Condition</span></label>
                    <select name="entry_condition" value={formData.entry_condition} onChange={handleChange} className="select select-bordered select-sm h-9 w-full">
                        <option value="LESS">LESS</option>
                        <option value="GREATER">GREATER</option>
                    </select>
                </div>
                <div className="form-control">
                    <label className="label py-0"><span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Exit PnL</span></label>
                    <input 
                        type="number" 
                        required 
                        step="0.01" 
                        name="exit_pnl" 
                        value={formData.exit_pnl} 
                        onChange={handleChange}
                        onKeyDown={(e) => {
                            if (e.key === "Enter") {
                                handleSubmit(e);
                            }
                        }}
                        className="input input-bordered input-sm h-9 w-full" 
                    />
                </div>

                

                <div className="form-control">
                    <label className="label py-0"><span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Margin Required</span></label>
                    <input 
                        type="number" 
                        step="0.01" 
                        name="margin_required" 
                        value={formData.margin_required} 
                        onChange={handleChange}
                        onKeyDown={(e) => {
                            if (e.key === "Enter") {
                                handleSubmit(e);
                            }
                        }}
                        className="input input-bordered input-sm h-9 w-full" 
                        required
                    />
                    <label className="label">
                        <span className="text-xs text-base-content/60">Auto-populated from template, but editable</span>
                    </label>
                </div>

                <div className="form-control">
                    <label className="label cursor-pointer justify-start gap-4 py-0">
                        <span className="label-text text-sm font-medium text-base-content/80 flex items-center gap-1">
                            Multiplier Allowed
                            <span className="tooltip tooltip-right" data-tip="When enabled, each user's quantity_multiplier will be applied to leg quantities when creating trade cycle legs.">
                                <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-base-300 text-base-content text-[10px] font-bold cursor-default select-none">i</span>
                            </span>
                        </span>
                        <input
                            type="checkbox"
                            name="multiplier_allowed"
                            checked={formData.multiplier_allowed ?? false}
                            onChange={handleChange}
                            className="toggle toggle-primary"
                        />
                    </label>
                </div>

                <div className="form-control">
                    <label className="label py-0">
                        <span className="label-text text-sm font-medium text-base-content/80 mb-1.5 flex items-center gap-1">
                            Order value factor
                            <span className="tooltip tooltip-right" data-tip="When set, replaces each profile's order value factor for batching on strategies from this builder. Leave empty to use the profile factor.">
                                <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-base-300 text-base-content text-[10px] font-bold cursor-default select-none">i</span>
                            </span>
                        </span>
                    </label>
                    <input
                        type="number"
                        // step="0.1"
                        min="1"
                        name="order_value_factor"
                        value={optionalNumberValue(formData.order_value_factor)}
                        onChange={handleChange}
                        placeholder="Use profile factor"
                        className="input input-bordered input-sm h-9 w-full"
                    />
                </div>

                <div className="form-control">
                    <label className="label cursor-pointer justify-start gap-4 py-0">
                        <span className="label-text text-sm font-medium text-base-content/80 flex items-center gap-1">
                            Adjustment required
                            <span className="tooltip tooltip-right" data-tip="When off, auto adjustment pushes are skipped. Manual staff pushes and the initial entry still run. Greeks stay on the dashboard.">
                                <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-base-300 text-base-content text-[10px] font-bold cursor-default select-none">i</span>
                            </span>
                        </span>
                        <input
                            type="checkbox"
                            name="adjustment_required"
                            checked={formData.adjustment_required ?? true}
                            onChange={handleChange}
                            className="toggle toggle-primary"
                        />
                    </label>
                </div>

                <div className="form-control">
                    <label className="label cursor-pointer justify-start gap-4 py-0">
                        <span className="label-text text-sm font-medium text-base-content/80 flex items-center gap-1">
                            Batch required
                            <span className="tooltip tooltip-right" data-tip="When off, entry, exit, match, and position-adjust orders are placed in one batch instead of being split by order value.">
                                <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-base-300 text-base-content text-[10px] font-bold cursor-default select-none">i</span>
                            </span>
                        </span>
                        <input
                            type="checkbox"
                            name="batch_required"
                            checked={formData.batch_required ?? true}
                            onChange={handleChange}
                            className="toggle toggle-primary"
                        />
                    </label>
                </div>

                <div className="form-control">
                    <label className="label cursor-pointer justify-start gap-4 py-0">
                        <span className="label-text text-sm font-medium text-base-content/80 flex items-center gap-1">
                            Auto-approve adjustments (after v1)
                            <span className="tooltip tooltip-right" data-tip="When enabled, adjustments from v2 onward are approved and orders placed automatically — no admin Approve click. v1 always requires manual approval.">
                                <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-base-300 text-base-content text-[10px] font-bold cursor-default select-none">i</span>
                            </span>
                        </span>
                        <input
                            type="checkbox"
                            name="auto_approve_adjustments"
                            checked={formData.auto_approve_adjustments ?? false}
                            onChange={handleChange}
                            className="toggle toggle-primary"
                        />
                    </label>
                </div>

                <div className="form-control">
                    <label className="label py-0">
                        <span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Auto Approve Max (per strategy)</span>
                    </label>
                    <input
                        type="number"
                        min={1}
                        step={1}
                        name="auto_approve_max"
                        value={optionalNumberValue(formData.auto_approve_max)}
                        onChange={handleChange}
                        disabled={!formData.auto_approve_adjustments}
                        placeholder={formData.auto_approve_adjustments ? 'e.g. 3' : 'Enable auto-approve first'}
                        className="input input-bordered input-sm h-9 w-full"
                    />
                    <label className="label">
                        <span className="text-xs text-base-content/60">Max auto-approved adjustments (v2+) per deployed strategy</span>
                    </label>
                </div>

                <div className="form-control">
                    <label className="label cursor-pointer justify-start gap-4 py-0">
                        <span className="label-text text-sm font-medium text-base-content/80 flex items-center gap-1">
                            Auto Match Allowed
                            <span className="tooltip tooltip-right" data-tip="When enabled, Celery can place batch match orders when follower positions diverge from master (per-cycle max applies).">
                                <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-base-300 text-base-content text-[10px] font-bold cursor-default select-none">i</span>
                            </span>
                        </span>
                        <input
                            type="checkbox"
                            name="auto_match_allowed"
                            checked={formData.auto_match_allowed ?? false}
                            onChange={handleChange}
                            className="toggle toggle-primary"
                        />
                    </label>
                </div>

                <div className="form-control">
                    <label className="label py-0">
                        <span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Auto Match Max (per trade cycle)</span>
                    </label>
                    <input
                        type="number"
                        min={1}
                        step={1}
                        name="auto_match_max"
                        value={optionalNumberValue(formData.auto_match_max)}
                        onChange={handleChange}
                        disabled={!formData.auto_match_allowed}
                        placeholder={formData.auto_match_allowed ? 'e.g. 3' : 'Enable auto match first'}
                        className="input input-bordered input-sm h-9 w-full"
                    />
                    <label className="label">
                        <span className="text-xs text-base-content/60">Max automated match batch runs per follower trade cycle</span>
                    </label>
                </div>

                {!isClient && (
                <div className="form-control md:col-span-2">
                    <label className="label py-0"><span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Supergroups</span></label>
                    <div className="w-full h-28 overflow-y-auto rounded-btn border border-base-300 bg-base-100 p-2 space-y-1">
                        {supergroups.length === 0 ? (
                            <p className="text-sm text-base-content/50 px-1">
                                {loadingSupergroups ? 'Loading supergroups…' : 'No supergroups available'}
                            </p>
                        ) : (
                            supergroups.map(sg => (
                                <label
                                    key={sg.id}
                                    className="flex items-center gap-2 cursor-pointer rounded px-1 py-0.5 text-sm hover:bg-base-200"
                                >
                                    <input
                                        type="checkbox"
                                        className="checkbox checkbox-xs checkbox-primary"
                                        checked={formData.supergroup_ids?.includes(sg.id) ?? false}
                                        onChange={(e) => toggleSupergroup(sg.id, e.target.checked)}
                                        disabled={loadingSupergroups}
                                    />
                                    <span>
                                        {sg.name}
                                        {sg.risk_profile ? ` (${sg.risk_profile})` : ''}
                                    </span>
                                </label>
                            ))
                        )}
                    </div>
                    <label className="label">
                        <span className="text-xs text-base-content/60">Select one or more supergroups</span>
                    </label>
                </div>
                )}

            </div>
            </div>
            </div>
            </div>

            <div className="collapse collapse-arrow join-item border-0 !rounded-none border-t border-base-300 min-h-0">
                <input
                    type="checkbox"
                    aria-label="Show or hide Adjustment"
                    className="min-h-0"
                />
                <div className="collapse-title min-h-0 py-3 text-sm font-semibold text-base-content after:!top-1/2 after:!-translate-y-1/2">
                    Adjustment
                </div>
                <div className="collapse-content pt-0">
                <div className="px-0 pb-4 sm:px-1">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="form-control md:col-span-2">
                    <label className="label py-0">
                        <span className="label-text text-sm font-medium text-base-content/80">
                            Absolute delta band (lakhs, combined underlyings)
                        </span>
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label className="label py-0">
                                <span className="label-text text-xs text-base-content/70">Min (lakhs)</span>
                            </label>
                            <input
                                type="number"
                                step="any"
                                name="delta_band_min"
                                value={optionalNumberValue(formData.delta_band_min)}
                                onChange={handleChange}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') handleSubmit(e);
                                }}
                                placeholder="e.g. -2 (empty = off)"
                                className="input input-bordered input-sm h-9 w-full"
                            />
                        </div>
                        <div>
                            <label className="label py-0">
                                <span className="label-text text-xs text-base-content/70">Max (lakhs)</span>
                            </label>
                            <input
                                type="number"
                                step="any"
                                name="delta_band_max"
                                value={optionalNumberValue(formData.delta_band_max)}
                                onChange={handleChange}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') handleSubmit(e);
                                }}
                                placeholder="e.g. 2 (both required to enable)"
                                className="input input-bordered input-sm h-9 w-full"
                            />
                        </div>
                    </div>
                    <label className="label">
                        <span className="text-xs text-base-content/60">
                            Leave either field empty to disable. Values are in lakhs (2 = ₹2L).
                            Breach check: sum(net_delta × spot) across all underlyings vs min/max × 1,00,000.
                        </span>
                    </label>
                </div>

                {initialData && !isClient ? (
                    <UnderlyingDividendSection
                        symbols={(initialData.builder_legs || []).map((leg) => leg.symbol)}
                    />
                ) : null}

                <div className="form-control md:col-span-2">
                    <label className="label py-0">
                        <span className="label-text text-sm font-medium text-base-content/80">
                            Spot deviation band (%) from last captured spot
                        </span>
                    </label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <label className="label py-0">
                                <span className="label-text text-xs text-base-content/70">Min deviation %</span>
                            </label>
                            <input
                                type="number"
                                step="any"
                                max={-0.01}
                                name="spot_dev_pct_min"
                                value={optionalNumberValue(formData.spot_dev_pct_min)}
                                onChange={handleChange}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') handleSubmit(e);
                                }}
                                placeholder="e.g. -1.5"
                                className="input input-bordered input-sm h-9 w-full"
                            />
                        </div>
                        <div>
                            <label className="label py-0">
                                <span className="label-text text-xs text-base-content/70">Max deviation %</span>
                            </label>
                            <input
                                type="number"
                                step="any"
                                min={0.01}
                                name="spot_dev_pct_max"
                                value={optionalNumberValue(formData.spot_dev_pct_max)}
                                onChange={handleChange}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') handleSubmit(e);
                                }}
                                placeholder="e.g. 1.5 (both required to enable)"
                                className="input input-bordered input-sm h-9 w-full"
                            />
                        </div>
                    </div>
                    <label className="label">
                        <span className="text-xs text-base-content/60">
                            Leave either field empty to disable spot deviation checks.
                            Min cannot be greater than -0.01. Max cannot be less than 0.01.
                        </span>
                    </label>
                </div>

                <div className="form-control">
                    <label className="label py-0">
                        <span className="label-text text-sm font-medium text-base-content/80">Lots per delta-band adjustment</span>
                    </label>
                    <input
                        type="number"
                        step="1"
                        min="0"
                        name="num_lots_delta_band_adjust"
                        value={optionalNumberValue(formData.num_lots_delta_band_adjust)}
                        onChange={handleChange}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') handleSubmit(e);
                        }}
                        placeholder="e.g. 1 (required for auto push)"
                        className="input input-bordered input-sm h-9 w-full"
                    />
                </div>

                <div className="form-control">
                    <label className="label py-0">
                        <span className="label-text text-sm font-medium text-base-content/80">Adjustment strike distance (strikes from ATM)</span>
                    </label>
                    <input
                        type="number"
                        step="1"
                        name="adjustment_strike_distance"
                        value={formData.adjustment_strike_distance ?? 0}
                        onChange={handleChange}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') handleSubmit(e);
                        }}
                        placeholder="0 = ATM"
                        className="input input-bordered input-sm h-9 w-full"
                    />
                    <label className="label">
                        <span className="text-xs text-base-content/60">
                            0 = ATM. +2 → CE at ATM+2×step, PE at ATM−2×step.
                        </span>
                    </label>
                </div>

                <div className="form-control">
                    <label className="label cursor-pointer justify-start gap-4 py-0">
                        <span className="label-text text-sm font-medium text-base-content/80">Shift (ITM/OTM → ATM) enabled</span>
                        <input
                            type="checkbox"
                            name="shift_enabled"
                            checked={formData.shift_enabled ?? false}
                            onChange={handleChange}
                            className="toggle toggle-primary"
                        />
                    </label>
                </div>

                <div className="form-control">
                    <label className="label cursor-pointer justify-start gap-4 py-0">
                        <span className="label-text text-sm font-medium text-base-content/80">Compulsory shift (full qty, top priority)</span>
                        <input
                            type="checkbox"
                            name="compulsory_shift_enabled"
                            checked={formData.compulsory_shift_enabled ?? false}
                            onChange={handleChange}
                            className="toggle toggle-primary"
                        />
                    </label>
                </div>

                <div className="form-control">
                    <label className="label py-0">
                        <span className="label-text text-sm font-medium text-base-content/80">Shift distance ITM (strikes)</span>
                    </label>
                    <input
                        type="number"
                        step="any"
                        name="shift_strike_distance_itm"
                        value={optionalNumberValue(formData.shift_strike_distance_itm)}
                        onChange={handleChange}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') handleSubmit(e);
                        }}
                        className="input input-bordered input-sm h-9 w-full"
                    />
                </div>
                <div className="form-control">
                    <label className="label py-0">
                        <span className="label-text text-sm font-medium text-base-content/80">Shift distance OTM (strikes)</span>
                    </label>
                    <input
                        type="number"
                        step="any"
                        name="shift_strike_distance_otm"
                        value={optionalNumberValue(formData.shift_strike_distance_otm)}
                        onChange={handleChange}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') handleSubmit(e);
                        }}
                        className="input input-bordered input-sm h-9 w-full"
                    />
                </div>

                <div className="form-control md:col-span-2">
                    <label className="label py-0">
                        <span className="label-text text-sm font-medium text-base-content/80">Sell exposure limit (lacs)</span>
                    </label>
                    <input
                        type="number"
                        step="any"
                        name="sell_exposure_limit_lacs"
                        value={optionalNumberValue(formData.sell_exposure_limit_lacs)}
                        onChange={handleChange}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') handleSubmit(e);
                        }}
                        className="input input-bordered input-sm h-9 w-full max-w-md"
                    />
                </div>
            </div>
            </div>
            </div>
            </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={onCancel} disabled={isSubmitting} className="btn btn-ghost btn-sm">
                    Cancel
                </button>
                <button
                    type="submit"
                    disabled={isSubmitting || (!initialData && Boolean(legPresetConfig) && !presetReady)}
                    className="btn btn-primary btn-sm min-w-[5.5rem] gap-2"
                >
                    {isSubmitting ? (
                        <>
                            <span className="loading loading-spinner loading-xs" aria-hidden />
                            {initialData ? "Updating…" : "Creating…"}
                        </>
                    ) : (
                        initialData ? "Update" : "Create"
                    )}
                </button>
            </div>
        </form>
    );
}
