import { useEffect, useRef, type ReactNode } from 'react'

export function RegistrationReceipt({ reference, registered = false, children }: {
    reference: string
    registered?: boolean
    children: ReactNode
}) {
    const heading = useRef<HTMLHeadingElement>(null)
    useEffect(() => { heading.current?.focus() }, [])

    return <section className="space-y-3" aria-label="Submission receipt">
        <h2 ref={heading} tabIndex={-1} className="text-xl font-bold">
            {registered ? 'Registration complete' : 'Application submitted'}
        </h2>
        <p>{children}</p>
        <p className="break-all">Application reference {reference}</p>
        <p>Keep this reference. If this window stays open, close the tab using your browser.</p>
        <button type="button" className="registration-text-action" onClick={() => window.close()}>Close registration window</button>
    </section>
}
