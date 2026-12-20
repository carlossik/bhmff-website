const prefix = 'thq-rsvp:v1:'
const responses = { yes: "I'm In", no: "I'm Out", maybe: 'Maybe' } as const
type Response = keyof typeof responses

export function calendarReplyButtons(token: string) {
    if (!/^[0-9a-f]{64}$/.test(token)) throw new Error('Invalid RSVP token.')
    return (Object.keys(responses) as Response[]).map((response, index) => ({
        type: 'button', sub_type: 'quick_reply', index: String(index),
        parameters: [{ type: 'payload', payload: prefix + response + ':' + token }],
    }))
}

export function readCalendarReply(message: { type?: unknown; button?: { payload?: unknown }; interactive?: { type?: unknown; button_reply?: { id?: unknown } } }) {
    const payload = message.type === 'button' ? message.button?.payload
        : message.type === 'interactive' && message.interactive?.type === 'button_reply' ? message.interactive.button_reply?.id : null
    if (typeof payload !== 'string') return null
    const match = /^thq-rsvp:v1:(yes|no|maybe):([0-9a-f]{64})$/.exec(payload)
    return match ? { response: match[1] as Response, token: match[2], label: responses[match[1] as Response] } : null
}
