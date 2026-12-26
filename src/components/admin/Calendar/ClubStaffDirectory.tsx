import { useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'

const roles = ['Coach','Team manager','Club official','Referee','Assistant referee','Secretary','Welfare officer','Treasurer']
const field = 'mt-1 block w-full min-w-0 rounded-lg border border-white/20 bg-[#0c180f] p-2'
const button = 'rounded-lg border border-white/20 px-3 py-2 font-bold text-lime-200 disabled:opacity-50'
const columns = 'id,first_name,last_name,team_id,role,active,updated_at'
type Entry = {id:string; first_name:string; last_name:string; team_id:string|null; role:string; active:boolean; updated_at:string}

export function ClubStaffDirectory({org,teams}:{org:string;teams:{id:string;name:string}[]}) {
    const [staff,setStaff]=useState<Entry[]>([])
    const [editing,setEditing]=useState<Entry|null>()
    const [busy,setBusy]=useState(false)
    const [notice,setNotice]=useState('')
    const [error,setError]=useState('')
    const [archived,setArchived]=useState(false)
    const [opened,setOpened]=useState(false)
    const [loaded,setLoaded]=useState(false)
    useEffect(()=>{
        if(!opened) return
        let active=true
        void supabase.from('coaches').select(columns).eq('organisation_id',org).is('club_id',null)
            .order('last_name').then(({data,error})=>{
                if(!active)return
                if(error)setError('Staff directory unavailable.')
                else {setStaff(data??[]);setLoaded(true)}
            })
        return ()=>{active=false}
    },[org,opened])

    async function save(row:Entry|null, values?:FormData){
        if(busy)return
        setBusy(true);setNotice('');setError('')
        try{
            const read=(key:string)=>String(values?.get(key)??'').trim()
            const fields=values?{first_name:read('first'),last_name:read('last'),role:read('role'),team_id:read('team')||null}
                : {active:!row?.active}
            if(values && (!read('first') || !read('last') || !read('role'))){
                setError('Enter both names and choose a role.')
                return
            }
            const table=supabase.from('coaches')
            const request=row
                ? table.update({...fields,updated_at:new Date().toISOString()}).eq('organisation_id',org).eq('id',row.id)
                    .is('club_id',null).eq('updated_at',row.updated_at)
                : table.insert({...fields,organisation_id:org})
            const {data,error}=await request.select(columns).single()
            if(error || !data)throw new Error()
            setStaff(current=>[data,...current.filter(item=>item.id!==data.id)])
            setEditing(undefined)
            setNotice(values?'Staff record saved.':row?.active?'Archived. Check Calendar access separately.':'Staff record restored.')
        }catch{setError('Unable to save. Refresh the directory and check the selected team.')}
        finally{setBusy(false)}
    }
    return <details className="rounded-xl border border-white/10 p-4 text-sm" onToggle={e=>{if(e.currentTarget.open)setOpened(true)}}>
        <summary className="cursor-pointer text-base font-bold">Coaches, managers and club officials</summary>
        <p className="my-3 text-slate-300">Directory only. Add an official without a team or player. Manage sign-in and team access separately.</p>
        <div className="flex flex-wrap gap-2">
            <button type="button" className={button} disabled={!loaded||busy} onClick={()=>{setEditing(null);setArchived(false);setNotice('')}}>Add staff member</button>
            <button type="button" className={button} disabled={busy} onClick={()=>{setArchived(!archived);setEditing(undefined)}}>{archived?'Show active':'Show archived'}</button>
        </div>
        {editing!==undefined && <form key={editing?.id??'new'} className="my-3 grid gap-3 sm:grid-cols-2" onSubmit={e=>{
            e.preventDefault();void save(editing,new FormData(e.currentTarget))
        }}>
            <label>First name<input name="first" className={field} required maxLength={100} defaultValue={editing?.first_name}/></label>
            <label>Last name<input name="last" className={field} required maxLength={100} defaultValue={editing?.last_name}/></label>
            <label>Staff role<select className={field} name="role" defaultValue={editing?.role??'Club official'}>
                {[...new Set([...roles,...(editing?[editing.role]:[])])].map(role=><option key={role}>{role}</option>)}
            </select></label>
            <label>Staff team<select name="team" className={field} defaultValue={editing?.team_id??''}>
                <option value="">Club-wide · no team</option>
                {teams.map(t=><option value={t.id} key={t.id}>{t.name}</option>)}
            </select></label>
            <button className={button} disabled={busy}>Save staff member</button>
            <button type="button" className={button} disabled={busy} onClick={()=>setEditing(undefined)}>Cancel</button>
        </form>}
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {staff.filter(row=>row.active!==archived).map(row=><article key={row.id} className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/10 pt-3">
            <span className="mr-auto break-words">{row.first_name} {row.last_name} · {row.role} · {row.team_id?teams.find(t=>t.id===row.team_id)?.name??'Unavailable team':'Club-wide'}</span>
            {!archived&&<button type="button" className={button} disabled={busy} onClick={()=>setEditing(row)}>Edit staff member</button>}
            <button type="button" className={button} disabled={busy} onClick={()=>void save(row)}>{archived?'Restore':'Archive'}</button>
        </article>)}
    </details>
}
