import { useState, type FormEvent } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { RegistrationAddressFields, emptyRegistrationAddress, validRegistrationAddress, type RegistrationAddress } from '../../../pages/public/RegistrationAddressFields'

type AddressRecord = {
    subject_type: 'player' | 'guardian'; subject_id: string; display_name: string
    address: RegistrationAddress | null; effective_on: string | null
}
const keyOf = (record: AddressRecord) => record.subject_type + ':' + record.subject_id
const format = (value: RegistrationAddress) =>
    [value.line1, value.line2, value.town, value.region, value.postcode, value.country].filter(Boolean).join(', ')
const field = 'mt-1 block min-h-11 w-full rounded-xl border border-white/25 bg-[#102017] px-3 py-2 text-white [color-scheme:dark]'

export function SquadResidentialAddresses({ organisationId, memberId }: { organisationId: string; memberId: string }) {
    const [records, setRecords] = useState<AddressRecord[] | null>(null)
    const [loading, setLoading] = useState(false)
    const [changing, setChanging] = useState(false)
    const [selected, setSelected] = useState<string[]>([])
    const [address, setAddress] = useState(emptyRegistrationAddress())
    const [effectiveOn, setEffectiveOn] = useState(() => new Date().toISOString().slice(0, 10))
    const [reason, setReason] = useState('')
    const [confirmed, setConfirmed] = useState(false)
    const [message, setMessage] = useState('')

    async function refresh() {
        setLoading(true)
        try {
            const { data, error } = await supabase.rpc('get_squad_residential_addresses', { p_org: organisationId, p_member: memberId })
            setRecords(error ? [] : data as AddressRecord[])
            if (error) setMessage('Residential details are unavailable.')
        } finally {
            setLoading(false)
        }
    }

    async function save(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        if (loading || !selected.length || !confirmed || !validRegistrationAddress(address)) return
        setLoading(true)
        setMessage('')
        try {
            const subjects = (records ?? []).filter(record => selected.includes(keyOf(record)))
                .map(({ subject_type, subject_id }) => ({ subject_type, subject_id }))
            const { error } = await supabase.rpc('change_squad_residential_addresses', {
                p_org: organisationId, p_member: memberId, p_subjects: subjects, p_address: address,
                p_effective_on: effectiveOn, p_reason: reason, p_confirmed: confirmed,
            })
            if (error) {
                setMessage(error.code === '22023' || error.code === '42501' ? error.message : 'The address changes could not be saved.')
                return
            }
            setChanging(false)
            setSelected([])
            setConfirmed(false)
            setAddress(emptyRegistrationAddress())
            setReason('')
            setMessage('Address changes saved.')
            await refresh()
        } finally { setLoading(false) }
    }

    return <div className="space-y-3">
        <button type="button" className="rounded-lg border border-white/25 px-3 py-2" disabled={loading} onClick={() => {
            if (records) { setRecords(null); setChanging(false); setAddress(emptyRegistrationAddress()); setSelected([]); setReason(''); setConfirmed(false) }
            else void refresh()
        }}>{records ? 'Close residential details' : 'View residential details'}</button>
        {message && <p role="status">{message}</p>}
        {records && !records.length && <p role="status">No residential records are available to your role.</p>}
        {Boolean(records?.length) && <section className="space-y-3 rounded-xl border border-white/20 p-3">
            <h3 className="font-bold">Residential addresses</h3>
            {records?.map(record => <div key={keyOf(record)} className="rounded-lg bg-[#102017] p-3">
                <strong>{record.display_name}</strong>
                <p>{record.address ? format(record.address) : 'No current address recorded'}</p>
                {record.address && <button type="button" className="text-lime-300 underline" onClick={() => {
                    if (record.address) void navigator.clipboard.writeText(format(record.address))
                        .then(() => setMessage('Address copied.'), () => setMessage('The address could not be copied.'))
                }}>Copy address</button>}
            </div>)}
            {!changing && <button type="button" className="rounded-lg bg-lime-300 px-3 py-2 text-slate-950" onClick={() => setChanging(true)}>Change address</button>}
            {changing && <form className="space-y-3" onSubmit={save}>
                <RegistrationAddressFields label="New residential address" field={field} address={address} onChange={setAddress} />
                <label className="block">Effective date<input className={field} type="date" required max={new Date().toISOString().slice(0, 10)} value={effectiveOn}
                    onChange={event => setEffectiveOn(event.target.value)} /></label>
                <fieldset className="space-y-2"><legend className="font-semibold">Who is affected by this change?</legend>
                    {records?.map(record => <label key={keyOf(record)} className="flex gap-2">
                        <input type="checkbox" checked={selected.includes(keyOf(record))} onChange={event => {
                            setSelected(current => event.target.checked ? [...current, keyOf(record)] : current.filter(id => id !== keyOf(record)))
                            setConfirmed(false)
                        }} />{record.display_name} · {record.subject_type}
                    </label>)}
                </fieldset>
                <label className="block">Reason for change<textarea className={field} required maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label>
                <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />I confirm that only the selected records should change.</label>
                <button type="submit" className="rounded-lg bg-lime-300 px-3 py-2 text-slate-950 disabled:opacity-50"
                    disabled={loading || !confirmed || !selected.length || !reason.trim() || !validRegistrationAddress(address)}>Save address changes</button>
            </form>}
        </section>}
    </div>
}
