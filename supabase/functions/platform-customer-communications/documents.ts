import { HttpError } from '../_shared/http.ts'

const maxEncoded = 7 * 1024 * 1024
const maxDocument = 5 * 1024 * 1024
const maxRequest = maxEncoded + 100000

export async function readJson(request: Request): Promise<Record<string, unknown>> {
    const reader = request.body?.getReader()
    if (!reader) throw new HttpError(400, 'Request body is required.')
    const decoder = new TextDecoder()
    let body = ''
    let size = 0
    for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.length
        if (size > maxRequest) {
            await reader.cancel()
            throw new HttpError(413, 'Attachments may total at most 5 MiB.')
        }
        body += decoder.decode(value, { stream: true })
    }
    try {
        const input = JSON.parse(body + decoder.decode())
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error()
        return input
    } catch {
        throw new HttpError(400, 'Invalid request body.')
    }
}

// Read ZIP directory metadata without decompressing untrusted data.
function isWordDocument(binary: string): boolean {
    const end = binary.lastIndexOf('PK\x05\x06')
    if (end < 0 || binary.length - end < 22) return false
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0))
    const view = new DataView(bytes.buffer)
    const count = view.getUint16(end + 10, true)
    let offset = view.getUint32(end + 16, true)
    if (count === 0 || count > 2000 || offset >= end ||
        binary.length !== end + 22 + view.getUint16(end + 20, true) ||
        view.getUint16(end + 4, true) !== 0 || view.getUint16(end + 6, true) !== 0 ||
        view.getUint16(end + 8, true) !== count ||
        view.getUint32(end + 12, true) !== end - offset) return false
    const directoryStart = offset
    const names = new Set<string>()
    let uncompressedSize = 0
    for (let entry = 0; entry < count; entry++) {
        if (offset + 46 > end || view.getUint32(offset, true) !== 0x02014b50) return false
        const nameSize = view.getUint16(offset + 28, true)
        const endOfName = offset + 46 + nameSize
        if (endOfName > end || (view.getUint16(offset + 8, true) & 1)) return false
        const filename = binary.slice(offset + 46, endOfName).toLowerCase()
        const localOffset = view.getUint32(offset + 42, true)
        if (localOffset + 30 > directoryStart || view.getUint32(localOffset, true) !== 0x04034b50 ||
            view.getUint16(localOffset + 6, true) !== view.getUint16(offset + 8, true) ||
            view.getUint16(localOffset + 8, true) !== view.getUint16(offset + 10, true) ||
            view.getUint16(localOffset + 26, true) !== nameSize ||
            localOffset + 30 + nameSize + view.getUint16(localOffset + 28, true) +
                view.getUint32(offset + 20, true) > directoryStart ||
            binary.slice(localOffset + 30, localOffset + 30 + nameSize).toLowerCase() !== filename) return false
        if (filename.includes('vbaproject') || filename.includes('activex') || filename.includes('embeddings/') ||
            filename.includes('\\') || filename.split('/').includes('..') || filename.startsWith('/') || names.has(filename)) return false
        names.add(filename)
        uncompressedSize += view.getUint32(offset + 24, true)
        if (uncompressedSize > 40 * 1024 * 1024) return false
        offset = endOfName + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true)
    }
    return offset === end && names.has('[content_types].xml') && names.has('word/document.xml')
}

export function validateDocuments(input: unknown) {
    if (!Array.isArray(input) || input.length > 5) throw new HttpError(400, 'Attach at most five documents.')
    let total = 0
    return input.map(item => {
        const { filename, content } = item ?? {}
        if (typeof filename !== 'string' || !/^[\p{L}\p{N} _().-]{1,120}$/u.test(filename) ||
            typeof content !== 'string' || content.length > maxEncoded ||
            !/^[A-Za-z0-9+/]+={0,2}$/.test(content) || content.length % 4 !== 0) {
            throw new HttpError(400, 'Invalid document attachment.')
        }
        const binary = atob(content)
        total += binary.length
        if (!binary.length || total > maxDocument) throw new HttpError(413, 'Attachments may total at most 5 MiB.')
        const lower = filename.toLowerCase()
        const valid = lower.endsWith('.pdf')
            ? /^%PDF-[12]\.\d/.test(binary) && /%%EOF\s*$/.test(binary.slice(-1024))
            : lower.endsWith('.docx') && isWordDocument(binary)
        if (!valid) throw new HttpError(400, 'Attach a valid PDF or Word (.docx) document.')
        return { filename, content }
    })
}
