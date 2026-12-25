export type ManagedRegistrationLink = {
    id: string; club: string; crest?: string | null; primary_colour?: string | null; team: string; season: string; created_at: string; expires_at: string
    revoked_at: string | null; used_at: string | null; individual: boolean; recipient: string | null; distributable: boolean
}
