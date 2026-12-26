import { useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabaseClient'
import { smartImportFields, type ImportField, type ImportSheet } from '../../../services/smartSquadImport'

export const draftFields = Object.keys(smartImportFields) as ImportField[]
const button = 'min-h-10 rounded-xl border border-current/25 px-4 py-2 text-sm font-semibold disabled:opacity-40'
const blank = () => draftFields.map(()=>'')

type Props = {
    teams: {id:string;name:string}[]
    organisationId: string
    defaultTeam: string
    season: string
    onContinue: (sheet:ImportSheet)=>void
    onWorkbook: (rows:string[][])=>Promise<void>
    onCancel: ()=>void
}

export function SmartSquadDraft({teams,organisationId,defaultTeam,season,onContinue,onWorkbook,onCancel}:Props) {
    const [rows,setRows]=useState<string[][]>([blank()])
    const [paste,setPaste]=useState('')
    const [error,setError]=useState('')
    const first=draftFields.indexOf('first_name')
    const age=draftFields.indexOf('age')
    const ready=rows.filter(row=>row[first].trim() && ['minor','adult','veterans'].includes(row[age])).length

    const [guardians,setGuardians]=useState<Record<string,{contact_id:string;display_name:string;destination_hint:string}[]>>({})
    const teamIndex=draftFields.indexOf('team')
    const teamKey=Array.from(new Set(rows.map(row=>row[teamIndex]
        ? teams.find(team=>team.name===row[teamIndex])?.id
        : defaultTeam).filter(Boolean))).sort().join(',')
    useEffect(()=>{
        let cancelled=false
        const ids=teamKey.split(',').filter(Boolean)
        void Promise.all(ids.map(async id=>{
            try {
                const result=await supabase.rpc('list_squad_guardian_matches',{p_org:organisationId,p_team:id,p_player:null})
                return [id,Array.isArray(result.data)?result.data:[]] as const
            } catch { return [id,[]] as const }
        })).then(entries=>{if (!cancelled) setGuardians(Object.fromEntries(entries))})
        return ()=>{cancelled=true}
    },[organisationId,teamKey])

    const identifier=draftFields.indexOf('external_identifier')
    const last=draftFields.indexOf('last_name')
    const identity=(row:string[])=>row[first].trim().toLowerCase()+'|'+row[last].trim().toLowerCase()
    const names=new Map<string,number>()
    const identifiers=new Map<string,number>()
    for (const row of rows) {
        if (row[first].trim()) names.set(identity(row),(names.get(identity(row))??0)+1)
        const key=row[identifier].trim().toLowerCase()
        if (key) identifiers.set(key,(identifiers.get(key)??0)+1)
    }

    function pasteRecords() {
        const entries=paste.replace(/\r\n?/g,'\n').split('\n').filter(line=>line.trim()).map(line=>line.split('\t'))
        if (!entries.length || entries.length>500 || entries.some(row=>row.length>draftFields.length)) {
            setError('Paste 1 to 500 records in the column order shown below.')
            return
        }
        setRows(entries.map(entry=>draftFields.map((_,index)=>entry[index]??'')))
        setPaste('')
        setError('')
    }

    function exportCsv() {
        const escape=(value:string)=>'"'+(/^[=+\-@\t\r]/.test(value)? "'"+value:value).replace(/"/g,'""')+'"'
        const url=URL.createObjectURL(new Blob([[draftFields.join(','),...rows.map(row=>row.map(escape).join(','))].join('\r\n')],{type:'text/csv;charset=utf-8'}))
        const link=document.createElement('a')
        link.href=url
        link.download='tournamenthq-squad-draft.csv'
        link.click()
        setTimeout(()=>URL.revokeObjectURL(url),1000)
    }

    return <section className="space-y-4" aria-label="Smart CSV Maker">
        <h3 className="font-semibold">Smart CSV Maker</h3>
        <p className="text-sm">Season {season}. Download a draft to resume later through Upload, and keep it in your club’s approved storage.</p>
        <label className="grid gap-1 text-sm">Paste spreadsheet rows in the order shown below
            <textarea rows={2} value={paste} maxLength={1_048_576} onChange={event=>setPaste(event.target.value)} />
        </label>
        <button type="button" className={button} onClick={pasteRecords} disabled={!paste.trim()}>Use pasted rows</button>
        {error && <p role="alert">{error}</p>}
        <div className="max-h-72 overflow-auto rounded-xl border border-current/20">
            <table className="w-full text-sm">
                <thead><tr><th scope="col">Record</th>{draftFields.map(field=><th key={field} scope="col" className="min-w-36 px-2 py-1">{smartImportFields[field]}</th>)}<th scope="col">Actions</th></tr></thead>
                <tbody>{rows.map((row,index)=><tr key={index} className="border-t border-current/15">
                    <th scope="row">{index+1}</th>
                    {draftFields.map((field,column)=>{
                        const label=smartImportFields[field]+' · record '+(index+1)
                        const change=(value:string)=>setRows(previous=>previous.map((entry,rowIndex)=>rowIndex===index?entry.map((cell,cellIndex)=>cellIndex===column?value:cell):entry))
                                                const teamId=row[teamIndex]?teams.find(team=>team.name===row[teamIndex])?.id:defaultTeam
                        if (field==='guardian_contact_id') return <td key={field} className="p-1">
                            <select aria-label={label} value={row[column]} onChange={event=>change(event.target.value)} className="w-full">
                                <option value="">Match by contact details</option>
                                {(guardians[teamId??'']??[]).map(guardian=><option value={guardian.contact_id} key={guardian.contact_id}>
                                    {guardian.display_name} · {guardian.destination_hint}
                                </option>)}
                            </select>
                        </td>
                        return <td key={field} className="p-1">
                            {field==='age' || field==='team' || field==='season'
                                ? <select aria-label={label} value={row[column]} onChange={event=>change(event.target.value)} className="w-full">
                                    <option value="">Select</option>
                                    {(field==='age'?['minor','adult','veterans']:field==='season'?[season]:Array.from(new Set(teams.map(team=>team.name)))).map(value=><option key={value}>{value}</option>)}
                                </select>
                                : <input aria-label={label} value={row[column]} maxLength={254} onChange={event=>change(event.target.value)} className="w-full" />}
                        </td>
                    })}
                    <td>{((names.get(identity(row))??0)>1 || (identifiers.get(row[identifier].trim().toLowerCase())??0)>1) && <p className="text-xs">Possible duplicate</p>}<button type="button" className={button} aria-label={'Remove record '+(index+1)} onClick={()=>setRows(previous=>previous.filter((_,rowIndex)=>rowIndex!==index))}>Remove</button></td>
                </tr>)}</tbody>
            </table>
        </div>
        <p role="status">{ready} of {rows.length} records have a first name and age classification.</p>
        <div className="flex flex-wrap gap-2">
            <button type="button" className={button} onClick={()=>setRows([...rows,blank()])} disabled={rows.length>=500}>Add player</button>
            <button type="button" className={button} onClick={exportCsv} disabled={!rows.length}>Save CSV draft</button>
            <button type="button" className={button} onClick={()=>void onWorkbook(rows)} disabled={!rows.length}>Save Excel draft</button>
            <button type="button" className={button} onClick={()=>onContinue({headers:draftFields,records:rows})} disabled={!rows.length}>Continue to import</button>
            <button type="button" className={button} onClick={onCancel}>Back to upload</button>
        </div>
    </section>
}
