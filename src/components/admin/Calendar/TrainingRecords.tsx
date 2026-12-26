import { useState } from 'react'
import { clubCalendarService, type CalendarEvent } from '../../../services/clubCalendarService'

const button = 'rounded-xl border border-white/20 px-3 py-2 text-sm font-bold text-lime-200 disabled:opacity-50'
const field = 'block w-full rounded-lg border border-white/20 bg-[#0c180f] p-2 text-white'
type History = Awaited<ReturnType<typeof clubCalendarService.history>>
type Summary = Awaited<ReturnType<typeof clubCalendarService.trainingReport>>

export function AvailabilityRecord({event, people, admin, refresh}:{
    event: CalendarEvent
    people: {id:string;name:string}[]
    admin: boolean
    refresh: () => Promise<void>
}) {
    const [history,setHistory] = useState<History>()
    const [busy,setBusy] = useState(false)
    const [message,setMessage] = useState('')
    const cutoff = new Date(Date.parse(event.starts_at)-(event.rsvp_cutoff_minutes ?? 0)*60000)
    const closed = event.status !== 'scheduled' || cutoff.getTime() <= Date.now()
    async function load(data?: FormData) {
        setBusy(true)
        setMessage('')
        try {
            if(data){
                const changed=await clubCalendarService.correct(event.id,String(data.get('member')),String(data.get('response')),String(data.get('reason')).trim())
                setMessage(changed?'Correction recorded.':'The response was already recorded.')
                await refresh()
            }
            setHistory(await clubCalendarService.history(event.id))
        } catch {
            setMessage('Unable to confirm the latest response history. Refresh before retrying.')
        } finally { setBusy(false) }
    }
    return <section className="space-y-2 rounded-xl border border-white/10 p-3 text-sm">
        <p><strong>{closed?'RSVP closed':'RSVP open'}</strong> · Deadline {cutoff.toLocaleString('en-GB',{timeZone:event.timezone,dateStyle:'medium',timeStyle:'short'})} ({event.timezone})</p>
        <button type="button" className={button} disabled={busy} onClick={()=>void load()}>View RSVP history</button>
        {history && <div className="max-h-52 overflow-y-auto">
            <p>{history.length?'Latest responses (up to 100)':'No responses recorded.'}</p>
            {history.map(row=><p key={row.id} className="border-t border-white/10 py-1">
                {row.playerName || row.contactName || 'Participant'} · {row.previousResponse || 'No reply'} → {row.response} ·
                {' '}{new Date(row.recordedAt).toLocaleString('en-GB',{timeZone:event.timezone})}
            </p>)}
        </div>}
        {admin && people.length>0 && event.status==='scheduled' && <details>
            <summary className="cursor-pointer">Correct a participant’s RSVP</summary>
            <form className="mt-2 grid gap-2 sm:grid-cols-2" onSubmit={e=>{e.preventDefault(); void load(new FormData(e.currentTarget))}}>
                <label>Participant<select name="member" required className={field}>
                    <option value="">Choose participant</option>{people.map(person=><option key={person.id} value={person.id}>{person.name}</option>)}
                </select></label>
                <label>Corrected availability<select name="response" required className={field}>
                    <option value="">Choose response</option><option value="yes">Yes</option><option value="no">No</option><option value="maybe">Maybe</option>
                </select></label>
                <label>Reason for correction<input name="reason" required maxLength={300} className={field}/></label>
                <button className={button} disabled={busy}>Save RSVP correction</button>
            </form>
        </details>}
        {message && <p role="status">{message}</p>}
    </section>
}

export function TrainingReport({org,teams,seasons}:{
    org:string;teams:{id:string;name:string}[];seasons:{id:string;name:string}[]
}){
    const [rows,setRows]=useState<Summary>()
    const [busy,setBusy]=useState(false)
    const [error,setError]=useState('')
    async function run(form:FormData){
        setBusy(true);setRows(undefined);setError('')
        try {setRows(await clubCalendarService.trainingReport(org,String(form.get('team')),String(form.get('season'))))}
        catch {setError('Unable to load training attendance.')}
        finally {setBusy(false)}
    }
    return <details className="rounded-xl border border-white/10 p-4">
        <summary className="cursor-pointer font-bold">Training attendance report</summary>
        <form className="my-3 grid gap-3 sm:grid-cols-3" onChange={()=>setRows(undefined)} onSubmit={e=>{e.preventDefault();void run(new FormData(e.currentTarget))}}>
            <label>Report team<select className={field} required disabled={busy} name="team"><option value="">Select team</option>
                {teams.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
            <label>Report season<select className={field} required disabled={busy} name="season"><option value="">Select season</option>
                {seasons.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
            <button className={button} disabled={busy}>Show attendance</button>
        </form>
        {error && <p role="alert">{error}</p>}
        {rows && <p className="text-sm">{rows.length?'Recorded training only. Rate includes late arrivals and excludes excused absences.':'No recorded training for this selection.'}</p>}
        {rows?.map(row=>{
            const attended=Number(row.present)+Number(row.late)
            const total=attended+Number(row.absent)
            return <article className="border-t border-white/10 py-2" key={row.member_id}>
                <strong>{row.player_name} · {total?Math.round(100*attended/total)+'%':'No rate'}</strong>
                <p className="text-sm">Present {row.present} · Late {row.late} · Absent {row.absent} · Excused {row.excused}</p>
            </article>
        })}
    </details>
}
