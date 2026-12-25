import { useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'

type PublicReviewContact = { name: string; relationship: string; relationshipDescription?: string; phone: string; email?: string }
type PublicReviewDetails = {
    emergencyPrimary: PublicReviewContact
    emergencySecondary?: PublicReviewContact
    media: Record<string, boolean>
    permissionVersion: string
    withdrawnMedia: string[]
    medicalReviewRequired: boolean | null
    participationClearance?: string
}

export function PublicRegistrationReview({ organisationId, submissionId, profile = false }: { organisationId: string; submissionId: string; profile?: boolean }) {
    const [details, setDetails] = useState<PublicReviewDetails | null>(null)
    const [finished, setFinished] = useState(false)
    const [medical, setMedical] = useState<{ medical: { choice: string; details?: string; instructions?: string; conditions?: string[] }; participationClearance: string } | null>(null)
    const [publicationKind, setPublicationKind] = useState('articles')
    const [contentQuery, setContentQuery] = useState('')
    const [contentResults, setContentResults] = useState<{ id: string; title: string; status: string }[]>([])
    const [publicationId, setPublicationId] = useState('')
    const [publicationUse, setPublicationUse] = useState('website')
    const [permission, setPermission] = useState('')
    const [reason, setReason] = useState('')
    const [actionMessage, setActionMessage] = useState('')
    const [busy, setBusy] = useState(false)

    async function reviewMedical(clearance?: string) {
        setActionMessage('')
        setBusy(true)
        try {
            const { data, error } = await supabase.rpc('review_registration_safeguarding', {
                p_org: organisationId, p_submission: submissionId, p_clearance: clearance ?? null,
            })
            if (error || !data) {
                setMedical(null)
                setActionMessage('Restricted medical review is unavailable. Confirm your safeguarding role and team access.')
                return
            }
            setMedical(data)
        } finally { setBusy(false) }
    }

    useEffect(() => {
        let active = true
        const timer = window.setTimeout(() => {
            void supabase.rpc('search_registration_publication_content', {
                p_org: organisationId, p_submission: submissionId, p_kind: publicationKind, p_search: contentQuery,
            }).then(({ data }) => {
                if (active) setContentResults(data ?? [])
            })
        }, 200)
        return () => { active = false; window.clearTimeout(timer) }
    }, [organisationId, submissionId, publicationKind, contentQuery])

    async function linkPublication() {
        setBusy(true)
        setActionMessage('')
        try {
            const { error } = await supabase.rpc('link_registration_publication', {
                p_org: organisationId, p_submission: submissionId, p_kind: publicationKind,
                p_content: publicationId.trim(), p_permission: publicationUse,
            })
            setActionMessage(error ? error.message : 'Content linked. TournamentHQ checks the player’s permission before publication.')
            if (!error) setPublicationId('')
        } finally { setBusy(false) }
    }

    async function withdrawPermission() {
        if (!details || !permission || !reason.trim()) return
        setActionMessage('')
        setBusy(true)
        try {
            const { error } = await supabase.rpc('withdraw_registration_media_permission', {
                p_org: organisationId, p_submission: submissionId, p_permission: permission, p_reason: reason,
            })
            if (error) { setActionMessage(error.message); return }
            setDetails({ ...details, media: { ...details.media, [permission]: false }, withdrawnMedia: [...details.withdrawnMedia, permission] })
            setPermission('')
            setReason('')
            setActionMessage('Withdrawal recorded. Review previously published media for this permission and arrange removal where appropriate.')
        } finally { setBusy(false) }
    }
    useEffect(() => {
        let active = true
        void supabase.rpc('get_public_registration_review', { p_org: organisationId, p_submission: submissionId })
            .then(({ data }) => {
                if (active) { setDetails(data); setFinished(true) }
            }, () => { if (active) setFinished(true) })
        return () => { active = false }
    }, [organisationId, submissionId])
    if (!details) return <p role="status">{finished ? 'Safeguarding summary is unavailable.' : 'Loading safeguarding summary…'}</p>
    const labels: Record<string, string> = {
        website: 'Club website and match reports', social: 'Social media publications',
        highlights: 'Match photographs and video highlights', livestream: 'Public livestreams',
        promotion: 'Promotional and marketing materials',
    }
    const clearance = medical?.participationClearance ?? details.participationClearance
    const Card = profile ? 'details' : 'section'
    const surface = profile ? 'squad-profile-card' : 'rounded-xl bg-[#17291c] p-3'
    return <div className="space-y-3">
        {profile && <section className="squad-profile-card"><h3>Participation clearance</h3><p>{clearance==='cleared'?'Cleared for participation':clearance==='hold'?'On hold':'Clearance not confirmed'}</p></section>}
        <details className={surface}>
            <summary className="cursor-pointer font-semibold">Emergency contacts{profile && ' · '+[details.emergencyPrimary,details.emergencySecondary].filter(Boolean).length+' recorded'}</summary>
            {[details.emergencyPrimary, details.emergencySecondary].map((contact, index) => contact && <section key={index} className="mt-3 space-y-1 break-words">
                <h4 className="font-semibold">{index === 0 ? 'Primary emergency contact' : 'Secondary emergency contact'}</h4>
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 text-sm">
                    <dt>Name</dt><dd>{contact.name}</dd>
                    <dt>Relationship</dt><dd>{contact.relationship}{contact.relationshipDescription && ' · ' + contact.relationshipDescription}</dd>
                    <dt>Telephone</dt><dd>{contact.phone}</dd>
                    {contact.email && <><dt>Email</dt><dd>{contact.email}</dd></>}
                </dl>
            </section>)}
        </details>
        <Card className={surface+' space-y-2'}>{profile && <summary>Medical declaration</summary>}
            <p>{details.medicalReviewRequired ? 'Restricted medical review required before participation clearance.' : details.medicalReviewRequired===false?'Medical declaration recorded.':'Medical declaration not provided.'}</p>
            <button type="button" disabled={busy} className="font-semibold text-lime-300"
                aria-expanded={Boolean(medical)} onClick={() => medical ? setMedical(null) : void reviewMedical()}>
                {medical ? 'Close medical declaration' : 'Open restricted medical declaration'}
            </button>
            {medical && <div className="space-y-2 break-words">
                <p>Declaration · {{ none: 'No known relevant conditions', conditions: 'Relevant conditions declared', private: 'Prefers to discuss privately' }[medical.medical.choice]}</p>
                {Array.isArray(medical.medical.conditions) && <p>{medical.medical.conditions.join(', ')}</p>}
                {medical.medical.details && <p>{medical.medical.details}</p>}
                {medical.medical.instructions && <p>{medical.medical.instructions}</p>}
                <p>Participation clearance · {medical.participationClearance}</p>
                <div className="flex flex-wrap gap-3">
                    <button type="button" disabled={busy || medical.participationClearance === 'cleared'} onClick={() => void reviewMedical('cleared')}>Mark cleared</button>
                    <button type="button" disabled={busy || medical.participationClearance === 'hold'} onClick={() => void reviewMedical('hold')}>Place on hold</button>
                </div>
            </div>}
        </Card>
        <details className={surface}>
            <summary className="cursor-pointer font-semibold">Media permissions{profile && ' · '+Object.values(details.media ?? {}).filter(Boolean).length+' permitted'}</summary>
            <dl className="mt-2 space-y-2">
                {Object.entries(labels).map(([key, label]) => <div key={key} className="flex flex-wrap justify-between gap-2">
                    <dt>{label}</dt><dd>{details.withdrawnMedia.includes(key) ? 'Withdrawn' : details.media[key] ? 'Permitted' : 'Not permitted'}</dd>
                </div>)}
            </dl>
            <p className="mt-2 text-sm text-slate-300">Permission version {details.permissionVersion}</p>
            <details className="mt-3 space-y-2">
                <summary className="cursor-pointer font-semibold">Link an identifiable player to published content</summary>
                <label className="block">Content type
                    <select className="ml-2 rounded-md border border-white/20 bg-[#101b14] p-2" value={publicationKind} onChange={event => { setPublicationKind(event.target.value); setPublicationId(''); setContentResults([]) }}>
                        <option value="articles">Article</option><option value="media">Media item</option>
                    </select>
                </label>
                <label className="block">Search club content
                    <input type="search" className="mt-1 block w-full rounded-md border border-white/20 bg-transparent p-2" value={contentQuery}
                        onChange={event => { setContentQuery(event.target.value); setPublicationId(''); setContentResults([]) }} />
                </label>
                <label className="block">Content to link
                    <select className="mt-1 block w-full rounded-md border border-white/20 bg-[#101b14] p-2" value={publicationId}
                        onChange={event => setPublicationId(event.target.value)}>
                        <option value="">{contentResults.length ? 'Select club content' : 'No matching club content'}</option>
                        {contentResults.map(item => <option key={item.id} value={item.id}>{item.title} ({item.status})</option>)}
                    </select>
                </label>
                <label className="block">Permission required
                    <select className="mt-1 block w-full rounded-md border border-white/20 bg-[#101b14] p-2" value={publicationUse} onChange={event => setPublicationUse(event.target.value)}>
                        {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                    </select>
                </label>
                <button type="button" disabled={busy || !publicationId} onClick={() => void linkPublication()} className="font-semibold text-lime-300">Link content</button>
                <p className="text-sm text-slate-300">For externally published content or group photographs with unidentified players, review the item with the club’s safeguarding lead before use. Check published copies after a withdrawal.</p>
            </details>
            {Object.values(details.media).some(Boolean) && <div className="mt-3 space-y-2">
                <label className="block">Permission to withdraw
                    <select className="mt-1 block w-full rounded-md border border-white/20 bg-[#101b14] p-2" value={permission} onChange={event => setPermission(event.target.value)}>
                        <option value="">Select a permission</option>
                        {Object.entries(labels).filter(([key]) => details.media[key]).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                    </select>
                </label>
                {permission && <>
                    <label className="block">How the withdrawal request was confirmed
                        <textarea maxLength={500} value={reason} onChange={event => setReason(event.target.value)} className="mt-1 block w-full rounded-md border border-white/20 bg-transparent p-2" />
                    </label>
                    <button type="button" className="font-semibold text-lime-300" disabled={busy || !reason.trim()} onClick={() => void withdrawPermission()}>Record withdrawal</button>
                </>}
            </div>}
        </details>
        {actionMessage && <p role="status">{actionMessage}</p>}
    </div>
}
