export type SetupStepState = 'Complete' | 'In progress' | 'Next step' | 'Pending' | 'Action required'

export function setupStepStates(done: readonly boolean[], templateState?: 'In progress' | 'Action required'): SetupStepState[] {
    const first = done.findIndex(complete => !complete)
    const next = first === 3 && templateState === 'In progress'
        ? done.findIndex((complete, index) => index > 3 && !complete)
        : first
    return done.map((complete, index) => {
        if (complete) return 'Complete'
        if (index === 3 && templateState) return templateState
        return index === next ? 'Next step' : 'Pending'
    })
}
