import { PublicRegistrationReview } from '../Registrations/PublicRegistrationReview'
import { useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { SquadResidentialAddresses } from './SquadResidentialAddresses'
import { PrivateRegistrationPhoto } from '../Registrations/PrivateRegistrationPhoto'

type DigitalRegistration = {
    photoPath: string | null; declarationVersion: string
    publicSubmissionId: string | null
    signatureName: string; submittedAt: string; approvedAt: string
}

export function SquadRegistrationSummary({ organisationId, memberId }: { organisationId: string; memberId: string }) {
    const [summary, setSummary] = useState<DigitalRegistration | null>(null)
    const [message, setMessage] = useState('')
    const [open, setOpen] = useState(false)
    const [busy, setBusy] = useState(false)
    async function load() {
        if (open) { setOpen(false); return }
        setBusy(true)
        setMessage('')
        try {
            const { data, error } = await supabase.rpc('get_squad_digital_registration', { p_org: organisationId, p_member: memberId })
            setSummary(data)
            if (error || !data) setMessage('No digital registration is available for this Squad member.')
            setOpen(true)
        } finally {
            setBusy(false)
        }
    }
    return <div className="mt-2 text-left">
        <button type="button" className="text-xs font-semibold text-lime-300" disabled={busy} aria-expanded={open} onClick={() => void load()}>
            {busy ? 'Loading registration…' : open ? 'Close registration details' : 'Registration details'}
        </button>
        {open && <section className="mt-2 space-y-2 rounded-lg border border-white/20 p-3 text-sm">
            <SquadResidentialAddresses organisationId={organisationId} memberId={memberId} />
            {message && <p role="status">{message}</p>}
            {summary && <>
                {summary.photoPath && <PrivateRegistrationPhoto key={summary.photoPath} path={summary.photoPath} />}
                <p>Approved {new Date(summary.approvedAt).toLocaleDateString()}</p>
                <p>Declaration {summary.declarationVersion} signed by {summary.signatureName} on {new Date(summary.submittedAt).toLocaleDateString()}</p>
                {summary.publicSubmissionId && <PublicRegistrationReview organisationId={organisationId} submissionId={summary.publicSubmissionId} />}
            </>}
        </section>}
    </div>
}
