export type RegistrationCommunication = {
    organisationId: string
    linkId: string
    url: string
    club: string
    team: string
    season: string
    recipient: string | null
    channel: 'email' | 'whatsapp'
}
