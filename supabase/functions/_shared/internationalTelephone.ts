// Canonical E.164 syntax for service boundaries. Numbering-plan validity and
// national input formatting are handled by libphonenumber in telephone forms.
export const internationalTelephonePattern = /^\+[1-9][0-9]{5,14}$/

export function hasInternationalTelephoneShape(value: string) {
    return internationalTelephonePattern.test(value)
}
