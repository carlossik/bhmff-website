// Canonical E.164 syntax for service boundaries. Numbering-plan validity and
// national input formatting are handled by libphonenumber in telephone forms.
export const internationalTelephonePattern = /^\+[1-9][0-9]{5,14}$/

export function hasInternationalTelephoneShape(value: string) {
    return internationalTelephonePattern.test(value)
}

export function telephoneTextForParsing(value: string) {
    return value.trim().replace(/^00(?=\s*\d)/, '+')
}

export function validTelephone<T extends { isValid(): boolean; ext?: string }>(number: T | undefined) {
    return number?.isValid() && !number.ext ? number : undefined
}
