import { parseTelephone, isInternationalTelephone } from '../lib/telephone'

export const smartImportFields = {
    first_name: 'Player first name',
    last_name: 'Player surname',
    date_of_birth: 'Date of birth (YYYY-MM-DD)',
    age: 'Registration category',
    season: 'Season',
    team: 'Team',
    external_identifier: 'External player identifier (such as FA FAN)',
    email: 'Player email',
    phone: 'Player telephone (international)',
    preference: 'Contact preference',
    guardian_contact_id: 'Existing guardian reference',
    guardian_email: 'Existing guardian email',
    guardian_phone: 'Existing guardian telephone (international)',
    guardian_relationship: 'Guardian relationship',
    additional_guardians: 'Additional guardian reference data',
    squad_number: 'Squad number',
    position: 'Position',
} as const

export type ImportField = keyof typeof smartImportFields
export type ImportMapping = (ImportField | '')[]
export type SmartImportRow = Record<ImportField, string> & { team_id: string }
export type ImportSheet = { headers: string[]; records: string[][] }
const fieldKeys = Object.keys(smartImportFields) as ImportField[]
const aliases: Record<string, ImportField> = {
    firstname:'first_name', givenname:'first_name', lastname:'last_name', surname:'last_name',
    dob:'date_of_birth', fan:'external_identifier', fa_fan:'external_identifier', fan_number:'external_identifier', category:'age',
    age_group:'team', parent_email:'guardian_email', parent_mobile:'guardian_phone',
    mobile:'phone', contact_preference:'preference',
}

export function parseImportSheet(source: string): ImportSheet {
    const rows: string[][] = []
    let row: string[] = []
    let cell = ''
    let quoted = false
    let closed = false
    const input = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
    for (let index=0; index<input.length; index++) {
        const character = input[index]
        if (quoted) {
            if (character !== '"') cell += character
            else if (input[index+1] === '"') { cell += '"'; index++ }
            else { quoted = false; closed = true }
        } else if (character === ',' || character === '\n') {
            row.push(cell)
            cell = ''
            closed = false
            if (character === '\n') {
                if (row.some(value => value.trim())) rows.push(row)
                row = []
            }
        } else if (character === '"' && !cell && !closed) quoted = true
        else if (closed || character === '"') throw new Error('Check misplaced quotation marks in the CSV.')
        else cell += character
    }
    if (quoted) throw new Error('The CSV contains an unclosed quoted field.')
    if (cell || row.length) {
        row.push(cell)
        if (row.some(value => value.trim())) rows.push(row)
    }
    const [headers, ...records] = rows
    if (!headers || !records.length || records.length > 500 || headers.length > 100)
        throw new Error('Choose a CSV containing headers and 1 to 500 records, with up to 100 columns.')
    if (records.some(record => record.length !== headers.length))
        throw new Error('Every CSV record must have the same number of columns as the header.')
    return { headers, records }
}

export function suggestImportMapping(headers: string[]): ImportMapping {
    const used = new Set<ImportField>()
    return headers.map(header => {
        const key = header.trim().toLowerCase().replace(/\s+/g,'_')
        const field = fieldKeys.find(candidate => candidate === key) ?? aliases[key]
        if (!field || used.has(field)) return ''
        used.add(field)
        return field
    })
}

export function mapImportRows(sheet: ImportSheet, mapping: ImportMapping, defaultTeamId: string,
    teams: { id: string; name: string }[], teamMapping: Record<string,string>, seasonName: string) {
    return sheet.records.map((record,index) => {
        const fields = Object.fromEntries(fieldKeys.map(field => [field,''])) as Record<ImportField,string>
        mapping.forEach((field,column) => { if (field) fields[field] = record[column].trim().replace(/^'(?=[=+\-@])/,'') })
        if (/^(youth|junior)$/i.test(fields.age)) fields.age='minor'
        if (/^(veteran|veterans|vets|senior|adult)$/i.test(fields.age)) fields.age='adult'
        const matchingTeams = teams.filter(team => team.name.trim().toLowerCase() === fields.team.toLowerCase())
        const team_id = fields.team
            ? teamMapping[fields.team] ?? (matchingTeams.length === 1 ? matchingTeams[0].id : '')
            : defaultTeamId
        const issues: string[] = []
        if (fields.season && fields.season.trim().toLowerCase() !== seasonName.trim().toLowerCase()) issues.push('This record is for a different season.')
        if (!fields.first_name) issues.push('Enter a player first name.')
        if (!['minor','adult'].includes(fields.age)) issues.push('Choose minor or adult.')
        if (!team_id) issues.push('Map this team to an authorised destination.')
        if (fields.age === 'minor' && !fields.date_of_birth) issues.push('Youth date of birth is required.')
        if (fields.date_of_birth && !/^\d{4}-\d{2}-\d{2}$/.test(fields.date_of_birth)) issues.push('Use YYYY-MM-DD for date of birth.')
        for (const field of ['phone','guardian_phone'] as const) {
            if (!fields[field]) continue
            const parsed = isInternationalTelephone(fields[field]) && parseTelephone(fields[field])
            if (parsed) fields[field] = parsed.number
            else issues.push('Enter a valid international ' + smartImportFields[field].toLowerCase() + '.')
        }
        return { row: { ...fields, team_id }, number: index+2, issues }
    })
}

export const smartImportTemplate = fieldKeys.join(',') + '\r\n'
