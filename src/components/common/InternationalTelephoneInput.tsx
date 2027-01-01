import { useContext, useEffect, useId, useRef, useState } from 'react'
import { TelephoneCountryContext } from '../../context/TelephoneCountryContext'
import { getExampleNumber } from 'libphonenumber-js/max'
import mobileExamples from 'libphonenumber-js/mobile/examples'
import {
    isInternationalTelephone, parseTelephone, resolveTelephoneCountry, supportedTelephoneCountry,
    telephoneCallingCode,
    telephoneCountries,
} from '../../lib/telephone'

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' })
const countries = telephoneCountries.map(code => ({
    code,
    label: `${String.fromCodePoint(...Array.from(code, letter => letter.charCodeAt(0) + 127397))} ${regionNames.of(code) ?? code} +${telephoneCallingCode(code)}`,
})).sort((a, b) => (regionNames.of(a.code) ?? a.code).localeCompare(regionNames.of(b.code) ?? b.code))

let approximateRegion: Promise<string | undefined> | undefined
function getApproximateRegion() {
    approximateRegion ??= fetch('/.netlify/functions/telephone-region', { referrerPolicy: 'no-referrer' })
        .then(async response => response.ok ? supportedTelephoneCountry((await response.json()).country) : undefined)
        .catch(() => undefined)
    return approximateRegion
}

export function InternationalTelephoneInput({ label, value = '', onChange, fieldClassName, organisationCountry,
    required, disabled, preserveLegacy, name, list }: {
    label: string
    value?: string
    onChange?: (value: string) => void
    fieldClassName: string
    organisationCountry?: string
    required?: boolean
    disabled?: boolean
    preserveLegacy?: boolean
    name?: string
    list?: string
}) {
    const id = useId()
    const inheritedCountry = useContext(TelephoneCountryContext)
    const clubCountry = organisationCountry ?? inheritedCountry
    const input = useRef<HTMLInputElement>(null)
    const latest = useRef(value)
    const manual = useRef(false)
    const [search, setSearch] = useState('')
    const [draft, setDraft] = useState(value)
    const [legacyNeedsPrefix, setLegacyNeedsPrefix] = useState(Boolean(preserveLegacy && value && !isInternationalTelephone(value)))
    const [edited, setEdited] = useState(false)
    const [touched, setTouched] = useState(false)
    const [country, setCountry] = useState(() => resolveTelephoneCountry({
        number: value, locales: navigator.languages, organisation: clubCountry,
        fallback: import.meta.env.VITE_TELEPHONE_FALLBACK_COUNTRY,
    }))

    useEffect(() => {
        if (latest.current === value) return
        latest.current = value
        setDraft(value)
        setEdited(false)
        setTouched(false)
        setLegacyNeedsPrefix(Boolean(preserveLegacy && value && !isInternationalTelephone(value)))
        const numberCountry = isInternationalTelephone(value) ? parseTelephone(value)?.country : undefined
        if (numberCountry) setCountry(numberCountry)
    }, [value, preserveLegacy])

    useEffect(() => {
        let active = true
        void getApproximateRegion().then(approximate => {
            // Keep the numbering plan stable once this field contains a value.
            if (!active || latest.current || manual.current) return
            setCountry(resolveTelephoneCountry({
                approximate, locales: navigator.languages, organisation: clubCountry,
                fallback: import.meta.env.VITE_TELEPHONE_FALLBACK_COUNTRY,
            }))
        })
        return () => { active = false }
    }, [clubCountry])

    const prefix = '+' + telephoneCallingCode(country)
    const example = getExampleNumber(country, mobileExamples)?.formatInternational() ?? prefix
    const parsed = legacyNeedsPrefix && !isInternationalTelephone(draft) ? undefined : parseTelephone(draft, country)
    const legacy = Boolean(preserveLegacy && !edited && draft && (!isInternationalTelephone(draft) || !parsed))
    const invalid = Boolean(draft.trim() && !parsed && !legacy)
    useEffect(() => {
        input.current?.setCustomValidity(invalid ? 'Enter a valid local number or a full international number starting with +.' : '')
    }, [invalid])

    function edit(next: string) {
        const international = isInternationalTelephone(next)
        const number = legacyNeedsPrefix && !international ? undefined : parseTelephone(next, country)
        if (international && number) {
            setLegacyNeedsPrefix(false)
            if (number.country) setCountry(number.country)
        }
        setEdited(true)
        setDraft(next)
        latest.current = number?.number ?? next.trim()
        onChange?.(latest.current)
    }

    const filteredCountries = countries.filter(item => item.code === country ||
        item.label.toLowerCase().includes(search.trim().toLowerCase()) || item.code.toLowerCase() === search.trim().toLowerCase())

    return <div className="min-w-0">
        <details className="mb-1 text-sm">
            <summary className="cursor-pointer">{countries.find(item => item.code === country)?.label} · Change country</summary>
            <label className="block">Search countries
                <input type="search" className={fieldClassName + ' w-full'} value={search} disabled={disabled}
                    onChange={event => setSearch(event.target.value)} placeholder="Country or dialling code" />
            </label>
            <label className="block">Telephone country
                <select aria-label="Telephone country" className={fieldClassName + ' w-full'} value={country} disabled={disabled}
                    onChange={event => {
                        const next = supportedTelephoneCountry(event.target.value)
                        if (!next) return
                        manual.current = true
                        setCountry(next)
                        setSearch('')
                        if (draft && !isInternationalTelephone(draft)) {
                            setLegacyNeedsPrefix(false)
                            setEdited(true)
                            latest.current = parseTelephone(draft, next)?.number ?? draft.trim()
                            onChange?.(latest.current)
                        }
                    }}>
                    {filteredCountries.map(item => <option key={item.code} value={item.code}>{item.label}</option>)}
                </select>
            </label>
        </details>
        <label htmlFor={id} className="block">{label}</label>
        {name && <input type="hidden" name={name} value={legacy ? draft : parsed?.number ?? ''} disabled={disabled} />}
        <input id={id} ref={input} className={fieldClassName + ' w-full'} type="tel" autoComplete="tel" inputMode="tel" list={list}
            placeholder={example} required={required} disabled={disabled} value={draft} maxLength={45}
            aria-invalid={touched && invalid || undefined} aria-describedby={id + '-hint'}
            onChange={event => edit(event.target.value)}
            onBlur={() => {
                setTouched(true)
                if (edited && parsed) setDraft(parsed.formatInternational())
            }} />
        <p id={id + '-hint'} className={'mt-1 text-xs ' + (touched && invalid ? 'registration-validation' : 'opacity-80')}
            role={touched && invalid ? 'status' : undefined}>
            {legacy ? 'To update this saved number, enter the full number with its country code.' :
                touched && invalid ? 'Enter a valid local number or a full international number starting with +.' :
                'Local numbers use ' + prefix + '. Enter the full international number to use another country code.'}
        </p>
    </div>
}
