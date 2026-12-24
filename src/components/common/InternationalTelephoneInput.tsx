import { useEffect, useId, useRef, useState } from 'react'
import {
    isInternationalTelephone, parseTelephone, resolveTelephoneCountry, supportedTelephoneCountry,
    telephoneCallingCode, telephoneCountries,
} from '../../lib/telephone'

const preferenceKey = 'thq.telephone.country'
const regionNames = new Intl.DisplayNames(['en'], { type: 'region' })
const regions = telephoneCountries.map(code => ({
    code,
    name: regionNames.of(code) ?? code,
    prefix: '+' + telephoneCallingCode(code),
    flag: [...code].map(letter => String.fromCodePoint(letter.charCodeAt(0) + 127397)).join(''),
})).sort((first, second) => first.name.localeCompare(second.name, 'en'))

let approximateRegion: Promise<string | undefined> | undefined
function getApproximateRegion() {
    approximateRegion ??= fetch('/.netlify/functions/telephone-region', { referrerPolicy: 'no-referrer' })
        .then(async response => response.ok ? supportedTelephoneCountry((await response.json()).country) : undefined)
        .catch(() => undefined)
    return approximateRegion
}

function rememberedCountry() {
    try { return supportedTelephoneCountry(localStorage.getItem(preferenceKey)) } catch { return undefined }
}

export function InternationalTelephoneInput({ label, value, onChange, fieldClassName, organisationCountry,
    required, disabled, preserveLegacy }: {
    label: string
    value: string
    onChange: (value: string) => void
    fieldClassName: string
    organisationCountry?: string
    required?: boolean
    disabled?: boolean
    preserveLegacy?: boolean
}) {
    const id = useId()
    const input = useRef<HTMLInputElement>(null)
    const manual = useRef(false)
    const initialValue = useRef(value)
    const latest = useRef(value)
    const [draft, setDraft] = useState(value)
    const [edited, setEdited] = useState(false)
    const [query, setQuery] = useState('')
    const [touched, setTouched] = useState(false)
    const [country, setCountry] = useState(() => (isInternationalTelephone(value) ? parseTelephone(value)?.country : undefined) ?? resolveTelephoneCountry({
        preferred: rememberedCountry(), number: value, locales: navigator.languages,
        organisation: organisationCountry, fallback: import.meta.env.VITE_TELEPHONE_FALLBACK_COUNTRY,
    }))
    useEffect(() => {
        if (latest.current === value) return
        latest.current = value
        setDraft(value)
        const numberCountry = isInternationalTelephone(value) ? parseTelephone(value)?.country : undefined
        if (numberCountry && !manual.current) setCountry(numberCountry)
    }, [value])
    useEffect(() => {
        const preferred = rememberedCountry()
        if (preferred || isInternationalTelephone(initialValue.current)) return
        let active = true
        void getApproximateRegion().then(approximate => {
            if (!active || manual.current || latest.current) return
            setCountry(resolveTelephoneCountry({
                approximate, locales: navigator.languages, organisation: organisationCountry,
                fallback: import.meta.env.VITE_TELEPHONE_FALLBACK_COUNTRY,
            }))
        })
        return () => { active = false }
    }, [organisationCountry])
    const region = regions.find(item => item.code === country)!
    const parsed = parseTelephone(draft, country)
    const legacy = Boolean(preserveLegacy && !edited && draft && (!isInternationalTelephone(draft) || !parsed))
    const invalid = Boolean(draft.trim() && !parsed && !legacy)
    useEffect(() => {
        input.current?.setCustomValidity(invalid ? 'Enter a valid telephone number for the selected country, or include its international calling code.' : '')
    }, [invalid])

    function edit(next: string, selected = country) {
        const number = parseTelephone(next, selected)
        if (isInternationalTelephone(next) && number?.country) setCountry(number.country)
        setEdited(true)
        setDraft(next)
        latest.current = number?.number ?? next.trim()
        onChange(latest.current)
    }

    const matches = regions.filter(item =>
        [item.name, item.code, item.prefix].some(part => part.toLowerCase().includes(query.trim().toLowerCase())))
    return <div className="min-w-0 space-y-2">
        <label htmlFor={id + '-region'} className="block text-sm">Country or region for {label.toLowerCase()}</label>
        <div className="grid gap-2 sm:grid-cols-2">
            <input type="search" aria-label={'Search countries for ' + label.toLowerCase()} placeholder="Search countries or calling codes"
                value={query} onChange={event => setQuery(event.target.value)} disabled={disabled} className={fieldClassName} />
            <select id={id + '-region'} value={country} disabled={disabled} className={fieldClassName}
                onChange={event => {
                    const next = supportedTelephoneCountry(event.target.value)
                    if (!next) return
                    manual.current = true
                    setCountry(next)
                    setQuery('')
                    try { localStorage.setItem(preferenceKey, next) } catch { /* optional preference */ }
                    if (draft && !isInternationalTelephone(draft)) edit(draft, next)
                }}>
                {!matches.some(item => item.code === country) && <option value={country}>{region.flag} {region.name} ({region.prefix})</option>}
                {matches.map(item => <option key={item.code} value={item.code}>{item.flag} {item.name} ({item.prefix})</option>)}
            </select>
        </div>
        <label htmlFor={id} className="block">{label}</label>
        <div className="flex items-baseline gap-2">
            <span aria-hidden="true" className="shrink-0 text-sm">{region.flag} {region.prefix}</span>
            <input id={id} ref={input} className={fieldClassName} type="tel" autoComplete="tel" inputMode="tel"
                required={required} disabled={disabled} value={draft} maxLength={45}
                aria-invalid={touched && invalid || undefined} aria-describedby={id + '-hint'}
                onChange={event => edit(event.target.value)}
                onBlur={() => {
                    setTouched(true)
                    if (edited && parsed) setDraft(isInternationalTelephone(draft) ? parsed.formatInternational() : parsed.formatNational())
                }} />
        </div>
        <p id={id + '-hint'} className="text-sm" role={touched && invalid ? 'status' : undefined}>
            {legacy ? 'This saved number needs a country confirmed before it can be updated.' :
                touched && invalid ? 'Enter a valid telephone number, or choose its country.' : 'Enter a local number or include the international calling code.'}
        </p>
    </div>
}
