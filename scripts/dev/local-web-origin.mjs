export const DEFAULT_MEMEX_WEB_PORT = '3002'

export function resolveMemexWebPort(environment = process.env) {
    const value = environment.MEMEX_WEB_PORT?.trim() || DEFAULT_MEMEX_WEB_PORT
    const port = Number(value)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(
            `MEMEX_WEB_PORT must be a valid TCP port, received ${value}`,
        )
    }
    return String(port)
}

export function resolveMemexWebAppOrigin(environment = process.env) {
    const configuredOrigin =
        environment.MEMEX_WEB_APP_ORIGIN?.trim() ||
        environment.VITE_MEMEX_WEB_APP_ORIGIN?.trim()
    if (configuredOrigin) {
        const url = new URL(configuredOrigin)
        if (
            !['http:', 'https:'].includes(url.protocol) ||
            url.username ||
            url.password ||
            (url.pathname !== '/' && url.pathname !== '') ||
            url.search ||
            url.hash
        ) {
            throw new Error(
                'MEMEX_WEB_APP_ORIGIN must be an HTTP(S) origin without path, credentials, query, or fragment',
            )
        }
        return url.origin
    }

    return `http://localhost:${resolveMemexWebPort(environment)}`
}
