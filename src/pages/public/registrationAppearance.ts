import type { CSSProperties } from 'react'
import { resolveClubBranding } from '../../lib/clubBranding'
import { createOrganisationTheme, type OrganisationThemeSource } from '../../theme/organisationTheme'

export function registrationAppearance(context: { primaryColour?: string | null; theme?: OrganisationThemeSource }): CSSProperties {
    const theme = context.theme ? createOrganisationTheme(context.theme) : null
    const { accent, onAccent } = resolveClubBranding({ primaryColour: theme?.accent ?? context.primaryColour })
    return {
        '--registration-accent': accent,
        '--registration-action-text': onAccent,
    } as CSSProperties
}
