// Same bytes in one club retain one storage key and one expense creation key on retry.
export async function receiptIdentity(org: string, file: Blob) {
    const bytes = await new Blob([org, file]).arrayBuffer()
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
        byte => byte.toString(16).padStart(2, '0')).join('')
    return {
        path: org + '/receipt-' + hash,
        expenseId: [hash.slice(0,8),hash.slice(8,12),hash.slice(12,16),hash.slice(16,20),hash.slice(20,32)].join('-'),
    }
}

export const receiptLimit = 10 * 1024 * 1024

export async function supportedReceipt(file: Blob) {
    if (!file.size || file.size > receiptLimit) return false
    const header = new Uint8Array(await file.slice(0, 24).arrayBuffer())
    const magic = String.fromCharCode(...header)
    switch (file.type.split(';')[0]) {
        case 'application/pdf': return magic.startsWith('%PDF-')
        case 'image/jpeg': return magic.startsWith('\xff\xd8\xff')
        case 'image/png': return magic.startsWith('\x89PNG\r\n\x1a\n')
        case 'image/webp': return magic.startsWith('RIFF') && magic.slice(8,12) === 'WEBP'
        case 'image/heic':
        case 'image/heif': return /^ftyp(heic|heix|hevc|hevx|mif1|msf1)/.test(magic.slice(4))
        default: return false
    }
}
