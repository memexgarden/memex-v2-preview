import { errors } from './errors.mjs'

// Match the image renderer's limits per frame and across all animation frames.
const MAX_FRAME_PIXELS = 16_800_000
const MAX_TOTAL_PIXELS = 100_000_000

const imageFormats = new Map([
    ['image/jpeg', 'jpeg'],
    ['image/png', 'png'],
    ['image/gif', 'gif'],
    ['image/webp', 'webp'],
    ['image/avif', 'heif'],
])

async function isValidImage(bytes, format) {
    const { default: sharp } = await import('sharp')
    try {
        const image = sharp(bytes, {
            animated: true,
            failOn: 'warning',
            limitInputPixels: MAX_TOTAL_PIXELS,
        })
        const info = await image.metadata()
        const framePixels = info.width * (info.pageHeight ?? info.height)
        if (
            info.format !== format ||
            (format === 'heif' && info.compression !== 'av1') ||
            framePixels > MAX_FRAME_PIXELS ||
            framePixels * (info.pages ?? 1) > MAX_TOTAL_PIXELS
        ) {
            return false
        }
        // Metadata alone can succeed on an image with missing pixel data.
        await image.stats()
        return true
    } catch {
        return false
    }
}

async function isValidPdf(bytes) {
    // MuPDF also accepts other formats and can repair truncated documents.
    // Like PDF readers, allow other bytes around the markers in the first and
    // last 1024 bytes.
    const header = bytes.toString('latin1', 0, 1024)
    const tail = bytes.toString('latin1', Math.max(0, bytes.length - 1024))
    if (!/%PDF-(?:1\.[0-7]|2\.0)/.test(header) || !tail.includes('%%EOF')) {
        return false
    }
    const mupdf = await import('mupdf')
    let document
    try {
        document = mupdf.Document.openDocument(bytes, 'application/pdf')
        if (!document.isPDF() || document.countPages() < 1) return false
        const page = document.loadPage(0)
        page.destroy()
        return true
    } catch {
        return false
    } finally {
        document?.destroy()
    }
}

// Kind is derived from the verified object path. The sender's declaration must
// match a format allowed for that destination, and the decoder must agree.
export async function validateUpload(kind, { contentType, body }) {
    const type = contentType.split(';', 1)[0].trim().toLowerCase()
    const mime = type === 'image/jpg' ? 'image/jpeg' : type
    if (kind === 'pdf') {
        if (mime !== 'application/pdf' || !(await isValidPdf(body))) {
            throw errors.invalidRequest(
                'Invalid PDF or mismatched content type',
            )
        }
    } else {
        const format = imageFormats.get(mime)
        if (
            !format ||
            (mime === 'image/avif' && kind === 'image') ||
            !(await isValidImage(body, format))
        ) {
            throw errors.invalidRequest(
                'Invalid image or mismatched content type',
            )
        }
    }
    return mime
}
