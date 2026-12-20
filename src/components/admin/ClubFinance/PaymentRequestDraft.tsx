import { useState } from 'react'
import { Modal } from '../../common/Modal'

const groupNotice = 'Your club has a payment update. Please sign in to TournamentHQ to view your own details.'
const input = 'w-full rounded-lg border border-[#40513b] bg-[#0e1910] px-3 py-2'
const button = 'rounded-lg border border-[#40513b] px-3 py-2 text-sm font-semibold'

export function PaymentRequestDraft({ organisationName, currency, charged, paid, outstanding, overdue }: {
    organisationName: string
    currency: string
    charged: number
    paid: number
    outstanding: number
    overdue: number
}) {
    const [open, setOpen] = useState(false)
    const [title, setTitle] = useState('')
    const [amount, setAmount] = useState('')
    const [due, setDue] = useState('')
    const [notice, setNotice] = useState('')
    const format = (value: number) => new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(value)
    const valid = Boolean(title.trim() && due && Number(amount) > 0 && Number.isFinite(Number(amount)))
    const message = valid
        ? `${organisationName}: ${title.trim()} of ${format(Number(amount))} is due on ${new Date(due + 'T12:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', dateStyle: 'long' })}. Please sign in to review your payment details.`
        : ''
    return <section className="space-y-4 rounded-xl border border-[#30442e] bg-[#142017] p-3 font-sans sm:p-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-lg font-bold">Payment requests</h3>
            <button type="button" className="rounded-lg bg-lime-400 px-4 py-2 font-bold text-[#142008]" onClick={() => { setNotice(''); setOpen(true) }}>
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
        {open && <Modal title="Draft payment request" onClose={() => setOpen(false)}>
            <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1 text-sm sm:col-span-2">Request title
                    <input className={input} maxLength={120} value={title} onChange={event => setTitle(event.target.value)} placeholder="Winter training contribution" />
                </label>
                <label className="grid gap-1 text-sm">Amount ({currency})
                    <input className={input} type="number" min="0.01" step="0.01" value={amount} onChange={event => setAmount(event.target.value)} />
                </label>
                <label className="grid gap-1 text-sm">Due date
                    <input className={input} type="date" value={due} onChange={event => setDue(event.target.value)} />
                </label>
            </div>
            <section className="my-4 rounded-lg border border-[#30442e] bg-[#101b11] p-3">
                <h4 className="font-bold">Payment message preview</h4>
                <p className="mt-2 break-words text-sm text-[#c9d7c4]">{message || 'Enter a title, amount and due date to generate a message.'}</p>
            </section>
            <div className="flex flex-wrap gap-2">
                <a className={button} href={`https://wa.me/?text=${encodeURIComponent(groupNotice)}`} target="_blank" rel="noopener noreferrer">Share group notice to WhatsApp</a>
                <button type="button" className={button} disabled={!valid} onClick={() => void navigator.clipboard.writeText(message)
                    .then(() => setNotice('Individual message copied.')).catch(() => setNotice('Clipboard unavailable. Select and copy the preview.'))}>Copy individual message</button>
            </div>
            {notice && <p role="status" className="mt-2 text-sm">{notice}</p>}
        </Modal>}
    </section>
}
