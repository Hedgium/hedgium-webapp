import React, { useState, useEffect } from 'react';
import { BuilderLeg, BuilderLegCreate, BuilderLegUpdate } from '@/types/builder';
import AsyncSelect from 'react-select/async';
import type { StylesConfig } from 'react-select';
import { authFetch } from '@/utils/api';
import { Loader2 } from 'lucide-react';

interface LegFormProps {
    initialData?: BuilderLeg;
    builderId: number;
    onSubmit: (data: BuilderLegCreate | BuilderLegUpdate) => void | Promise<void>;
    onCancel: () => void;
    exchange: string;
    defaultExpiry?: string | null;
    showAdjustmentExpiry?: boolean;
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

interface Option {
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
    exists: boolean;
}

// Wires DaisyUI v5 CSS variables into react-select so it respects the active theme.
const reactSelectStyles: StylesConfig<Option> = {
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
        boxShadow: '0 4px 12px rgba(0,0,0,0.25)',
    }),
    menuList: (base) => ({
        ...base,
        backgroundColor: 'var(--color-base-100)',
    }),
    option: (base, state) => ({
        ...base,
        backgroundColor: state.isSelected
            ? 'var(--color-primary)'
            : state.isFocused
            ? 'var(--color-base-200)'
            : 'transparent',
        color: state.isSelected ? 'var(--color-primary-content)' : 'var(--color-base-content)',
        cursor: 'pointer',
    }),
    singleValue: (base) => ({
        ...base,
        color: 'var(--color-base-content)',
    }),
    input: (base) => ({
        ...base,
        color: 'var(--color-base-content)',
    }),
    placeholder: (base) => ({
        ...base,
        color: 'color-mix(in oklch, var(--color-base-content) 45%, transparent)',
    }),
    indicatorSeparator: (base) => ({
        ...base,
        backgroundColor: 'var(--color-base-300)',
    }),
    dropdownIndicator: (base) => ({
        ...base,
        color: 'color-mix(in oklch, var(--color-base-content) 60%, transparent)',
    }),
    clearIndicator: (base) => ({
        ...base,
        color: 'color-mix(in oklch, var(--color-base-content) 60%, transparent)',
        '&:hover': { color: 'var(--color-error)' },
    }),
    noOptionsMessage: (base) => ({
        ...base,
        color: 'var(--color-base-content)',
        backgroundColor: 'var(--color-base-100)',
    }),
    loadingMessage: (base) => ({
        ...base,
        color: 'var(--color-base-content)',
        backgroundColor: 'var(--color-base-100)',
    }),
};

export default function LegForm({ initialData, builderId, onSubmit, onCancel, exchange, defaultExpiry, showAdjustmentExpiry }: LegFormProps) {

    // Helper function to convert ISO datetime to YYYY-MM-DD format
    const formatDateForInput = (dateString: string | null | undefined): string => {
        if (!dateString) return '';
        // Extract just the date part (YYYY-MM-DD) from ISO format
        return dateString.split('T')[0];
    };

    // Helper function to format date for API (YY MMM DD)
    const formatDateForAPI = (dateString: string): string => {
        if (!dateString) return '';
        const date = new Date(dateString);
        const year = date.getFullYear().toString().slice(-2);
        const month = date.toLocaleString('en-US', { month: 'short' }).toUpperCase();
        const day = date.getDate().toString().padStart(2, '0');
        return `${year} ${month} ${day}`;
    };

    const [formData, setFormData] = useState<Partial<BuilderLegCreate>>({
        strategy_builder_id: builderId,
        strike_type: 'DYNAMIC',
        strike_step: 50,
        strike_distance: 0,
        strike: 0,
        token: '',
        symbol: '',
        expiry: formatDateForInput(defaultExpiry) || null,
        option_type: 'CE',
        action: 'BUY',
        // price: 0,
        quantity: 75,
        lot_size: 75,
        ...(showAdjustmentExpiry ? { is_adjustment_leg: false } : {}),
    });


    const [noOfLots, setNoOfLots] = useState<number>(1); // Default number of lots
    const [instrumentData, setInstrumentData] = useState<InstrumentSearchResult | null>(null);
    const [currentPrice, setCurrentPrice] = useState<number | null>(null);
    const [expiryOptions, setExpiryOptions] = useState<string[]>([]);

    // Mixed builders pick the real exchange per leg.
    const mixedLegExchanges =
        exchange === 'NFO_BFO' ? (['NFO', 'BFO'] as const) : exchange === 'MCX_NCO' ? (['MCX', 'NCO'] as const) : null;
    const [legExchange, setLegExchange] = useState<string>(exchange === 'MCX_NCO' ? 'MCX' : 'NFO');
    const effectiveExchange = mixedLegExchanges ? legExchange : exchange;
    const isCommodityExchange = effectiveExchange === 'MCX' || effectiveExchange === 'NCO';

    const calculateATMStrike = (currentPrice: number, strikeStep: number, strikeMultiplier: number = 1): number => {
        const step = strikeStep * strikeMultiplier;
        if (step === 0) return 0;
        return Math.round(currentPrice / step) * step;
    };



    const [isSubmitting, setIsSubmitting] = useState(false);

    const [validationStatus, setValidationStatus] = useState<{
        isValidating: boolean;
        isValid: boolean;
        message: string;
        validatedSymbol: string;
    }>({
        isValidating: false,
        isValid: false,
        message: '',
        validatedSymbol: ''
    });

    useEffect(() => {
        if (initialData) {
            setFormData({
                strategy_builder_id: builderId,
                strike_type: initialData.strike_type,
                strike_step: initialData.strike_step,
                strike_distance: initialData.strike_distance,
                strike: initialData.strike,
                token: initialData.token,
                symbol: initialData.symbol,
                // period: initialData.period,
                expiry: formatDateForInput(initialData.expiry),
                option_type: initialData.option_type,
                action: initialData.action,
                price: initialData.price,
                quantity: initialData.quantity,
                lot_size: initialData.lot_size,
                ...(showAdjustmentExpiry
                    ? { is_adjustment_leg: initialData.is_adjustment_leg ?? false }
                    : {}),
                
            });
            setNoOfLots(initialData.quantity / initialData.lot_size);
            if (exchange === 'NFO_BFO') {
                setLegExchange(initialData.exchange === 'BFO' ? 'BFO' : 'NFO');
            } else if (exchange === 'MCX_NCO') {
                setLegExchange(initialData.exchange === 'NCO' ? 'NCO' : 'MCX');
            }
        } else {
            setLegExchange(exchange === 'MCX_NCO' ? 'MCX' : 'NFO');
        } 
    }, [initialData, builderId, exchange, showAdjustmentExpiry]);


    useEffect(() => {
        const atm = calculateATMStrike(currentPrice, formData.strike_step, 1);
        const atmNew = atm + formData.strike_distance * formData.strike_step;
        setFormData(prev => ({
            ...prev,
            strike: atmNew
        }));

    }, [formData.strike_type, formData.strike_distance, currentPrice]);

    // Validate instrument whenever relevant fields change
    useEffect(() => {
        // console.log(formData.symbol);
        const validateInstrument = async () => {
            // Check if all required fields are filled
            if (!formData.symbol || !formData.expiry || !formData.strike || !formData.option_type) {
                setValidationStatus({
                    isValidating: false,
                    isValid: false,
                    message: '',
                    validatedSymbol: ''
                });
                return;
            }

            setValidationStatus(prev => ({
                ...prev,
                isValidating: true,
                message: 'Validating instrument...'
            }));

            try {
                const dateFormatted = formatDateForAPI(formData.expiry);
                // console.log(formData.symbol, dateFormatted, formData.strike.toString(), formData.option_type, effectiveExchange);
                const response = await authFetch('market/instruments/validate?security=' + encodeURIComponent(formData.symbol) + '&date=' + dateFormatted + '&strike=' + formData.strike.toString() + '&option=' + formData.option_type + '&exchange=' + effectiveExchange);
                const data = await response.json();

                setInstrumentData(data);

                if (data.exists) {
                    // Set lot size from API and calculate quantity
                    const apiLotSize = data.lot_size || 75;

                    // setLotSize(apiLotSize);

                    setFormData(prev => ({
                        ...prev,
                        lot_size: apiLotSize,
                        quantity: apiLotSize * noOfLots // Calculate: lot_size × no_of_lots
                    }));

                    setValidationStatus({
                        isValidating: false,
                        isValid: true,
                        message: `✓ Valid options contract: ${data.tradingsymbol} (Lot size: ${apiLotSize})`,
                        validatedSymbol: data.tradingsymbol
                    });
                } else {
                    setValidationStatus({
                        isValidating: false,
                        isValid: false,
                        message: `✗ ${data.message}`,
                        validatedSymbol: ''
                    });
                }
            } catch (error) {
                // console.error('Error validating instrument:', error);
                setValidationStatus({
                    isValidating: false,
                    isValid: false,
                    message: '✗ Error validating instrument',
                    validatedSymbol: ''
                });
            }
        }
        // Debounce validation
        const timeoutId = setTimeout(validateInstrument, 500);
        return () => clearTimeout(timeoutId);
    }, [formData.symbol, formData.expiry, formData.strike, formData.option_type, effectiveExchange]);

    // Fetch price when symbol changes

    async function fetchTokenPrice(token: string) {
        try {
            const response = await authFetch('market/quotes/', {}, {
                instruments: token
            });
            const data = await response.json();
            // console.log(data);
            return data.data[token];
        } catch (error) {
            console.error("Error fetching quote:", error);
            return null;
        }
    }

    // Fetch price when token changes
    useEffect(() => {
        const fetchPrice = async () => {
            if (!formData.token) return;
            const data = await fetchTokenPrice(formData.token);
            setCurrentPrice(data.last_price);
        };

        const timeoutId = setTimeout(fetchPrice, 500);
        return () => clearTimeout(timeoutId);
    }, [formData.token]);

    // Load available expiries for the selected underlying
    useEffect(() => {
        const symbol = formData.symbol;
        if (!symbol) {
            setExpiryOptions([]);
            return;
        }
        let cancelled = false;
        const loadExpiries = async () => {
            try {
                const exRes = await authFetch('optionchain/expiries/', {}, {
                    underlying_symbol: symbol,
                    exchange: effectiveExchange || 'NFO',
                });
                const exData = await exRes.json();
                const list: string[] = Array.isArray(exData.expiries) ? exData.expiries : [];
                const listed = expiriesWithinMonths(list);
                if (cancelled) return;
                setExpiryOptions((prev) => {
                    const current = formatDateForInput(formData.expiry);
                    const merged = new Set(listed);
                    if (current) merged.add(current);
                    for (const d of prev) merged.add(d);
                    return Array.from(merged).sort();
                });
                if (!formData.expiry && listed[0]) {
                    setFormData((prev) => ({ ...prev, expiry: prev.expiry || listed[0] }));
                }
            } catch {
                if (!cancelled) setExpiryOptions([]);
            }
        };
        void loadExpiries();
        return () => {
            cancelled = true;
        };
        // Intentionally omit formData.expiry from deps — only re-fetch on symbol/exchange.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [formData.symbol, effectiveExchange]);

    // Keep the selected/edit expiry visible even when it sits outside the 4-month window.
    useEffect(() => {
        const current = formatDateForInput(formData.expiry);
        if (!current) return;
        setExpiryOptions((prev) =>
            prev.includes(current) ? prev : [...prev, current].sort()
        );
    }, [formData.expiry]);


    async function fetchDepthToken() {
        // console.log(instrumentData);
        const data = await fetchTokenPrice(instrumentData?.instrument_token.toString());

        // console.log(data);

        if (formData.action == "BUY") {
            setFormData(prev => ({
                ...prev,
                price: data?.depth.buy[0].price
            }));
        } else {
            setFormData(prev => ({
                ...prev,
                price: data?.depth.sell[0].price
            }));
        }
    }

    useEffect(() => {
        if (instrumentData?.exists) {
            // console.log("fdfdf")
        }
        fetchDepthToken();
    }, [instrumentData, formData?.action]);


    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
        const { name, value } = e.target;
        const input = e.target;
        if (input instanceof HTMLInputElement && input.type === 'checkbox') {
            setFormData(prev => ({ ...prev, [name]: input.checked }));
            return;
        }
        setFormData(prev => {
            const updates: Partial<typeof prev> = {
                [name]: name === 'strike' || name === 'quantity' || name === 'strike_step' || name === 'strike_distance' || name === 'lot_size'
                    ? parseInt(value)
                    : name === 'price'
                        ? parseFloat(value)
                        : value
            };
            if (name === 'strike_type' && value === 'DYNAMIC') {
                updates.strike_distance = 0;
            }
            return { ...prev, ...updates };
        });
    };

    const loadOptions = async (inputValue: string) => {
        if (!inputValue) return [];
        try {
            const instrumentType = isCommodityExchange ? 'FUT' : 'EQ';
            // MCX_NCO builders always use the MCX future as the underlying.
            const underlyingExchange = exchange === 'MCX_NCO' ? 'MCX' : effectiveExchange;
            const exchangeParam = isCommodityExchange ? '&exchange=' + encodeURIComponent(underlyingExchange) : '';
            const response = await authFetch('market/instruments/search/?instrument_type=' + instrumentType + '&q=' + encodeURIComponent(inputValue) + exchangeParam);
            const data = await response.json();
            return data.map((item: InstrumentSearchResult) => ({
                label: `${item.tradingsymbol} - ${item.name} - ${item.exchange}`,
                value: item.tradingsymbol,
                token: item.instrument_token.toString(),
                lot_size: item.lot_size
            }));
        } catch (error) {
            console.error("Error fetching instruments:", error);
            return [];
        }
    };

    const handleSymbolChange = async (option: Option | null) => {
        if (option) {
            // Keep only the first word of the symbol

           // this one for nifty and banknifty
            const firstWord = option.value.split(' ')[0];
            const parts = option.label.split(" - ");
            const lastWord = parts[1];
            

            let symbol = '';
            if (isCommodityExchange) { symbol = lastWord; } else { symbol = firstWord; }
            setFormData(prev => ({
                ...prev,
                symbol: symbol,
                token: option.token
            }));

            // Fetch strike step for the selected symbol
            try {
                const response = await authFetch(`market/get/${symbol}`);
                if (response.ok) {
                    const data = await response.json();
                    if (data.strike_step) {
                        const numericStep = Number(data.strike_step);
                        setFormData(prev => ({
                            ...prev,
                            strike_step: Number.isFinite(numericStep) ? numericStep : prev.strike_step
                        }));
                    }
                }
            } catch (error) {
                console.error("Error fetching strike step:", error);
            }
        }
    };

    const handleSubmit = async (e?: React.FormEvent | React.KeyboardEvent) => {
        if (e) {
            e.preventDefault();
        }
        if (!validationStatus.isValid) {
            alert('Please ensure the instrument is valid before submitting');
            return;
        }
        setIsSubmitting(true);
        try {
        const payload = { ...formData } as BuilderLegCreate | BuilderLegUpdate;
        payload.exchange = effectiveExchange;
        await Promise.resolve(onSubmit(payload));
        } finally {
            setIsSubmitting(false);
        }
    };



    return (
        <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">


                {mixedLegExchanges && (
                    <div className="form-control">
                        <label className="label py-0"><span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Exchange</span></label>
                        <select
                            value={legExchange}
                            onChange={(e) => setLegExchange(e.target.value)}
                            className="select select-bordered select-sm h-9 w-full"
                        >
                            {mixedLegExchanges.map((ex) => (
                                <option key={ex} value={ex}>{ex}</option>
                            ))}
                        </select>
                    </div>
                )}

                {/* Symbol (Underlying) - searchable */}
                <div className="form-control">
                    <label className="label py-0"><span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Symbol (Underlying)</span></label>
                    <AsyncSelect
                        cacheOptions
                        defaultOptions
                        loadOptions={loadOptions}
                        onChange={handleSymbolChange}
                        value={formData.symbol ? { label: formData.symbol, value: formData.symbol, token: formData.token || '', lot_size: 0 } : null}
                        className="react-select-container"
                        classNamePrefix="react-select"
                        placeholder="Search Symbol (e.g., NIFTY, BANKNIFTY)..."
                        styles={reactSelectStyles}
                    />

                    <label className="label py-0"><span className="label-text text-sm text-base-content/60">Token: {formData.token}, Price: {currentPrice}, Strike Step: {formData.strike_step}</span></label>

                </div>

                {/* <div className="form-control">
                    <label className="label py-0"><span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Token</span></label>
                    <input type="text" name="token" value={formData.token} className="input input-bordered input-sm h-9 w-full bg-base-200" readOnly />
                </div> */}

                {/* <div className="form-control">
                    <label className="label py-0"><span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Current Price</span></label>
                    <input type="number" value={currentPrice !== null ? currentPrice : ''} className="input input-bordered input-sm h-9 w-full bg-base-200" readOnly />
                </div> */}

                {/* Strike Type Selection */}
                <div className="form-control">
                    <label className="label py-0"><span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Strike Type</span></label>
                    <select name="strike_type" value={formData.strike_type} onChange={handleChange} className="select select-bordered select-sm h-9 w-full">
                        <option value="FIXED">FIXED</option>
                        <option value="DYNAMIC">DYNAMIC</option>
                    </select>
                    <label className="label py-0">
                        <span className="label-text text-sm text-base-content/60">
                            ATM: {currentPrice !== null ? calculateATMStrike(currentPrice, formData.strike_step, 1) : '-'}
                        </span>
                    </label>

                </div>


                <div className="form-control">
                    <label className="label py-0"><span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Strike Distance (ATM +/-)</span></label>
                    <input 
                        type="number" 
                        name="strike_distance" 
                        value={formData.strike_distance} 
                        onChange={handleChange}
                        onKeyDown={(e) => {
                            if (e.key === "Enter") {
                                handleSubmit(e);
                            }
                        }}
                        className="input input-bordered input-sm h-9 w-full" 
                    />
                    {formData.strike_type === 'DYNAMIC' ? (
                        <label className="label py-0">
                            <span className="label-text text-sm text-base-content/60">
                                Calculated strike: {formData.strike ?? '—'}
                                {formData.strike_step != null ? ` (step ${formData.strike_step})` : ''}
                            </span>
                        </label>
                    ) : null}
                </div>

                {formData.strike_type === 'FIXED' && (<div className="form-control">
                    <label className="label py-0"><span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Calculated Strike</span></label>
                    <input 
                        type="number" 
                        name="strike" 
                        value={formData.strike} 
                        onChange={handleChange}
                        onKeyDown={(e) => {
                            if (e.key === "Enter") {
                                handleSubmit(e);
                            }
                        }}
                        className="input input-bordered input-sm h-9 w-full" 
                        required 
                    />
                    <label className="label py-0"><span className="label-text text-sm text-base-content/60">Strike Step: {formData.strike_step}</span></label>

                </div>
                )}


                <div className="form-control">
                    <label className="label py-0"><span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Expiry</span></label>
                    <select
                        name="expiry"
                        value={formData.expiry || ''}
                        onChange={handleChange}
                        className="select select-bordered select-sm h-9 w-full"
                        required
                        disabled={!formData.symbol || !expiryOptions.length}
                    >
                        <option value="">
                            {!formData.symbol
                                ? 'Select symbol first'
                                : expiryOptions.length
                                    ? 'Select expiry...'
                                    : 'Loading expiries...'}
                        </option>
                        {expiryOptions.map((d) => (
                            <option key={d} value={d}>{d}</option>
                        ))}
                    </select>
                </div>


                {showAdjustmentExpiry && (
                    <div className="form-control md:col-span-2">
                        <label className="label cursor-pointer justify-start gap-4 py-0">
                            <span className="label-text text-sm font-medium text-base-content/80">
                                Use this expiry for automated adjustments
                            </span>
                            <input
                                type="checkbox"
                                name="is_adjustment_leg"
                                checked={formData.is_adjustment_leg ?? false}
                                onChange={handleChange}
                                className="toggle toggle-primary"
                            />
                        </label>
                    </div>
                )}



                <div className="form-control">
                    <label className="label py-0"><span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Option Type</span></label>
                    <select name="option_type" value={formData.option_type} onChange={handleChange} className="select select-bordered select-sm h-9 w-full">
                        <option value="CE">CE</option>
                        <option value="PE">PE</option>
                    </select>
                </div>

                {/* <div className="form-control">
                    <label className="label py-0"><span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Period</span></label>
                    <select name="period" value={formData.period} onChange={handleChange} className="select select-bordered select-sm h-9 w-full">
                        <option value="WEEKLY">WEEKLY</option>
                        <option value="MONTHLY">MONTHLY</option>
                    </select>
                </div> */}


                <div className="form-control">
                    <label className="label py-0"><span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Action</span></label>
                    <select name="action" value={formData.action} onChange={handleChange} className="select select-bordered select-sm h-9 w-full">
                        <option value="BUY">BUY</option>
                        <option value="SELL">SELL</option>
                    </select>
                </div>


                <div className="form-control">
                    <label className="label py-0"><span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Price</span></label>
                    <input 
                        type="number" 
                        step="0.01" 
                        name="price" 
                        value={formData.price} 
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
                    <label className="label py-0"><span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Lot Size (Auto-filled)</span></label>
                    <input
                        type="number"
                        name="lot_size"
                        value={formData.lot_size}
                        onChange={(e)=>{
                            setFormData(prev => ({
                                ...prev,
                                lot_size: parseInt(e.target.value),
                                quantity: parseInt(e.target.value) * noOfLots
                            }));
                        }}
                        onKeyDown={(e) => {
                            if (e.key === "Enter") {
                                handleSubmit(e);
                            }
                        }}
                        className="input input-bordered input-sm h-9 w-full bg-base-200"
                    />
                </div>

                <div className="form-control">
                    <label className="label py-0"><span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Number of Lots</span></label>
                    <input
                        type="number"
                        value={noOfLots}
                        onChange={(e) => {
                            const newNoOfLots = parseInt(e.target.value) || 1;
                            setNoOfLots(newNoOfLots);
                            // Recalculate quantity: lot_size × no_of_lots
                            setFormData(prev => ({
                                ...prev,
                                quantity: formData.lot_size * newNoOfLots
                            }));
                        }}
                        onKeyDown={(e) => {
                            if (e.key === "Enter") {
                                handleSubmit(e);
                            }
                        }}
                        className="input input-bordered input-sm h-9 w-full"
                        min="1"
                    />

                    <label className="label py-0"><span className="label-text text-sm text-base-content/60">Lot Size: {formData.lot_size}, Quantity: {formData.quantity}</span></label>
                </div>

                {/* <div className="form-control">
                    <label className="label py-0"><span className="label-text text-sm font-medium text-base-content/80 mb-1.5">Quantity (Lot Size × No. of Lots)</span></label>
                    <input
                        type="number"
                        name="quantity"
                        value={formData.quantity}
                        className="input input-bordered input-sm h-9 w-full bg-base-200"
                        readOnly
                    />
                </div> */}
            </div>

            {/* Validation Status */}
            <div className="form-control md:col-span-2">
                <div className={`alert ${validationStatus.isValid ? 'alert-success' : validationStatus.message ? 'alert-warning' : 'alert-info'}`}>
                    <span>{validationStatus.message || 'Fill in the fields above to validate instrument'}</span>
                </div>
            </div>


            <div className="flex justify-end gap-2 mt-6">
                <button type="button" onClick={onCancel} className="btn btn-ghost btn-sm" disabled={isSubmitting}>Cancel</button>
                <button type="submit" className="btn btn-primary btn-sm" disabled={!validationStatus.isValid || isSubmitting}>
                    {isSubmitting ? (
                        <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            {initialData ? 'Updating...' : 'Adding leg...'}
                        </>
                    ) : (
                        initialData ? 'Update' : 'Add Leg'
                    )}
                </button>
            </div>
        </form>
    );
}
