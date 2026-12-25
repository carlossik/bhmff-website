import { useEffect, useId, useState } from 'react'
import { supabase } from '../../lib/supabaseClient'

export type IdentifierScheme = { code: string; label: string; guidance_url?: string }
type IdentifierRecord = IdentifierScheme & { value?: string; checked?: boolean }

export function usePlayerIdentifierScheme(secret: string) {
    const [scheme, setScheme] = useState<IdentifierScheme | null>(null)
    useEffect(() => {
        let current = true
        setScheme(null)
        void supabase.rpc('registration_player_identifier_scheme', { p_secret: secret }).then(({ data }) => {
            if (current) setScheme(data)
        })
        return () => { current = false }
    }, [secret])
    return scheme
}

export function PlayerIdentifierField({ scheme, value, onChange, field, guardian = false }: {
    scheme: IdentifierScheme; value: string; onChange: (value: string) => void; field: string; guardian?: boolean
}) {
    const hint = useId()
    return <div className="space-y-1">
        <label className="block">{scheme.label} (optional)
            <input className={field} value={value} maxLength={64} pattern="[A-Za-z0-9][A-Za-z0-9 ._\x2F\x2D]{0,63}"
                autoComplete="off" spellCheck={false} aria-describedby={hint} onChange={event => onChange(event.target.value)} />
        </label>
        <p id={hint} className="text-sm">{guardian ? 'Enter the player’s number, not your own. ' : ''}
            Leave blank if unknown or if the player does not have one.
            {scheme.guidance_url && <> <a className="underline" href={scheme.guidance_url} target="_blank" rel="noopener noreferrer">Find your identifier or manage your account (opens in a new tab)</a>.</>}
        </p>
    </div>
}

export function ApplicationPlayerIdentifier({ organisationId, submissionId }: { organisationId: string; submissionId: string }) {
    const [record, setRecord] = useState<{ label: string; value: string; conflict: boolean } | null>(null)
    useEffect(() => {
        let current = true
        setRecord(null)
        void supabase.rpc('read_registration_external_identifier', { p_org: organisationId, p_submission: submissionId }).then(({ data }) => {
            if (current) setRecord(data)
        })
        return () => { current = false }
    }, [organisationId, submissionId])
    if (!record) return null
    return <section className="space-y-1 rounded-xl border border-current/20 p-3">
        <h3 className="font-semibold">{record.label}</h3>
        <p>{record.value} · Applicant supplied</p>
        {record.conflict && <p role="status">This identifier is already assigned within the club. Review the identifier before assigning it to another player.</p>}
    </section>
}

export function SquadPlayerIdentifier({ organisationId, memberId, field }: { organisationId: string; memberId: string; field: string }) {
    const [record, setRecord] = useState<IdentifierRecord | null>(null)
    const [value, setValue] = useState('')
    const [checked, setChecked] = useState(false)
    const [status, setStatus] = useState('')
    const [busy, setBusy] = useState(false)
    useEffect(() => {
        let current = true
        void supabase.rpc('read_squad_external_identifier', { p_org: organisationId, p_member: memberId }).then(({ data }) => {
            if (!current) return
            setRecord(data)
            setValue(data?.value ?? '')
            setChecked(Boolean(data?.checked))
        })
        return () => { current = false }
    }, [organisationId, memberId])
    if (!record) return null
    return <form className="space-y-2 rounded-xl border border-current/20 p-3" onSubmit={async event => {
        event.preventDefault()
        if (busy) return
        setBusy(true)
        setStatus('')
        try {
            const { error } = await supabase.rpc('save_squad_external_identifier',
                { p_org: organisationId, p_member: memberId, p_value: value.trim(), p_checked: checked })
            if (error) {
                setStatus(error.message)
                return
            }
            setRecord({ ...record, value: value.trim(), checked: Boolean(value.trim()) && checked })
            setStatus('Identifier saved.')
        } finally {
            setBusy(false)
        }
    }}>
        <h3 className="font-semibold">Governing body registration</h3>
        <p>{!record.value ? 'No identifier recorded' : record.checked ? 'Manually checked' : 'Supplied · Not checked'}</p>
        <fieldset disabled={busy} className="space-y-2">
            <PlayerIdentifierField scheme={record} field={field} value={value} onChange={next => { setValue(next); setChecked(false) }} />
            <label className="flex gap-2"><input type="checkbox" checked={checked} disabled={!value.trim()}
                onChange={event => setChecked(event.target.checked)} /> I checked this identifier against an authorised governing body record</label>
            <button type="submit" className="rounded-lg border border-current/30 px-3 py-2">Save identifier</button>
        </fieldset>
        {status && <p role="status">{status}</p>}
    </form>
}
