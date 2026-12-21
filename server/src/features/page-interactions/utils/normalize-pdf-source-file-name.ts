import { stripNullBytes } from './strip-null-bytes'

export function normalizePdfSourceFileName(fileName?: string): string | null {
    const trimmed = stripNullBytes(fileName ?? '').trim()
    if (!trimmed) {
        return null
    }

    const basename = trimmed.split(/[\\/]/).pop()?.trim()
    if (!basename || basename === '.' || basename === '..') {
        return null
    }

    return basename
}
