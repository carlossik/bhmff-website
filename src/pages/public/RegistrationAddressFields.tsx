import { MapPin } from 'lucide-react'
import { useId } from 'react'

export type RegistrationAddress = {
    country: string; postcode: string; line1: string; line2: string; town: string; region: string
}
const postcodeCountries = ['GB', 'US', 'CA', 'AU', 'NZ', 'FR', 'DE']
const regionNames = new Intl.DisplayNames(['en-GB'], { type: 'region', fallback: 'none' })
const countryOptions = Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ').flatMap(first =>
    Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', second => first + second)
).flatMap(code => {
    const name = regionNames.of(code)
    return name ? [{ code, name }] : []
}).sort((a, b) => a.name.localeCompare(b.name, 'en-GB'))

export function registrationCountryName(code: string) {
    return /^[A-Z]{2}$/.test(code) ? regionNames.of(code) ?? code : code
}

export const emptyRegistrationAddress = (country = 'GB'): RegistrationAddress =>
    ({ country, postcode: '', line1: '', line2: '', town: '', region: '' })

export function validRegistrationAddress(address: RegistrationAddress) {
    const country = address.country.trim().toUpperCase()
    const postcode = address.postcode.trim().toUpperCase()
    return /^[A-Z]{2}$/.test(country) && Boolean(address.line1.trim() && address.town.trim()) &&
        (!postcodeCountries.includes(country) || Boolean(postcode)) &&
        (country !== 'GB' || /^(GIR0AA|[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2})$/.test(postcode.replace(/\s+/g, '')))
}

export function RegistrationAddressFields({ label, address, onChange, field }: {
    label: string; address: RegistrationAddress; onChange: (next: RegistrationAddress) => void; field: string
}) {
    const hint = useId()
    const country = address.country.trim().toUpperCase()
    const postcodeRequired = postcodeCountries.includes(country)
    const textField = (key: Exclude<keyof RegistrationAddress, 'country'>, caption: string, autoComplete: string, placeholder: string, required = false) =>
        <label className="block">{caption}
            <input className={field} value={address[key]} placeholder={placeholder} autoComplete={autoComplete} maxLength={key === 'postcode' ? 24 : 160}
                required={required} onChange={event => onChange({ ...address, [key]: event.target.value })} />
        </label>
    return <div className="registration-address-fields rounded-2xl border border-slate-200 bg-slate-50 p-4">
        <fieldset className="min-w-0 space-y-3" aria-describedby={hint}>
            <legend className="registration-address-heading mb-2 max-w-full text-base font-semibold">
                <span className="registration-address-title"><MapPin size={17} aria-hidden="true" />{label}</span>
            </legend>
            <p id={hint} className="registration-address-description text-sm">Enter the residential address.</p>
            <div>
                <label className="block" htmlFor={hint + "-country"}>Country</label>
                <select id={hint + "-country"} className={field} value={country} autoComplete="country" required
                    onChange={event => onChange({ ...address, country: event.target.value })}>
                    <option value="" disabled>Select a country</option>
                    {country && !countryOptions.some(option => option.code === country) &&
                        <option value={country}>{registrationCountryName(country)}</option>}
                    {countryOptions.map(option => <option key={option.code} value={option.code}>{option.name}</option>)}
                </select>
            </div>
            {textField('postcode', postcodeRequired ? 'Postcode' : 'Postcode (if applicable)', 'postal-code', 'Enter postcode', postcodeRequired)}
            {textField('line1', 'Address line 1', 'address-line1', 'Enter street address', true)}
            {textField('line2', 'Address line 2 (optional)', 'address-line2', 'Flat, unit or building')}
            {textField('town', 'Town or city', 'address-level2', 'Enter town or city', true)}
            {textField('region', 'County or region (optional)', 'address-level1', 'Enter county or region')}
        </fieldset>
    </div>
}
