export const formatSecondsToHHMMSS = (seconds: number): string => {
    const s = Math.floor(seconds)
    if (s < 60) {
        return `00:${s.toString().padStart(2, '0')}`
    }
    if (s < 3600) {
        const m = Math.floor(s / 60)
        const remS = s % 60
        return `${m.toString().padStart(2, '0')}:${remS.toString().padStart(2, '0')}`
    }
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    const remS = s % 60
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${remS.toString().padStart(2, '0')}`
}

export const parseTimestamp = (ts: string): number => {
    const parts = ts.split(':').map(Number)
    if (parts.length === 2) {
        return parts[0] * 60 + parts[1]
    } else if (parts.length === 3) {
        return parts[0] * 3600 + parts[1] * 60 + parts[2]
    }
    return 0
}
