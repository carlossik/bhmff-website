import { metaVersion } from '../clubWhatsApp.ts'

const limit = 1024 * 1024
const types = {
    'image/jpeg': { kind: 'image', extension: 'jpg', signature: [255, 216, 255] },
    'image/png': { kind: 'image', extension: 'png', signature: [137, 80, 78, 71, 13, 10, 26, 10] },
    'application/pdf': { kind: 'document', extension: 'pdf', signature: [37, 80, 68, 70, 45] },
} as const
type Mime = keyof typeof types

export function parseReplyAttachment(input: unknown) {
    if (typeof input !== 'object' || input === null) return null
    const { mime, data } = input as Record<string, unknown>
    if (typeof mime !== 'string' || !Object.hasOwn(types, mime) || typeof data !== 'string' ||
        !data || data.length > Math.ceil(limit / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return null
    let bytes: Uint8Array<ArrayBuffer>
    try { bytes = Uint8Array.from(atob(data), byte => byte.charCodeAt(0)) } catch { return null }
    const format = types[mime as Mime]
    if (bytes.length > limit || !format.signature.every((byte, index) => byte === bytes[index])) return null
    return { mime, bytes, kind: format.kind, filename: 'attachment.' + format.extension }
}

export async function uploadReplyAttachment(phoneId: string, token: string, attachment: NonNullable<ReturnType<typeof parseReplyAttachment>>) {
    const form = new FormData()
    form.set('messaging_product', 'whatsapp')
    form.set('file', new Blob([attachment.bytes], { type: attachment.mime }), attachment.filename)
    try {
        const response = await fetch(`https://graph.facebook.com/${metaVersion()}/${encodeURIComponent(phoneId)}/media`, {
            method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form,
            signal: AbortSignal.timeout(15000), redirect: 'error',
        })
        if (response.ok) {
            const data = await response.json()
            if (typeof data.id === 'string' && /^[0-9]{1,32}$/.test(data.id)) return data.id
        }
    } catch {
        // Transport errors can contain provider details.
    }
    throw new Error('WhatsApp did not accept the attachment upload.')
}
