import { useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { clubTeamSeasonService } from '../ClubTeams/clubTeamSeasonService'
import type { ClubSeason } from '../Fixtures/clubFixtureTypes'

export function SeasonTeams({org, seasons}: {org:string; seasons:ClubSeason[]}) {
    const open = seasons.filter(s => s.status === 'active' || s.status === 'draft')
    const [id, choose] = useState('')
    return <section className="rounded-xl border border-white/20 p-4">
        <label className="block font-bold">Link teams to a season
            <select className="mt-2 block w-full rounded-lg bg-[#102018] p-3" value={id}
                onChange={event => choose(event.target.value)}>
                <option value="">Choose an active or draft season</option>
                {open.map(s => <option key={s.id} value={s.id}>{s.name} ({s.season_label})</option>)}
            </select>
        </label>
        {open.some(s => s.id === id) && <LinkTeams key={id} org={org} season={id}/>}
    </section>
}

function LinkTeams({org,season}:{org:string;season:string}) {
    const [teams,setTeams] = useState<{id:string;name:string;status?:string}[]>([])
    const [ids,setIds] = useState<string[]>([])
    const [busy,setBusy] = useState(true)
    const [revision,reload] = useState(0)
    const [message,report] = useState('')
    useEffect(() => {
        let current = true
        void Promise.all([
            supabase.from('teams').select('id,name').eq('organisation_id',org).order('name'),
            supabase.from('club_team_seasons').select('team_id,status').eq('organisation_id',org).eq('season_id',season)
        ]).then(([all,links])=>{
            if (!current) return
            if (all.error || links.error) {
                setTeams([])
                report('Unable to load team links. Refresh Seasons to retry.')
            } else {
                const existing = new Map<string,string>((links.data ?? []).map(row=>[row.team_id,row.status]))
                setTeams((all.data ?? []).map(team=>({...team,status:existing.get(team.id)})))
            }
            setBusy(false)
        })
        return ()=>{current=false}
    },[org,season,revision])
    async function link(){
        if (busy || !ids.length) return
        setBusy(true)
        try {
            const count = await clubTeamSeasonService.linkTeams(org,season,ids)
            report('New team links: '+count+'. Existing links kept.')
            setIds([])
            reload(n=>n+1)
        } catch {
            report('Could not link teams. Check club access and season status.')
            setBusy(false)
        }
    }
    return <fieldset className="mt-3 space-y-3" disabled={busy}>
        <legend>Choose existing teams. Players, fees and staff assignments are not copied.</legend>
        {teams.map(team=><label key={team.id} className="flex items-center gap-3">
            <input type="checkbox" disabled={!!team.status} checked={!!team.status || ids.includes(team.id)}
                onChange={e=>setIds(e.target.checked?[...ids,team.id]:ids.filter(id=>id!==team.id))}/>
            {team.name}{team.status && ' ('+team.status+')'}
        </label>)}
        {!busy && !teams.length && !message && <p>Create your first team in Teams.</p>}
        <button type="button" className="rounded-lg bg-lime-400 p-3 font-bold text-black disabled:opacity-50"
            disabled={!ids.length} onClick={link}>Link selected teams ({ids.length})</button>
        <p role="status">{busy?'Loading team links...':message}</p>
    </fieldset>
}
