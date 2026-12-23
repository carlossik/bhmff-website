export const sexOptions = [
    ['male','Male'], ['female','Female'], ['prefer_not_to_say','Prefer not to say'],
] as const

export const eligibilityCategories = {
    boys:'Boys', girls:'Girls', men:'Men', women:'Women', mixed_open:'Mixed / Open', other:'Other / competition-defined',
}

export function eligibilityLabel(value: string | null | undefined) {
    return eligibilityCategories[value as keyof typeof eligibilityCategories] ?? 'Not configured'
}

export function ParticipantSexField({ value, onChange, disabled }: {
    value: string; onChange: (value: string) => void; disabled?: boolean
}) {
    return <fieldset disabled={disabled} className="space-y-2">
        <legend className="font-semibold">Sex</legend>
        <p className="text-sm">Used for club administration and competition eligibility where relevant.</p>
        <div className="flex flex-wrap gap-x-5 gap-y-1">
            {sexOptions.map(([option,label])=><label key={option} className="inline-flex min-h-11 items-center gap-2">
                <input type="radio" name="participant-sex" value={option} checked={value===option} onChange={()=>onChange(option)} required />
                {label}
            </label>)}
        </div>
    </fieldset>
}
