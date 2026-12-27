import { useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'

type Signature = { png: string; method: 'draw' | 'upload'; version: string }

export function RegistrationSignatureEvidence({ organisationId, submissionId }: { organisationId: string; submissionId: string }) {
    const [signature, setSignature] = useState<Signature | null>()
    const [error, setError] = useState(false)
    useEffect(() => {
        let active = true
        void supabase.rpc('read_registration_signature_image', { p_org: organisationId, p_submission: submissionId })
            .then(({ data, error: failure }) => {
                if (!active) return
                if (failure) setError(true)
                else setSignature(data)
            }, () => { if (active) setError(true) })
        return () => { active = false }
    }, [organisationId, submissionId])
    if (error) return <p role="status">Private signature evidence is unavailable.</p>
    if (!signature) return null
    return <div className="mt-2 space-y-2 text-sm">
        <p>{signature.method === 'draw' ? 'Drawn signature' : 'Uploaded signature'} · Declaration {signature.version}</p>
        <img className="max-h-32 max-w-full rounded bg-white" alt="Private registration signature" src={'data:image/png;base64,' + signature.png} />
    </div>
}
