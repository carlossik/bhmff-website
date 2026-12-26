import type { CSSProperties } from 'react'
import { resolveClubBranding } from '../../lib/clubBranding'
import { createOrganisationTheme, type OrganisationThemeSource } from '../../theme/organisationTheme'

export function registrationAppearance(context: { primaryColour?: string | null; theme?: OrganisationThemeSource }): CSSProperties {
    const theme = context.theme ? createOrganisationTheme(context.theme) : null
    const { accent, onAccent } = resolveClubBranding({ primaryColour: theme?.accent ?? context.primaryColour })
    const scheme = theme?.isLight ? 'light' : 'dark'
    return {
        '--registration-accent': accent,
        '--registration-action-text': onAccent,
        [`--registration-${scheme}-page`]: theme?.background,
        [`--registration-${scheme}-card`]: theme?.surface,
        [`--registration-${scheme}-ink`]: theme?.text,
        [`--registration-${scheme}-muted`]: theme?.mutedText,
        [`--registration-${scheme}-line`]: theme?.border,
    } as CSSProperties
}
