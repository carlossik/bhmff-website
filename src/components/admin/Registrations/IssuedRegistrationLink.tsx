import { useEffect, useRef, useState } from 'react'
import { CircleCheck, Copy, ShieldCheck } from 'lucide-react'

export function IssuedRegistrationLink({ url, description }: { url: string; description: string }) {
    const field = useRef<HTMLInputElement>(null)
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
    const [status,setStatus] = useState<'copied' | 'manual' | null>(null)
    useEffect(()=>()=>clearTimeout(timer.current),[])

    async function copy() {
        clearTimeout(timer.current)
        try {
            await navigator.clipboard.writeText(url)
            setStatus('copied')
            timer.current=setTimeout(()=>setStatus(null),2400)
        } catch {
            field.current?.focus()
            field.current?.select()
            field.current?.setSelectionRange(0,url.length)
            setStatus('manual')
        }
    }

    return <section aria-label="Registration link created" className="space-y-3 rounded-2xl border border-white/20 bg-[#0b160f] p-4 text-[#f5f7f5]">
        <h4 className="flex items-center gap-2 font-semibold"><CircleCheck size={18} className="text-lime-300" aria-hidden="true" />Registration link created</h4>
        <p className="text-sm">{description}</p>
        <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
            <input aria-label="Complete registration URL" ref={field} readOnly value={url} spellCheck={false}
                className="min-h-11 min-w-0 flex-1 truncate rounded-lg border border-white/20 bg-[#14241a] px-3 text-sm"
                onFocus={event=>event.currentTarget.select()} />
            <button type="button" className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full bg-lime-300 px-4 font-semibold text-[#142018]"
                onClick={()=>void copy()}><Copy size={16} aria-hidden="true" />{status==='copied'?'Copied!':'Copy link'}</button>
        </div>
        <p className="text-sm text-lime-300" role="status">{status==='copied'?'Registration link copied.':status==='manual'
            ?'Clipboard access is unavailable. Copy the selected link using your browser or device controls.'
            :'Copy and share this link with parents or players.'}</p>
        <p className="flex items-center gap-2 border-t border-white/15 pt-3 text-sm"><ShieldCheck size={16} aria-hidden="true" />For security, the complete registration link is displayed only once.</p>
    </section>
}
