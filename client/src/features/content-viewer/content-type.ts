import { detectContentType } from '@/utils/page-interactions'

export function detectViewerContentType(url: string): string {
    const detected = detectContentType(url)
    if (detected === 'pdf') {
        return detected
    }

    try {
        const parsedUrl = new URL(url)
        const hostname = parsedUrl.hostname.toLowerCase()
        const pathname = parsedUrl.pathname.toLowerCase()

        // arXiv serves PDFs under `/pdf/<id>` without a `.pdf` suffix.
        if (hostname === 'arxiv.org' && pathname.startsWith('/pdf/')) {
            return 'pdf'
        }
    } catch {
        // Ignore parse failures and fall back to default detection.
    }

    return detected
}
