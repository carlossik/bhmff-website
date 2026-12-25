export type RegistrationCommunication = {
    organisationId: string
    linkId: string
    url: string
    club: string
    team: string
    season: string
    recipient: string | null
    correction?: { applicationId: string; whatsapp: string | null }
    channel: 'email' | 'whatsapp'
}
