const supported = new Set(Intl.supportedValuesOf('currency'))
const currencyNames = new Intl.DisplayNames(['en'], { type: 'currency' })

export const currencyOptions = [...supported].map(code => ({ code, name: currencyNames.of(code) ?? code }))

export function currencyCode(value: string) {
    const code = value.trim().toUpperCase()
    if (!supported.has(code)) throw new RangeError('Select a supported ISO 4217 currency.')
    return code
}

export function formatCurrency(amount: number, storedCurrency: string, locale?: string) {
    try {
        const currency = currencyCode(storedCurrency)
        const formatter = new Intl.NumberFormat(locale, { style: 'currency', currency })
        const storedScale = amount.toFixed(3).replace(/0+$/, '').split('.')[1]?.length ?? 0
        const displayScale = Math.max(storedScale, formatter.resolvedOptions().maximumFractionDigits ?? 2)
        return new Intl.NumberFormat(locale, { style: 'currency', currency, maximumFractionDigits: displayScale }).format(amount)
    } catch {
        return storedCurrency + ' ' + amount.toLocaleString(locale, { maximumFractionDigits: 20 })
    }
}

export function toMinorUnits(amount: number, currency: string, storageScale = 3) {
    const code = currencyCode(currency)
    const scale = new Intl.NumberFormat('en', { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits ?? 2
    const allowed = Math.min(scale, storageScale)
    const scaled = amount * 10 ** allowed
    const integral = Math.round(scaled)
    if (!Number.isSafeInteger(integral) || Math.abs(scaled - integral) > Math.max(1e-9, Math.abs(scaled) * Number.EPSILON * 2)) {
        throw new RangeError('Use at most ' + allowed + ' decimal places for ' + code + '.')
    }
    const result = integral * 10 ** (scale - allowed)
    if (!Number.isSafeInteger(result)) throw new RangeError('The amount is outside the supported range.')
    return result
}

export function singleCurrency(values: readonly string[], fallback: string) {
    const first = currencyCode(values[0] ?? fallback)
    if (values.some(value => currencyCode(value) !== first)) {
        throw new RangeError('This selection contains multiple currencies. Combined balances are unavailable.')
    }
    return first
}
