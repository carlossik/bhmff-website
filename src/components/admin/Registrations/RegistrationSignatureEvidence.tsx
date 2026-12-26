import { useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'

type Signature = { png:string; method:'draw'|'upload'; signedAt:string; version:string; name:string }
export function RegistrationSignatureEvidence({organisationId,submissionId}: {organisationId:string;submissionId:string}) {
    const [signature,setSignature]=useState<Signature | null>()
    const [loading,setLoading]=useState(false)
    const [error,setError]=useState(false)
    async function load() {
        setLoading(true)
        setError(false)
        try {
            const {data,error:failure}=await supabase.rpc('read_registration_signature_image',{p_org:organisationId,p_submission:submissionId})
            if (failure) throw failure
            setSignature(data)
        } catch {setError(true)}
        finally {setLoading(false)}
    }
    return <div className="mt-2 space-y-2 text-sm">
        {signature===undefined && <button type="button" className="btn secondary" onClick={()=>void load()} disabled={loading}>
            {loading?'Loading signature…':'Check for a drawn or uploaded signature'}
        </button>}
        {error && <p role="status">Private signature evidence is unavailable.</p>}
        {signature===null && <p>No private signature image was captured for this declaration.</p>}
        {signature && <>
            <p>{signature.method==='draw'?'Drawn signature':'Uploaded signature'} · Declaration {signature.version}</p>
            <img className="max-h-32 max-w-full rounded bg-white" alt="Private registration signature" src={'data:image/png;base64,'+signature.png} />
        </>}
    </div>
}
