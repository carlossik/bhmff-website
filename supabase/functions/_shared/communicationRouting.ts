export type DeliveryChannel = 'email' | 'whatsapp'
export type DeliveryMode = 'automatic' | 'preferred' | 'email' | 'whatsapp' | 'both'

export function selectDeliveryChannels(
    mode: DeliveryMode,
    eligibility: Readonly<Record<DeliveryChannel, boolean>>,
    preference?: DeliveryChannel | null,
): DeliveryChannel[] {
    const available = (['email', 'whatsapp'] as const).filter(channel => eligibility[channel])
    switch (mode) {
        case 'email':
        case 'whatsapp':
            return available.filter(channel => channel === mode)
        case 'both':
            return available
        case 'preferred':
            return preference && eligibility[preference] ? [preference] : []
        case 'automatic':
            return preference && eligibility[preference] ? [preference] : available.slice(0, 1)
    }
}
