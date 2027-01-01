import { getCountries, getCountryCallingCode, parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/max'
import { telephoneTextForParsing, validTelephone } from '../../supabase/functions/_shared/internationalTelephone.ts'

export const telephoneCountries = getCountries()
export const telephoneCallingCode = getCountryCallingCode
const regionNames = new Intl.DisplayNames(['en'], {type:'region'})

export function supportedTelephoneCountry(value?: string | null): CountryCode | undefined {
    const country = value?.trim().toUpperCase()
    if (!country) return
    if (country === 'UK') return 'GB'
    return telephoneCountries.find(code => code === country || regionNames.of(code)?.toUpperCase() === country)
}

export function isInternationalTelephone(value: string) {
    return /^\s*(\+|00)/.test(value)
}

export function parseTelephone(value: string, country?: CountryCode) {
    const input = telephoneTextForParsing(value)
    if (!input || (!input.startsWith('+') && !country)) return
    return validTelephone(parsePhoneNumberFromString(input, { defaultCountry: country, extract: false }))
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
