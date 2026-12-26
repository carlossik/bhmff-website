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
        [`--registration-${scheme}-page`]: context.theme?.background_colour ? theme?.background : undefined,
        [`--registration-${scheme}-card`]: context.theme?.surface_colour ? theme?.surface : undefined,
        [`--registration-${scheme}-ink`]: context.theme?.text_colour ? theme?.text : undefined,
        [`--registration-${scheme}-muted`]: context.theme?.background_colour ? theme?.mutedText : undefined,
        [`--registration-${scheme}-line`]: context.theme?.surface_colour ? theme?.border : undefined,
    } as CSSProperties
}
