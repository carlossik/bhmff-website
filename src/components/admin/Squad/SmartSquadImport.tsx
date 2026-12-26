import { useState } from 'react'
import { Download, Upload } from 'lucide-react'
import { Modal } from '../../common/Modal'
import { SmartSquadDraft } from './SmartSquadDraft'
import { supabase } from '../../../lib/supabaseClient'
import {
    mapImportRows, parseImportSheet, smartImportFields, smartImportTemplate, suggestImportMapping,
    type ImportField, type ImportMapping, type ImportSheet, type SmartImportRow,
} from '../../../services/smartSquadImport'

type Finding = { number: number; issues: string[]; match?: string; followUp?: string }
type Props = {
    organisationId: string
    organisationName: string
    seasonId: string
    seasonName: string
    teamId: string
    teams: { id: string; name: string }[]
    onClose: () => void
    onImported: () => void
}

const stages = ['Upload','Map fields','Validate','Review','Import']
const button = 'min-h-10 rounded-xl border border-current/25 px-4 py-2 text-sm font-semibold disabled:opacity-40'

export function SmartSquadImport(props: Props) {
    const [step, setStep] = useState(0)
    const [maker,setMaker] = useState(false)
    const [sheet, setSheet] = useState<ImportSheet>()
    const [mapping, setMapping] = useState<ImportMapping>([])
    const [teamMapping, setTeamMapping] = useState<Record<string,string>>({})
    const [fileName,setFileName] = useState('')
    const [busy,setBusy] = useState(false)
    const [error,setError] = useState('')
    const [findings,setFindings] = useState<Finding[]>([])
    const [rows,setRows] = useState<SmartImportRow[]>([])
    const [authorised,setAuthorised] = useState(false)
    const [count,setCount] = useState(0)
    const [request,setRequest] = useState(() => crypto.randomUUID())
    const teamColumn = mapping.indexOf('team')
    const teamNames = teamColumn < 0 ? [] : Array.from(new Set(sheet?.records.map(row => row[teamColumn].trim()).filter(Boolean)))
    const invalidMapping = !mapping.includes('first_name') || !mapping.includes('age') ||
        new Set(mapping.filter(Boolean)).size !== mapping.filter(Boolean).length

    async function upload(file?: File) {
        if (!file || busy) return
        setError('')
        setSheet(undefined)
        setBusy(true)
        try {
            const excel = /\.xlsx$/i.test(file.name)
            if (file.size > (excel?2:1)*1024*1024) throw new Error('Choose a workbook under 2 MB or CSV under 1 MB.')
            const next = excel
                ? await (await import('../../../services/smartSquadWorkbook')).readSmartImportWorkbook(await file.arrayBuffer())
                : parseImportSheet(await file.text())
            useSheet(next,file.name)
        } catch (problem) {
            setError(problem instanceof Error ? problem.message : 'Could not read the CSV.')
        } finally {
            setBusy(false)
        }
    }

    function useSheet(next:ImportSheet,name:string) {
        setSheet(next)
        setFileName(name)
        setMapping(suggestImportMapping(next.headers))
        setTeamMapping({})
    }

    async function workbook(records: string[][] = []) {
        setBusy(true)
        setError('')
        try {
            const teamSchemes = await Promise.all(props.teams.map(async team => {
                const result=await supabase.rpc('team_player_identifier_scheme',{p_org:props.organisationId,p_team:team.id})
                return result.error?undefined:result.data?.label as string | undefined
            }))
            const identifiers=Array.from(new Set(teamSchemes.filter((label):label is string=>Boolean(label))))
            const buffer=await (await import('../../../services/smartSquadWorkbook')).createSmartImportWorkbook({
                organisation:props.organisationName,season:props.seasonName,teams:props.teams.map(team=>team.name),identifiers,
            },records)
            const url=URL.createObjectURL(new Blob([buffer as ArrayBuffer],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}))
            const link=document.createElement('a')
            link.href=url
            link.download=records.length?'tournamenthq-squad-draft.xlsx':'tournamenthq-squad-template.xlsx'
            link.click()
            setTimeout(()=>URL.revokeObjectURL(url),1000)
        } catch {
            setError('Could not generate the Excel workbook.')
        } finally {setBusy(false)}
    }

    async function validate() {
        if (!sheet || invalidMapping || busy) return
        const mapped = mapImportRows(sheet,mapping,props.teamId,props.teams,teamMapping,props.seasonName)
        const next = mapped.map(({row}) => row)
        setRows(next)
        setRequest(crypto.randomUUID())
        setAuthorised(false)
        setError('')
        setStep(2)
        if (mapped.some(item => item.issues.length)) {
            setFindings(mapped.map(({number,issues}) => ({number,issues})))
            return
        }
        setBusy(true)
        setFindings([])
        try {
            const {data,error:failure} = await supabase.rpc('preview_smart_squad_import',{
                p_org:props.organisationId,p_season:props.seasonId,p_rows:next,
            })
            if (failure || !Array.isArray(data) || data.length !== next.length) throw new Error('Validation unavailable')
            setFindings(data as Finding[])
        } catch {
            setError('Could not validate the batch. Check your team access and try again.')
        } finally {
            setBusy(false)
        }
    }

    async function commit() {
        if (busy || step !== 3 || !authorised || findings.some(finding=>finding.issues.length)) return
        setBusy(true)
        setError('')
        try {
            const {data,error:failure} = await supabase.rpc('commit_smart_squad_import',{
                p_org:props.organisationId,p_season:props.seasonId,p_request:request,p_rows:rows,p_confirm_guardians:authorised,
            })
            if (failure || !Number.isInteger(data) || data !== rows.length) throw new Error('Import unavailable')
            setCount(data)
            setStep(4)
            props.onImported()
        } catch {
            setError('The import could not be confirmed. Retry this review to check the same request, or cancel and review a fresh file.')
        } finally {
            setBusy(false)
        }
    }

    function downloadResults() {
        const lines=['Record,Result',...findings.map(finding=>finding.number+',Pending registration imported')]
        const url=URL.createObjectURL(new Blob([lines.join('\r\n')],{type:'text/csv;charset=utf-8'}))
        const link=document.createElement('a')
        link.href=url
        link.download='tournamenthq-import-reconciliation.csv'
        link.click()
        setTimeout(()=>URL.revokeObjectURL(url),1000)
    }

    function downloadTemplate() {
        const url = URL.createObjectURL(new Blob([smartImportTemplate],{type:'text/csv;charset=utf-8'}))
        const link = document.createElement('a')
        link.href = url
        link.download = 'tournamenthq-squad-import.csv'
        link.click()
        setTimeout(()=>URL.revokeObjectURL(url),1000)
    }

    return <Modal title="Smart Squad Import" onClose={() => { if (!busy) props.onClose() }}>
        <div className="space-y-5">
            <ol aria-label="Import progress" className="grid grid-cols-5 gap-2 text-xs sm:text-sm">
                {stages.map((label,index) => <li key={label} aria-current={index===step?'step':undefined}
                    className={'border-t-4 pt-2 ' + (index<=step?'border-[var(--thq-accent,currentColor)] font-semibold':'border-current/20')}>
                    {label}
                </li>)}
            </ol>
            {error && <p role="alert" className="rounded-xl border border-current/25 p-3">{error}</p>}
            {step===0 && maker && <SmartSquadDraft teams={props.teams} organisationId={props.organisationId} defaultTeam={props.teamId} season={props.seasonName} onWorkbook={workbook}
                onContinue={next=>{useSheet(next,'Online CSV draft');setMaker(false);setStep(1)}} onCancel={()=>setMaker(false)} />}
            {step===0 && !maker && <>
                <div className="rounded-xl border border-dashed border-current/30 p-6 text-center"
                    onDragOver={event=>event.preventDefault()}
                    onDrop={event=>{event.preventDefault();void upload(event.dataTransfer.files[0])}}>
                    <Upload aria-hidden className="mx-auto mb-3 size-6" />
                    <label className="block space-y-3"><span className="block font-semibold">Upload an existing Excel or CSV file</span>
                        <input type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy} onChange={event=>void upload(event.target.files?.[0])} />
                    </label>
                    {sheet && <p className="mt-3 break-all">{fileName} · {sheet.records.length} records</p>}
                </div>
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 rounded-xl border border-current/20 p-4 text-sm">
                    <dt>Organisation</dt><dd>{props.organisationName}</dd><dt>Season</dt><dd>{props.seasonName}</dd>
                    <dt>Teams</dt><dd>Use a CSV team column or the selected Squad team.</dd>
                </dl>
                <button type="button" className={button} disabled={busy} onClick={()=>void workbook()}>Download TournamentHQ Excel template</button>
                <button type="button" className={button} disabled={busy} onClick={()=>setMaker(true)}>Create CSV using Smart Import Assistant</button>
                <button type="button" className={button} onClick={downloadTemplate}><Download aria-hidden className="mr-2 inline size-4" />Download current CSV template</button>
            </>}
            {step===1 && sheet && <>
                <h3 className="font-semibold">Map spreadsheet columns</h3>
                <div className="grid gap-3 sm:grid-cols-2">
                    {sheet.headers.map((header,index)=><label key={index} className="grid min-w-0 gap-1 text-sm">
                        <span className="break-all">{header || 'Column ' + (index+1)}</span>
                        <select value={mapping[index]} onChange={event=>setMapping(previous=>previous.map((field,column)=>column===index?event.target.value as ImportField|'':field))}>
                            <option value="">Ignore this column</option>
                            {Object.entries(smartImportFields).map(([field,label])=><option key={field} value={field}>{label}</option>)}
                        </select>
                    </label>)}
                </div>
                {sheet.headers.some((header,index)=>!mapping[index]&&/health|medical|allerg|emergency|consent|declaration/i.test(header)) &&
                    <p className="rounded-xl border border-current/25 p-3 text-sm">Protected information and permissions in this file are excluded. Collect them through the authorised Registration process.</p>}
                {invalidMapping && <p>Map first name and age classification. Use each destination field once.</p>}
                {teamNames.map(name=><label key={name} className="grid gap-1 text-sm">
                    <span>Team: {name}</span>
                    <select value={teamMapping[name] ?? ''} onChange={event=>setTeamMapping({...teamMapping,[name]:event.target.value})}>
                        <option value="">Match by exact team name</option>
                        {props.teams.map(team=><option key={team.id} value={team.id}>{team.name}</option>)}
                    </select>
                </label>)}
            </>}
            {(step===2 || step===3) && <>
                <h3 className="font-semibold">{step===2?'Validation findings':'Review and confirm'}</h3>
                {busy && <p role="status">{step===2?'Checking club records…':'Recording the batch…'}</p>}
                <ul className="max-h-72 divide-y divide-current/15 overflow-auto rounded-xl border border-current/20 px-3">
                    {findings.map(item=><li key={item.number} className="py-2 text-sm">
                        <strong>CSV record {item.number}</strong>
                        <p>{item.issues.join(' ') || item.match || 'Ready for import'}</p>
                        {item.followUp && <p>{item.followUp}</p>}
                    </li>)}
                </ul>
                <p className="text-sm">Preview makes no changes. Imported memberships remain pending. Complete declarations, protected medical and emergency information, and communication permission through Registration.</p>
                {step===3 && <label className="flex items-start gap-2"><input type="checkbox" checked={authorised} disabled={busy}
                    onChange={event=>setAuthorised(event.target.checked)} />
                    I have checked the records and confirmed authority for any guardian relationships being linked.</label>}
            </>}
            {step===4 && <p role="status">{count} pending squad records imported. Complete each player’s outstanding registration requirements before treating them as registered.</p>}
            <div className="flex flex-wrap gap-3 border-t border-current/20 pt-4">
                {step!==4 && <button className={button} type="button" disabled={busy} onClick={props.onClose}>Cancel</button>}
                {step>0 && step<4 && <button className={button} type="button" disabled={busy} onClick={()=>setStep(step===3?2:step-1)}>Back</button>}
                {step===0 && !maker && <button className={button} type="button" disabled={!sheet || busy} onClick={()=>setStep(1)}>Continue to field mapping</button>}
                {step===1 && <button className={button} type="button" disabled={invalidMapping || busy} onClick={()=>void validate()}>Validate records</button>}
                {step===2 && <button className={button} type="button" disabled={busy || !findings.length || findings.some(item=>item.issues.length)} onClick={()=>setStep(3)}>Review validated records</button>}
                {step===3 && <button className={button} type="button" disabled={busy || !authorised} onClick={()=>void commit()}>Import reviewed players</button>}
                {step===4 && <button className={button} type="button" onClick={downloadResults}>Download reconciliation report</button>}
                {step===4 && <button className={button} type="button" onClick={props.onClose}>Done</button>}
            </div>
        </div>
    </Modal>
}
