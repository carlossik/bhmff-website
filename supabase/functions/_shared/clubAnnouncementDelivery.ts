export function clubAnnouncementDeliveryKey(input: {
    club: boolean
    sourceType: string | null
    sourceId: string | null
    channel: string
    target: string
    subject: string | null
    body: string
}): string | null {
    if (!input.club || input.sourceType !== 'club_announcement' || input.sourceId || input.channel !== 'email') return null
    return JSON.stringify([input.target.trim().toLowerCase(), input.subject, input.body])
}
