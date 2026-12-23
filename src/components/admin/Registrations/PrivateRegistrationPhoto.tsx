import { useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'

export function PrivateRegistrationPhoto({ path, compact = false }: { path: string; compact?: boolean }) {
    const [source, setSource] = useState('')
    const [failed, setFailed] = useState(false)
    useEffect(() => {
        let active = true
        let objectUrl = ''
        void supabase.storage.from('club-registration-photos').download(path).then(({ data, error }) => {
            if (!active) return
            if (error || !data) { setFailed(true); return }
            objectUrl = URL.createObjectURL(data)
            setSource(objectUrl)
        }).catch(() => { if (active) setFailed(true) })
        return () => {
            active = false
            if (objectUrl) URL.revokeObjectURL(objectUrl)
        }
    }, [path])

    if (failed) return <p role="status">The private photograph could not be loaded.</p>
    if (!source) return <p role="status">Loading private photograph…</p>
    if (compact) return <img src={source} alt="Private player photograph" />
    return <figure className="space-y-2">
        <img src={source} alt="Private player photograph" className="h-28 w-28 rounded-xl object-cover" />
        <details>
            <summary className="cursor-pointer text-lime-300">Enlarge photograph</summary>
            <img src={source} alt="Enlarged private player photograph" className="mt-2 max-h-[70vh] max-w-full rounded-xl object-contain" />
        </details>
    </figure>
}
