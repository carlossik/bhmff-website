import { useId } from 'react'

export type RegistrationAddress = {
    country: string; postcode: string; line1: string; line2: string; town: string; region: string
}
const postcodeCountries = ['GB', 'US', 'CA', 'AU', 'NZ', 'FR', 'DE']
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
    const id = useId()
    const country = address.country.trim().toUpperCase()
    const postcodeRequired = postcodeCountries.includes(country)
    const textField = (key: Exclude<keyof RegistrationAddress, 'country'>, caption: string, autoComplete: string, required = false) =>
        <label className="block">{caption}
            <input className={field} value={address[key]} autoComplete={autoComplete} maxLength={key === 'postcode' ? 24 : 160}
                required={required} onChange={event => onChange({ ...address, [key]: event.target.value })} />
        </label>
    return <div className="registration-address-fields rounded-2xl border border-slate-200 bg-slate-50 p-4">
        <fieldset className="min-w-0 space-y-3">
            <legend className="registration-address-heading mb-3 max-w-full font-semibold">{label}</legend>
            <label className="block">Country code
                <input className={field} list={id} value={address.country} autoComplete="country" required maxLength={2}
                    pattern="[A-Za-z]{2}" onChange={event => onChange({ ...address, country: event.target.value.toUpperCase() })} />
                <datalist id={id}>
                    <option value="GB" label="United Kingdom" /><option value="IE" label="Ireland" />
                    <option value="US" label="United States" /><option value="CA" label="Canada" />
                    <option value="AU" label="Australia" /><option value="NZ" label="New Zealand" />
                    <option value="FR" label="France" /><option value="DE" label="Germany" />
                </datalist>
            </label>
            {textField('postcode', postcodeRequired ? 'Postcode' : 'Postcode (if applicable)', 'postal-code', postcodeRequired)}
            {textField('line1', 'Address line 1', 'address-line1', true)}
            {textField('line2', 'Address line 2 (optional)', 'address-line2')}
            {textField('town', 'Town or city', 'address-level2', true)}
            {textField('region', 'County or region (optional)', 'address-level1')}
        </fieldset>
    </div>
}
