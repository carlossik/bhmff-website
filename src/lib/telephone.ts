import { getCountries, getCountryCallingCode, parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/max'

export const telephoneCountries = getCountries()
export const telephoneCallingCode = getCountryCallingCode

export function supportedTelephoneCountry(value?: string | null): CountryCode | undefined {
    return telephoneCountries.find(country => country === value?.trim().toUpperCase())
}

export function isInternationalTelephone(value: string) {
    return /^\s*(\+|00)/.test(value)
}

export function parseTelephone(value: string, country?: CountryCode) {
    const input = value.trim().replace(/^00(?=\s*\d)/, '+')
    if (!input || (!input.startsWith('+') && !country)) return
    const result = parsePhoneNumberFromString(input, { defaultCountry: country, extract: false })
    if (result?.isValid() && !result.ext) return result
}

export function resolveTelephoneCountry(options: {
    preferred?: string | null
    number?: string
    approximate?: string | null
    locales?: readonly string[]
    organisation?: string
    fallback?: string
}): CountryCode {
    const existing = options.number && isInternationalTelephone(options.number)
        ? parseTelephone(options.number)?.country : undefined
    const locale = (options.locales ?? []).map(language => {
        try { return new Intl.Locale(language).region } catch { return undefined }
    }).find(region => supportedTelephoneCountry(region))
    return supportedTelephoneCountry(options.preferred) ?? existing ??
        supportedTelephoneCountry(options.approximate) ?? supportedTelephoneCountry(locale) ??
        supportedTelephoneCountry(options.organisation) ?? supportedTelephoneCountry(options.fallback) ?? 'GB'
}
