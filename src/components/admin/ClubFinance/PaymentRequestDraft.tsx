import { useState } from 'react'
import { Modal } from '../../common/Modal'

const input = 'w-full rounded-lg border border-[#40513b] bg-[#0e1910] px-3 py-2'

export function PaymentRequestDraft({ organisationName, categories=[], currency, charged, paid, outstanding, overdue, recipients, createRequest }: {
    categories?: string[]
    organisationName: string
    currency: string
    charged: number
    paid: number
    outstanding: number
    overdue: number
    recipients: { id: string; name: string; group?: string; groupLabel?: string }[]
    createRequest: (recipientIds: string[], request: { collectionCategory?:string; requestId: string; title: string; amount: number; dueDate: string }) => Promise<void>
}) {
    const [recipientIds, setRecipientIds] = useState<string[]>([])
    const [saving, setSaving] = useState(false)
    const [created, setCreated] = useState(false)
    const [open, setOpen] = useState(false)
    const [title, setTitle] = useState('')
    const [category,setCategory]=useState('')
    const scale=Math.min(2,new Intl.NumberFormat('en',{style:'currency',currency}).resolvedOptions().maximumFractionDigits ?? 2)
    const [amount, setAmount] = useState('')
    const [due, setDue] = useState('')
    const [requestId, setRequestId] = useState('')
    const [notice, setNotice] = useState('')
    const format = (value: number) => new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(value)
    const valid = Boolean(title.trim() && due && Number(amount) > 0 && Number(amount) <= 99999999.99 &&
        /^\d+(\.\d{1,2})?$/.test(amount) && (scale>0 || Number.isInteger(Number(amount))))
    const message = valid
        ? `${organisationName}: ${title.trim()} of ${format(Number(amount))} is due on ${new Date(due + 'T12:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', dateStyle: 'long' })}. Please sign in to review your payment details.`
        : ''
    return <section className="space-y-4 rounded-xl border border-[#30442e] bg-[#142017] p-3 font-sans sm:p-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-lg font-bold">Payment requests</h3>
            <button type="button" className="rounded-lg bg-lime-400 px-4 py-2 font-bold text-[#142008]" onClick={() => { setNotice(''); setCreated(false); setRecipientIds([]); setCategory(''); setTitle(''); setAmount(''); setDue(''); setRequestId(crypto.randomUUID()); setOpen(true) }}>
                + New payment request
            </button>
        </header>
        <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4">
            {[
                ['Requested', charged, 'text-white'], ['Paid', paid, 'text-emerald-300'],
                ['Outstanding', outstanding, 'text-amber-200'], ['Overdue', overdue, 'text-red-200'],
            ].map(([label, value, tone]) => <div key={label} className="min-w-0 rounded-lg border border-[#30462c] bg-[#1b2a1c] p-3">
                <dt className="text-xs text-[#a0b39b]">{label}</dt>
                <dd className={`mt-1 break-words text-xl font-bold ${tone}`}>{format(Number(value))}</dd>
            </div>)}
        </dl>
        {open && <Modal title="Create payment request" onClose={() => { if (!saving) setOpen(false) }}>
            <div className="grid gap-3 sm:grid-cols-2">
                <fieldset className="grid gap-1 text-sm sm:col-span-2"><legend>Players ({recipientIds.length} selected)</legend>
                    <div className="flex flex-wrap gap-2">
                        {Array.from(new Set(recipients.map(r=>r.group))).filter(Boolean).map(group=>{
                            const members = recipients.filter(r=>r.group === group)
                            const all = members.every(r=>recipientIds.includes(r.id))
                            const combined = [...new Set([...recipientIds,...members.map(r=>r.id)])]
                            return <button key={group} type="button" className="rounded-lg border border-white/20 px-3 py-2 disabled:opacity-50"
                                disabled={saving || created || (!all && combined.length>100)}
                                onClick={()=>setRecipientIds(all ? recipientIds.filter(id=>!members.some(r=>r.id===id)) : combined)}>
                                {all?'Clear':'Select'} team · {members[0].groupLabel} ({members.length})
                            </button>
                        })}
                    </div>
                    <p>Up to 100 players. Select each player once.</p>
                    <div className="max-h-40 overflow-y-auto rounded-lg border border-[#40513b] p-2">
                        {recipients.map(recipient => <label key={recipient.id} className="flex items-center gap-2 py-1">
                            <input type="checkbox" disabled={saving || created || (recipientIds.length >= 100 && !recipientIds.includes(recipient.id))} checked={recipientIds.includes(recipient.id)}
                                onChange={event => {
                                    const checked = event.target.checked
                                    setRecipientIds(current => checked ? [...current, recipient.id] : current.filter(id => id !== recipient.id))
                                }} />
                            {recipient.name}
                        </label>)}
                        {!recipients.length && <p>No active squad members match the current filters.</p>}
                    </div>
                </fieldset>
                <label className="grid gap-1 text-sm sm:col-span-2">Request title
                    <input className={input} disabled={saving || created} maxLength={120} value={title} onChange={event => setTitle(event.target.value)} placeholder="Winter training contribution" />
                </label>
                {categories.length>0 && <label className="grid gap-1 text-sm">Collection category
                    <select className={input} disabled={saving || created} value={category} onChange={e=>setCategory(e.target.value)}>
                        <option value="">Standard request</option>
                        {categories.map(c=><option key={c} value={c}>{c.replace(/_/g,' ')}</option>)}
                    </select>
                </label>}
                <label className="grid gap-1 text-sm">Amount ({currency})
                    <input className={input} type="number" min={scale?0.01:1} step={scale?0.01:1} disabled={saving || created} value={amount} onChange={event => setAmount(event.target.value)} />
                </label>
                <label className="grid gap-1 text-sm">Due date
                    <input className={input} type="date" disabled={saving || created} value={due} onChange={event => setDue(event.target.value)} />
                </label>
            </div>
            <p className="mt-3 text-sm">Records an unpaid charge per selected player. No payments are taken and no messages are sent.</p>
            <section className="my-4 rounded-lg border border-[#30442e] bg-[#101b11] p-3">
                <h4 className="font-bold">Payment message preview</h4>
                <p className="mt-2 break-words text-sm text-[#c9d7c4]">{message || 'Enter a title, amount and due date to generate a message.'}</p>
            </section>
            <div className="flex flex-wrap gap-2">
                <button type="button" className="rounded-lg bg-lime-400 px-3 py-2 text-sm font-bold text-[#142008]"
                    disabled={!valid || !recipientIds.length || recipientIds.length > 100 || saving || created} onClick={async () => {
                        setSaving(true)
                        setNotice('')
                        try {
                            await createRequest(recipientIds, { ...(category?{collectionCategory:category}:{}), requestId, title: title.trim(), amount: Number(amount), dueDate: due })
                            setCreated(true)
                            setNotice('Payment requests recorded.')
                        } catch {
                            setNotice('Could not confirm the payment request. Check the ledger before trying again.')
                            setCreated(true)
                        } finally {
                            setSaving(false)
                        }
                    }}>Record payment requests</button>
            </div>
            {notice && <p role="status" className="mt-2 text-sm">{notice}</p>}
        </Modal>}
    </section>
}
