import { getCountries, getCountryCallingCode, parsePhoneNumberFromString } from 'npm:libphonenumber-js@1.13.19/max'
import { telephoneTextForParsing, validTelephone } from './internationalTelephone.ts'

/** Parse new telephone input. National input requires an unambiguous numbering plan. */
export function parseTelephoneNumber(value: string, callingCode?: string): string | null {
    const input = telephoneTextForParsing(value)
    if (!input) return null
    if (input.startsWith('+')) return validTelephone(parsePhoneNumberFromString(input, { extract: false }))?.number ?? null
    if (!callingCode) return null
    const matches = getCountries().filter(country => getCountryCallingCode(country) === callingCode)
    // An explicit calling code can cover several territories. These plans share
    // their national number handling; the parser still identifies the territory.
    const country = callingCode === '1' ? 'US' : callingCode === '44' ? 'GB' : matches.length === 1 ? matches[0] : undefined
    if (!country) return null
    return validTelephone(parsePhoneNumberFromString(input, { defaultCountry: country, extract: false }))?.number ?? null
}
