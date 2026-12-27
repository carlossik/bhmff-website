import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../../lib/supabaseClient'
import type { PublicRegistrationContext } from './PublicRegistrationWizard'
import { RegistrationClubCrest } from './RegistrationClubCrest'
import { RegistrationFooter } from './RegistrationFooter'
import { registrationAppearance } from './registrationAppearance'

type Correction = { reference: string; reason: string; player: string; emergencyPhone: string }

const field = 'mt-1 block min-h-11 w-full rounded-lg border bg-transparent px-3 py-2'
const action = 'registration-primary min-h-11 rounded-lg px-4 py-2 font-bold disabled:opacity-50'

export function PrivateRegistrationCorrection({ secret, context }: { secret: string; context: PublicRegistrationContext }) {
    const [correction, setCorrection] = useState<Correction | null>(null)
    const [loading, setLoading] = useState(true)
    const [signedIn, setSignedIn] = useState(false)
    const [busy, setBusy] = useState(false)
    const [message, setMessage] = useState('')
    const [phone, setPhone] = useState('')
    const [receipt, setReceipt] = useState('')

    useEffect(() => {
        let active = true
        async function load() {
            const { data: { session } } = await supabase.auth.getSession()
            const { data } = session
                ? await supabase.rpc('read_private_registration_correction', { p_secret: secret })
                : { data: null }
            if (!active) return
            setSignedIn(Boolean(session))
            setCorrection(data)
            setPhone(data?.emergencyPhone ?? '')
            setLoading(false)
        }
        void load()
        const { data: { subscription } } = supabase.auth.onAuthStateChange(event => {
            if (event === 'SIGNED_OUT' || event === 'SIGNED_IN') {
                setCorrection(null)
                setPhone('')
                setReceipt('')
                setLoading(true)
                setTimeout(() => { if (active) void load() }, 0)
            }
        })
        return () => { active = false; subscription.unsubscribe() }
    }, [secret])

    async function signIn(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        setBusy(true)
        setMessage('')
        try {
            const { error } = await supabase.auth.signInWithPassword({
                email: String(form.get('email')).trim(),
                password: String(form.get('password')),
            })
            if (error) setMessage('Could not sign in. Use the confirmed account for the address on the application.')
        } catch {
            setMessage('Could not sign in. Try again.')
        } finally {
            setBusy(false)
        }
    }

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        setBusy(true)
        setMessage('')
        try {
            const { data, error } = await supabase.rpc('submit_private_registration_correction', { p_secret: secret, p_phone: phone })
            if (!error && typeof data === 'string') setReceipt(data)
            else setMessage(error?.code === '22023' ? 'Enter a valid international phone number.' : 'Could not save this correction. Check the link or contact the club.')
        } catch {
            setMessage('Could not confirm the update. Try submitting the same correction again.')
        } finally {
            setBusy(false)
        }
    }

    return <main className="registration-wizard min-h-screen px-3 py-4 sm:p-6" style={registrationAppearance(context)}>
        <section className="mx-auto max-w-xl space-y-4 rounded-2xl bg-[var(--registration-surface)] p-5 sm:p-8">
            <RegistrationClubCrest src={context.crest} />
            <p>{context.club} · {context.team} · {context.season}</p>
            <h1 className="text-xl font-bold">Private registration correction</h1>
            {receipt ? <div role="status">
                <p>Your correction was submitted for club review.</p>
                <p>Application reference {receipt}</p>
            </div> : loading ? <p role="status">Checking correction access…</p> : correction ? <>
                <p>{correction.player} · Application {correction.reference}</p>
                <section className="space-y-2 rounded-xl border p-4">
                    <h2 className="font-semibold">What the club asked you to correct</h2>
                    <p className="whitespace-pre-wrap">{correction.reason}</p>
                </section>
                <form className="space-y-4" onSubmit={submit}>
                    <label className="block">Primary emergency contact phone
                        <input className={field} type="tel" autoComplete="tel" required value={phone}
                            onChange={event => setPhone(event.target.value)} />
                    </label>
                    <p>Your signed declaration and other application details are retained.</p>
                    <button type="submit" className={action} disabled={busy || !phone.trim() || phone.trim() === correction.emergencyPhone}>
                        Submit correction
                    </button>
                </form>
            </> : signedIn ? <>
                <p>This correction is unavailable to the signed-in account. Check that you are using the account for the original contact address and ask the club for a current correction link if needed.</p>
                <button type="button" className={action} onClick={() => void supabase.auth.signOut({ scope: 'local' })}>Switch account</button>
            </> : <form className="space-y-4" onSubmit={signIn}>
                <p>Sign in with the confirmed account for the email address on the application to view your correction.</p>
                <label className="block">Email<input name="email" type="email" autoComplete="username" required className={field} /></label>
                <label className="block">Password<input name="password" type="password" autoComplete="current-password" required className={field} /></label>
                <button type="submit" className={action} disabled={busy}>Sign in</button>
            </form>}
            {message && <p role="alert">{message}</p>}
            <RegistrationFooter />
        </section>
    </main>
}
