import { useEffect, useId, useRef, useState } from 'react'
import { getExampleNumber } from 'libphonenumber-js/max'
import mobileExamples from 'libphonenumber-js/mobile/examples'
import {
    isInternationalTelephone, parseTelephone, resolveTelephoneCountry, supportedTelephoneCountry,
    telephoneCallingCode,
} from '../../lib/telephone'

let approximateRegion: Promise<string | undefined> | undefined
function getApproximateRegion() {
    approximateRegion ??= fetch('/.netlify/functions/telephone-region', { referrerPolicy: 'no-referrer' })
        .then(async response => response.ok ? supportedTelephoneCountry((await response.json()).country) : undefined)
        .catch(() => undefined)
    return approximateRegion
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
    const latest = useRef(value)
    const [draft, setDraft] = useState(value)
    const [legacyNeedsPrefix, setLegacyNeedsPrefix] = useState(Boolean(preserveLegacy && value && !isInternationalTelephone(value)))
    const [edited, setEdited] = useState(false)
    const [touched, setTouched] = useState(false)
    const [country, setCountry] = useState(() => resolveTelephoneCountry({
        number: value, locales: navigator.languages, organisation: organisationCountry,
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
            if (!active || latest.current) return
            setCountry(resolveTelephoneCountry({
                approximate, locales: navigator.languages, organisation: organisationCountry,
                fallback: import.meta.env.VITE_TELEPHONE_FALLBACK_COUNTRY,
            }))
        })
        return () => { active = false }
    }, [organisationCountry])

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
        onChange(latest.current)
    }

    return <div className="min-w-0">
        <label htmlFor={id} className="block">{label}</label>
        <input id={id} ref={input} className={fieldClassName + ' w-full'} type="tel" autoComplete="tel" inputMode="tel"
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
