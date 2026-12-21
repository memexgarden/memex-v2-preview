export function formatSyncTooltip(params: {
    lastSyncAt?: string | null
    syncsPerDay: number
}): {
    title: string
    lastSync: string
} {
    return {
        title: `Syncs ${formatSyncFrequency(params.syncsPerDay)}`,
        lastSync: `Last sync: ${formatLastSyncAt(params.lastSyncAt)}`,
    }
}

function formatSyncFrequency(syncsPerDay: number): string {
    if (syncsPerDay >= 24) {
        return 'every 1h'
    }
    if (syncsPerDay === 1) {
        return 'every day'
    }
    const hours = Math.max(1, Math.round(24 / Math.max(1, syncsPerDay)))
    return `every ${hours}h`
}

function formatLastSyncAt(lastSyncAt?: string | null): string {
    if (!lastSyncAt) {
        return 'Never'
    }

    const parsed = new Date(lastSyncAt)
    if (Number.isNaN(parsed.getTime())) {
        return lastSyncAt
    }

    return parsed.toLocaleString()
}
