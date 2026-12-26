export type ArchivedSentEmail = { sender: string; subject: string; text: string | null; html: string | null }

export async function retrieveArchivedSentEmail(
    apiKey: string, providerId: string, recipient: string, subject: string, transport = fetch,
): Promise<ArchivedSentEmail | null> {
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(providerId) || !recipient || !subject) return null
    try {
        const response = await transport('https://api.resend.com/emails/' + encodeURIComponent(providerId), {
            method: 'GET', redirect: 'error', signal: AbortSignal.timeout(6000),
            headers: { Authorization: 'Bearer ' + apiKey, Accept: 'application/json' },
        })
        if (!response.ok) return null
        const data = await response.json()
        if (data?.id !== providerId || data.subject !== subject || !Array.isArray(data.to) || data.to.length !== 1 ||
            typeof data.to[0] !== 'string' || data.to[0].trim().toLowerCase() !== recipient.trim().toLowerCase() ||
            (data.cc != null && (!Array.isArray(data.cc) || data.cc.length !== 0)) ||
            (data.bcc != null && (!Array.isArray(data.bcc) || data.bcc.length !== 0)) || typeof data.from !== 'string') return null
        const text = typeof data.text === 'string' && data.text.length <= 200_000 ? data.text : null
        const html = typeof data.html === 'string' && data.html.length <= 400_000 ? data.html : null
        if (!text && !html) return null
        return { sender: data.from, subject: data.subject, text, html }
    } catch {
        return null
    }
}
