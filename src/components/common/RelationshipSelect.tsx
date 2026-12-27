import { useId } from 'react'

const guardianRelationships = [
    ['mother', 'Mother'], ['father', 'Father'], ['parent', 'Parent'], ['legal guardian', 'Legal guardian'],
] as const
const emergencyRelationships = [
    ['sibling', 'Sibling'], ['grandparent', 'Grandparent'], ['relative', 'Other relative'], ['friend', 'Friend'],
    ['husband', 'Husband'], ['wife', 'Wife'], ['spouse', 'Spouse'], ['partner', 'Partner'],
] as const

export function RelationshipSelect({ value, onChange, fieldClassName, emergency = false, required = true,
    disabled, description, onDescriptionChange }: {
    value: string; onChange: (value: string) => void; fieldClassName: string
    emergency?: boolean; required?: boolean; disabled?: boolean
    description?: string; onDescriptionChange?: (description: string) => void
}) {
    const id = useId()
    const options = [...guardianRelationships, ...(emergency ? emergencyRelationships : []),
        ['other', emergency ? 'Other' : 'Other authorised adult'] as const]
    return <div className="space-y-2">
        <label className="block" htmlFor={id}>Relationship to player</label>
            <select id={id} className={fieldClassName} required={required} disabled={disabled} value={value}
                onChange={event => onChange(event.target.value)}>
                <option value="">Select relationship</option>
                {value && !options.some(([key]) => key === value) && <option value={value}>{value}</option>}
                {options.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
        {value === 'other' && onDescriptionChange && <label className="block">Relationship description
            <input className={fieldClassName} maxLength={80} disabled={disabled} value={description ?? ''}
                onChange={event => onDescriptionChange(event.target.value)} />
        </label>}
    </div>
}
