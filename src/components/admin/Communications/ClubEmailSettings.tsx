import { useEffect, useState } from 'react'
import { communicationsService } from '../../../services/communicationsService'

type Settings = { verifiedEmail: string | null; pendingEmail: string | null }

export function ClubEmailSettings({ organisationId }: { organisationId: string }) {
    const [settings, setSettings] = useState<Settings>()
    const [email, setEmail] = useState('')
    const [code, setCode] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    useEffect(() => {
        let active = true
        void communicationsService.clubEmailSettings<Settings>(organisationId, 'club_email_settings')
            .then(value => { if (active) setSettings(value) })
            .catch(() => { if (active) setError('Unable to load email settings. Reopen Settings to retry.') })
        return () => { active = false }
    }, [organisationId])
    async function verify(confirm: boolean) {
        if (busy || !settings) return
        setError('')
        setBusy(true)
        try {
            if (confirm) {
                const result = await communicationsService.clubEmailSettings<{ verifiedEmail: string }>(
                    organisationId, 'club_email_confirm_reply', { code })
                setSettings({ verifiedEmail: result.verifiedEmail, pendingEmail: null })
                setCode('')
            } else {
                const result = await communicationsService.clubEmailSettings<{ pendingEmail: string }>(
                    organisationId, 'club_email_request_reply', { email })
                setSettings({ ...settings, pendingEmail: result.pendingEmail })
            }
        } catch (caught) {
            setError(caught instanceof Error ? caught.message : 'Unable to verify the reply address.')
        } finally {
            setBusy(false)
        }
    }
    const field = 'mt-1 w-full rounded-lg border border-white/15 bg-[#142019] p-2 text-white'
    const button = 'rounded-lg bg-lime-400 px-4 py-2 text-sm font-bold text-[#142008] disabled:opacity-50'
    return <section className="min-w-0 space-y-4 rounded-2xl border border-white/10 bg-[#0b1911] p-4">
        <h3 className="text-lg font-bold text-white">Email Settings</h3>
        <p className="text-sm text-slate-300">Choose the club mailbox where recipients should send replies. Enter the code delivered to that mailbox to confirm it.</p>
        {error && <p role="alert" className="text-sm text-amber-200">{error}</p>}
        {settings ? <>
            <p className="break-words text-sm text-slate-200">Verified reply address{settings.verifiedEmail ? ` · ${settings.verifiedEmail}` : ' · None yet'}</p>
            <form className="max-w-lg space-y-2" onSubmit={event => { event.preventDefault(); void verify(false) }}>
                <label className="block text-sm">Club reply address
                    <input type="email" required maxLength={254} value={email} onChange={event => setEmail(event.target.value)} className={field} />
                </label>
                <button type="submit" disabled={busy} className={button}>Email verification code</button>
            </form>
            {settings.pendingEmail && <form className="max-w-lg space-y-2" onSubmit={event => { event.preventDefault(); void verify(true) }}>
                <p role="status" className="break-words text-sm text-slate-300">Verification pending for {settings.pendingEmail}.</p>
                <label className="block text-sm">Verification code
                    <input required autoComplete="one-time-code" maxLength={32} value={code} onChange={event => setCode(event.target.value)} className={field} />
                </label>
                <button type="submit" disabled={busy} className={button}>Verify reply address</button>
            </form>}
        </> : !error && <p role="status">Loading email settings…</p>}
    </section>
}
