import ExcelJS from 'exceljs'
import { smartImportFields, type ImportField, type ImportSheet } from './smartSquadImport'

export const smartImportVersion = 'THQ Squad Import 1'
const fields = Object.keys(smartImportFields) as ImportField[]
const fieldIndex = (field: ImportField) => fields.indexOf(field)+1

type TemplateSettings = { organisation: string; season: string; teams: string[]; identifiers: string[] }

export async function createSmartImportWorkbook(settings: TemplateSettings, records: string[][] = []) {
    const workbook = new ExcelJS.Workbook()
    workbook.creator = 'TournamentHQ'
    const start = workbook.addWorksheet('Start Here')
    start.addRows([
        [smartImportVersion],
        ['Club',settings.organisation],['Season',settings.season],
        ['Enter records on Players. Keep identifiers and telephone numbers as text.'],
        ['The club validates all records again before import. Imported records remain pending.'],
        ['Use an existing authorised guardian destination for a youth record. Complete signed declarations, medical details and permissions through Registration.'],
        ['Keep this workbook in authorised club storage.'],
    ])
    start.getColumn(1).width=105
    start.getColumn(2).width=36

    const players = workbook.addWorksheet('Players',{views:[{state:'frozen',ySplit:1}]})
    players.addRow([...fields,'player_key'])
    players.addRows(records)
    const example = workbook.addWorksheet('Example Players')
    example.addRow(fields)
    example.addRow(fields.map(field => ({ first_name:'Jamie',last_name:'Example',age:'minor',
        date_of_birth:'2012-05-01',team:settings.teams[0],guardian_email:'guardian@example.invalid',
        guardian_phone:'+447700900123',guardian_relationship:'parent' } as Partial<Record<ImportField,string>>)[field] ?? ''))
    for (const sheet of [players,example]) {
        fields.forEach((field,index) => {
            const column = sheet.getColumn(index+1)
            column.width = Math.max(16,Math.min(32,field.length+3))
            column.numFmt='@'
        })
        sheet.getRow(1).font={bold:true,color:{argb:'FFFFFFFF'}}
        sheet.getRow(1).fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF193728'}}
    }

    const guardians=workbook.addWorksheet('Guardians')
    guardians.addRow(['guardian_key','guardian_email','guardian_phone'])
    const links=workbook.addWorksheet('Relationships')
    links.addRow(['player_key','guardian_key','relationship'])
    const exampleGuardians=workbook.addWorksheet('Example Guardians')
    exampleGuardians.addRows([['guardian_key','guardian_email','guardian_phone'],['G001','guardian@example.invalid','+447700900123']])
    const exampleLinks=workbook.addWorksheet('Example Relationships')
    exampleLinks.addRows([['player_key','guardian_key','relationship'],['P001','G001','parent']])
    example.getCell(1,fields.length+1).value='player_key'
    example.getCell(2,fields.length+1).value='P001'
    for (const sheet of [guardians,links,exampleGuardians,exampleLinks]) {
        sheet.columns.forEach(column=>{column.width=28;column.numFmt='@'})
        sheet.getRow(1).font={bold:true}
    }
    start.addRow(['For multiple guardians, give a player a unique player_key. List existing guardian destinations on Guardians and join them on Relationships.'])
    start.addRow(['Use the same guardian_key on multiple relationship rows to reference the same existing guardian for siblings.'])

    const guide = workbook.addWorksheet('Field Guide')
    guide.addRow(['Field','Description','Requirement'])
    fields.forEach(field=>guide.addRow([field,smartImportFields[field],
        ['first_name','age'].includes(field)?'Required':field==='date_of_birth'?'Required for youth, veterans and age-restricted teams':
            field.startsWith('guardian_')?'Required for matching an existing youth guardian where applicable':'Optional']))
    guide.getColumn(1).width=26
    guide.getColumn(2).width=45
    guide.getColumn(3).width=64

    const lists = workbook.addWorksheet('Club Settings')
    lists.addRow(['Teams','Registration categories','Guardian relationships','Contact preferences','Identifier schemes','Season'])
    const options = [settings.teams,['minor','adult','veterans'],['mother','father','parent','legal guardian','other'],['none','email','whatsapp','phone'],settings.identifiers,[settings.season]]
    options.forEach((values,column)=>values.forEach((value,index)=>{lists.getCell(index+2,column+1).value=value}))
    lists.columns.forEach(column=>{column.width=30})
    const validations: { field: ImportField; list: string; values: string[]; allowBlank: boolean }[] = [
        {field:'team',list:'Teams',values:options[0],allowBlank:true},
        {field:'age',list:'AgeCategories',values:options[1],allowBlank:false},
        {field:'guardian_relationship',list:'GuardianRelationships',values:options[2],allowBlank:true},
        {field:'preference',list:'ContactPreference',values:options[3],allowBlank:true},
        {field:'season',list:'ClubSeason',values:options[5],allowBlank:true},
    ]
    for (const [index,entry] of validations.entries()) {
        if (!entry.values.length) continue
        const column=entry.field==='season'?'F':String.fromCharCode(65+index)
        workbook.definedNames.add("'Club Settings'!$"+column+'$2:$'+column+'$'+(entry.values.length+1),entry.list)
        for (let row=2;row<=501;row++) players.getCell(row,fieldIndex(entry.field)).dataValidation={
            type:'list',allowBlank:entry.allowBlank,formulae:[entry.list],showErrorMessage:true,error:'Select a value from the list.',
        }
    }
    return workbook.xlsx.writeBuffer()
}

function checkWorkbookContainer(bytes: ArrayBuffer) {
    if (bytes.byteLength<22 || bytes.byteLength>2*1024*1024) throw new Error('Choose an Excel workbook no larger than 2 MB.')
    const view = new DataView(bytes)
    let directory = bytes.byteLength-22
    while (directory>=Math.max(0,bytes.byteLength-65557) && view.getUint32(directory,true)!==0x06054b50) directory--
    if (directory<Math.max(0,bytes.byteLength-65557)) throw new Error('This file is not a supported Excel workbook.')
    const count=view.getUint16(directory+10,true)
    let cursor=view.getUint32(directory+16,true)
    let size=0
    if (count>100 || !count) throw new Error('Workbook contains too many files.')
    for (let index=0;index<count;index++) {
        if (cursor+46>directory || view.getUint32(cursor,true)!==0x02014b50) throw new Error('Workbook directory is invalid.')
        size+=view.getUint32(cursor+24,true)
        const length=view.getUint16(cursor+28,true)
        if (cursor+46+length>directory || size>12*1024*1024 || (view.getUint16(cursor+8,true)&1))
            throw new Error('Workbook contents exceed the supported limits.')
        const name=new TextDecoder().decode(new Uint8Array(bytes,cursor+46,length))
        if (/externalLinks|vbaProject|embeddings/i.test(name)) throw new Error('Remove workbook links, macros and embedded files before uploading.')
        cursor+=46+length+view.getUint16(cursor+30,true)+view.getUint16(cursor+32,true)
    }
}

export async function readSmartImportWorkbook(bytes: ArrayBuffer): Promise<ImportSheet> {
    checkWorkbookContainer(bytes)
    const workbook = new ExcelJS.Workbook()
    await workbook.xlsx.load(bytes)
    const version=workbook.getWorksheet('Start Here')?.getCell('A1').text
    if (version?.startsWith('THQ Squad Import ') && version!==smartImportVersion)
        throw new Error('This template version is outdated. Download a current template and transfer your records.')
    const players=workbook.getWorksheet('Players') ?? workbook.worksheets[0]
    if (!players || players.actualRowCount<2 || players.rowCount>501 || players.columnCount>100)
        throw new Error('Use a Players sheet with headers and 1 to 500 records.')
    const result:string[][]=[]
    for (let row=1;row<=players.rowCount;row++) {
        const values:string[]=[]
        for (let column=1;column<=players.columnCount;column++) {
            const cell=players.getCell(row,column)
            const value=cell.value
            if (cell.formula || (value!==null && typeof value==='object' && !(value instanceof Date)))
                throw new Error('Convert calculated or linked cells to plain values before uploading.')
            const header=players.getCell(1,column).text
            if (typeof value==='number' && /(^|_)(fan|external_identifier|phone|telephone|mobile)(_|$)/i.test(header.replace(/\s+/g,'_')))
                throw new Error('Store identifier and telephone columns as text so leading zeros can be retained.')
            values.push(value instanceof Date?value.toISOString().slice(0,10):cell.text)
        }
        if (values.some(value=>value.trim())) result.push(values)
    }
    const [headers,...records]=result
    if (!headers || !records.length) throw new Error('The Players sheet is empty.')
    function normaliseHeader(value:string) {
        const key=value.trim().toLowerCase().replace(/\s+/g,'_')
        const aliases:Record<string,string>={player_ref:'player_key',guardian_ref:'guardian_key',
            email:'guardian_email',phone:'guardian_phone'}
        return aliases[key]??key
    }
    function table(name:string, columns:string[]) {
        const sheet=workbook.getWorksheet(name)
        if (!sheet || sheet.actualRowCount<2) return []
        if (sheet.rowCount>2501 || sheet.columnCount>100) throw new Error(name+' exceeds supported limits.')
        const indices=columns.map(label=>{
            for (let index=1;index<=sheet.columnCount;index++) if (normaliseHeader(sheet.getCell(1,index).text)===label) return index
            throw new Error(name+' is missing '+label+'.')
        })
        const rows:string[][]=[]
        for (let row=2;row<=sheet.rowCount;row++) {
            const values=indices.map(index=>{
                const cell=sheet.getCell(row,index)
                if (cell.value!==null && typeof cell.value!=='string') throw new Error(name+' reference fields must be plain text.')
                return cell.text.trim()
            })
            if (values.some(Boolean)) rows.push(values)
        }
        return rows
    }
    const references=table('Relationships',['player_key','guardian_key','relationship'])
    const people=table('Guardians',['guardian_key','guardian_email','guardian_phone'])
    if (references.length || people.length) {
        const playerIndex=headers.findIndex(header=>normaliseHeader(header)==='player_key')
        let extraIndex=headers.indexOf('additional_guardians')
        if (playerIndex<0) throw new Error('Players requires player_key when Guardian references are used.')
        if (extraIndex<0) {
            extraIndex=headers.length
            headers.push('additional_guardians')
            records.forEach(record=>record.push(''))
        }
        const byGuardian=new Map<string,{email:string;phone:string}>()
        for (const [key,email,phone] of people) {
            if (!key || (!email && !phone) || byGuardian.has(key)) throw new Error('Each guardian reference needs a unique key and an existing destination.')
            byGuardian.set(key,{email,phone})
        }
        const byPlayer=new Map<string,string[]>()
        for (const record of records) {
            const key=record[playerIndex].trim()
            if (!key) continue
            if (byPlayer.has(key)) throw new Error('Player reference keys must be unique.')
            byPlayer.set(key,record)
        }
        const links=new Map<string,{email:string;phone:string;relationship:string}[]>()
        for (const [key,guardian,relationship] of references) {
            const person=byGuardian.get(guardian)
            if (!byPlayer.has(key) || !person || !relationship) throw new Error('Resolve unknown player, guardian or relationship references.')
            const matches=links.get(key)??[]
            matches.push({...person,relationship})
            links.set(key,matches)
        }
        for (const [key,matches] of links) {
            const record=byPlayer.get(key)!
            if (record[extraIndex]) throw new Error('Use either the Relationships sheet or additional guardian data on Players.')
            record[extraIndex]=JSON.stringify(matches)
        }
    }
    return {headers,records}
}
