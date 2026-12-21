import path from 'node:path'

function isLoopbackHost(host) {
    const normalized = String(host ?? '')
        .trim()
        .toLowerCase()
    return (
        normalized === '127.0.0.1' ||
        normalized === 'localhost' ||
        normalized === '::1'
    )
}

export function assertSafeLocalReset(config) {
    if (config.mode !== 'local') {
        throw new Error(
            `Refusing to reset database in mode "${config.mode}". db:reset is strictly limited to the local launcher database.`,
        )
    }
    if (!isLoopbackHost(config.pgHost)) {
        throw new Error(
            `Refusing to reset non-local Postgres host "${config.pgHost}". db:reset only resets the local launcher database.`,
        )
    }
    let parsedUrl
    try {
        parsedUrl = new URL(config.superuserDatabaseUrl)
    } catch {
        throw new Error(
            'Refusing to reset database: invalid superuserDatabaseUrl.',
        )
    }
    if (!isLoopbackHost(parsedUrl.hostname)) {
        throw new Error(
            `Refusing to reset remote database URL host "${parsedUrl.hostname}". Production and remote databases are protected.`,
        )
    }
    const resolvedHome = path.resolve(config.homeDir)
    const resolvedPgData = path.resolve(config.pgDataDir)
    if (resolvedHome === '/var/lib/memex') {
        throw new Error(
            'Refusing to reset /var/lib/memex. db:reset only resets the local development launcher database.',
        )
    }
    if (
        !resolvedPgData.startsWith(`${resolvedHome}${path.sep}`) ||
        resolvedPgData === resolvedHome
    ) {
        throw new Error(
            `Refusing to reset Postgres data dir "${resolvedPgData}" outside launcher home "${resolvedHome}".`,
        )
    }
}
