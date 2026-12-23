import { AlertTriangle } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'

export function normaliseGuardianPhone(input: string) {
    const compact = input.trim().replace(/[\s().-]/g, '')
    if (/^0[1-9][0-9]{9}$/.test(compact)) return '+44' + compact.slice(1)
    if (compact.startsWith('00')) return '+' + compact.slice(2)
    if (compact.startsWith('+440')) return '+44' + compact.slice(4)
    if (/^44[1-9][0-9]{9}$/.test(compact)) return '+' + compact
    return compact
}

export const validGuardianPhone = (value: string) => /^\+[1-9][0-9]{7,14}$/.test(normaliseGuardianPhone(value))

export type GuardianPreference = 'email' | 'whatsapp' | 'none'
export type GuardianDraft = {
    contact_id: string; name: string; relationship: string; email: string; phone: string; whatsapp: string
    preference: GuardianPreference; email_consent: boolean; whatsapp_consent: boolean; authorised: boolean
}
export const emptyGuardian = (): GuardianDraft => ({
    contact_id: '', name: '', relationship: '', email: '', phone: '', whatsapp: '', preference: 'none',
    email_consent: false, whatsapp_consent: false, authorised: false,
})
const field = 'mt-1 block w-full rounded-lg border border-white/20 bg-[#102017] px-3 py-2 text-white [color-scheme:dark]'

export function GuardianDialog({ title, player, onClose, footer, children, dirty = false, busy = false }: {
    title: string; player: string; onClose: () => void; footer: ReactNode; children: ReactNode; dirty?: boolean; busy?: boolean
}) {
    const dialog = useRef<HTMLDialogElement>(null)
    const heading = useId()
    const discard = useRef<HTMLDialogElement>(null)
    useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal() }, [])
    function requestClose() {
        if (busy) return
        if (dirty) { discard.current?.showModal(); return }
        dialog.current?.close()
    }
    return <><dialog ref={dialog} aria-labelledby={heading} onClose={onClose} onCancel={event => {
        event.preventDefault()
        requestClose()
    }}
        className="m-auto w-[calc(100%-2rem)] max-w-2xl overflow-hidden rounded-2xl border border-white/25 bg-[#0b1712] p-0 text-white [color-scheme:dark] backdrop:bg-black/70">
        <div className="flex max-h-[90dvh] flex-col">
            <header className="flex shrink-0 items-start justify-between gap-4 border-b border-white/10 p-4 sm:px-6">
                <div><h3 id={heading} className="text-xl font-bold">{title}</h3><p className="text-sm text-slate-300">{player}</p></div>
                <button type="button" aria-label="Close dialog" autoFocus disabled={busy} onClick={requestClose} className="px-2 text-xl">×</button>
            </header>
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 [scrollbar-color:#496552_#0b1712] sm:px-6">{children}</div>
            <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-white/10 p-4 sm:px-6">
                <button type="button" className="rounded-lg border border-white/20 px-4 py-2" disabled={busy} onClick={requestClose}>{dirty ? 'Cancel' : 'Close'}</button>
                {footer}
            </footer>
        </div>
    </dialog>
    <dialog ref={discard} className="registration-squad-profile squad-discard-dialog" aria-labelledby={heading+'-discard'}
        aria-describedby={heading+'-description'}>
        <AlertTriangle aria-hidden="true" size={21} />
        <h3 id={heading+'-discard'}>Discard unsaved changes?</h3>
        <p id={heading+'-description'}>You have changed guardian information that has not been saved. Leaving now will discard those changes.</p>
        <footer>
            <button type="button" autoFocus onClick={()=>discard.current?.close()}>Continue editing</button>
            <button type="button" onClick={()=>{discard.current?.close();dialog.current?.close()}}>Discard changes</button>
        </footer>
    </dialog></>
}

export const guardianSaveStyle = 'thq-action-primary rounded-lg px-4 py-2 font-semibold'

export function GuardianPreferences({ value, change, disabled }: {
    value: GuardianPreference; change: (value: GuardianPreference) => void; disabled?: boolean
}) {
    const name = useId()
    return <fieldset className="space-y-2 border-t border-white/10 pt-3" disabled={disabled}>
        <legend className="font-semibold">Preferred contact method</legend>
        {([['email','Email'],['whatsapp','WhatsApp'],['none','No preference']] as const).map(([method,label]) =>
            <label key={method} className="flex items-center gap-2">
                <input type="radio" name={name} value={method} checked={value === method}
                    onChange={() => change(method)} className="accent-lime-300" />{label}
            </label>)}
    </fieldset>
}

export function GuardianPhoneFields({ mobile, whatsapp, setMobile, setWhatsApp, disabled, onSharedChange, initialShared }: {
    mobile: string; whatsapp: string; setMobile: (value: string) => void; setWhatsApp: (value: string) => void; disabled?: boolean; onSharedChange?: (value: boolean) => void; initialShared?: boolean
}) {
    const [shared, setShared] = useState(initialShared ?? (!whatsapp || whatsapp === mobile))
    return <div className="space-y-2">
        <label className="block">Mobile number *
            <input required type="tel" className={field} value={mobile} disabled={disabled} onChange={event => { setMobile(event.target.value); if (shared && whatsapp) setWhatsApp('') }} />
        </label>
        <label className="flex items-center gap-2"><input type="checkbox" className="accent-lime-300" checked={shared} disabled={disabled}
            onChange={event => { setShared(event.target.checked); onSharedChange?.(event.target.checked); setWhatsApp(event.target.checked ? '' : whatsapp) }} />
            Use this mobile number for WhatsApp
        </label>
        {!shared && <label className="block">Alternative WhatsApp number
            <input required type="tel" className={field} value={whatsapp} disabled={disabled} onChange={event => setWhatsApp(event.target.value)} />
        </label>}
    </div>
}

export function GuardianRegistrationDialog({ initial, choices, player, onClose, onSave }: {
    initial: GuardianDraft; choices: { contact_id: string; display_name: string; destination_hint: string }[]
    player: string; onClose: () => void; onSave: (draft: GuardianDraft) => void
}) {
    const [draft, setDraft] = useState(initial)
    const [error, setError] = useState('')
    const [shared, setShared] = useState(!initial.whatsapp || initial.phone === initial.whatsapp)
    const id = useId()
    function change<K extends keyof GuardianDraft>(key: K, value: GuardianDraft[K]) {
        setDraft(current => ({
            ...current, [key]: value,
            ...(key === 'email' ? { email_consent: false } : {}),
            ...(key === 'whatsapp' || (key === 'phone' && !current.whatsapp) ? { whatsapp_consent: false } : {}),
        }))
    }
    return <GuardianDialog title="Add Parent / Guardian" player={player} onClose={onClose} dirty={JSON.stringify(initial) !== JSON.stringify(draft)}
        footer={<button type="submit" form={id} className={guardianSaveStyle}>Save Guardian Details</button>}>
        <form id={id} className="space-y-4 text-sm" onSubmit={event => {
            event.preventDefault()
            if (!draft.contact_id && (!validGuardianPhone(draft.phone) || (!shared && !validGuardianPhone(draft.whatsapp)))) {
                setError('Enter a valid mobile number and, if selected, a valid alternative WhatsApp number.')
                return
            }
            onSave(draft.contact_id ? draft : { ...draft, phone: normaliseGuardianPhone(draft.phone), whatsapp: shared ? draft.whatsapp && normaliseGuardianPhone(draft.whatsapp) : normaliseGuardianPhone(draft.whatsapp) })
        }}>
            {error && <p role="alert" className="text-red-300">{error}</p>}
            <label className="block">Existing guardian
                <select className={field} value={draft.contact_id} onChange={event => change('contact_id', event.target.value)}>
                    <option value="">Enter a new guardian</option>
                    {choices.map(item => <option key={item.contact_id} value={item.contact_id}>{item.display_name} · {item.destination_hint}</option>)}
                </select>
            </label>
            <label className="block">Relationship to player
                <select required className={field} value={draft.relationship} onChange={event => change('relationship', event.target.value)}>
                    <option value="">Select relationship</option><option value="mother">Mother</option><option value="father">Father</option>
                    <option value="parent">Parent</option><option value="legal guardian">Legal guardian</option><option value="other">Other authorised adult</option>
                </select>
            </label>
            {!draft.contact_id && <>
                <label className="block">Full name<input required className={field} value={draft.name} onChange={event => change('name', event.target.value)} /></label>
                <label className="block">Email address<input type="email" className={field} value={draft.email} onChange={event => change('email', event.target.value)} /></label>
                <GuardianPhoneFields mobile={draft.phone} whatsapp={draft.whatsapp}
                    onSharedChange={setShared} setMobile={value => change('phone', value)} setWhatsApp={value => change('whatsapp', value)} />
                <GuardianPreferences value={draft.preference} change={value => change('preference', value)} />
                <fieldset className="space-y-2 border-t border-white/10 pt-3">
                    <legend className="font-semibold">Communication permissions</legend>
                    <label className="flex gap-2"><input type="checkbox" className="accent-lime-300" checked={draft.email_consent} onChange={event => change('email_consent', event.target.checked)} />Agreed to receive operational email</label>
                    <label className="flex gap-2"><input type="checkbox" className="accent-lime-300" checked={draft.whatsapp_consent} onChange={event => change('whatsapp_consent', event.target.checked)} />Agreed to receive operational WhatsApp</label>
                </fieldset>
            </>}
            <label className="flex gap-2"><input required type="checkbox" className="accent-lime-300" checked={draft.authorised} onChange={event => change('authorised', event.target.checked)} />I verified this adult is authorised to respond for this player.</label>
        </form>
    </GuardianDialog>
}
