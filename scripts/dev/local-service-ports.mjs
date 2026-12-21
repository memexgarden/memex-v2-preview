import process from 'node:process'
import { URL } from 'node:url'

const DEFAULT_PORTS = Object.freeze({
    web: 3002,
    api: 54321,
    db: 54322,
    gateway: 8787,
    backgroundWorkers: 8082,
    metro: 8081,
    providerRuntime: 18084,
    testService: 4781,
    openHands: 8000,
    appium: 4723,
    iosExportBridge: 4721,
})

const DEFAULT_UI_E2E_PORT_OFFSET = 2000
const FETCH_BLOCKED_PORTS = new Set([10080])

const ENV_KEYS = Object.freeze({
    web: 'UI_E2E_WEB_PORT',
    api: 'UI_E2E_API_PORT',
    db: 'UI_E2E_DB_PORT',
    gateway: 'UI_E2E_GATEWAY_PORT',
    backgroundWorkers: 'UI_E2E_BACKGROUND_WORKERS_PORT',
    metro: 'UI_E2E_METRO_PORT',
    providerRuntime: 'UI_E2E_PROVIDER_RUNTIME_PORT',
    testService: 'UI_E2E_TEST_SERVICE_PORT',
    openHands: 'UI_E2E_OPENHANDS_PORT',
    appium: 'UI_E2E_APPIUM_PORT',
    iosExportBridge: 'UI_E2E_IOS_EXPORT_BRIDGE_PORT',
})

function parsePort(value, label) {
    const port = Number(value)
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(`${label} must be a valid TCP port, received ${value}`)
    }
    return port
}

export function resolveLocalServicePorts(environment = process.env) {
    const rawOffset =
        environment.UI_E2E_PORT_OFFSET?.trim() ||
        String(DEFAULT_UI_E2E_PORT_OFFSET)
    const offset = Number(rawOffset)
    if (!Number.isInteger(offset) || offset < 1 || offset > 10000) {
        throw new Error(
            `UI_E2E_PORT_OFFSET must be an integer from 1 to 10000 so tests cannot bind development ports; received ${rawOffset}`,
        )
    }

    const entries = Object.entries(DEFAULT_PORTS).map(([name, defaultPort]) => {
        const envKey = ENV_KEYS[name]
        const explicit = environment[envKey]?.trim()
        return [name, parsePort(explicit || defaultPort + offset, envKey)]
    })
    const ports = Object.fromEntries(entries)
    const duplicates = new Map()
    for (const [name, port] of entries) {
        const owners = duplicates.get(port) || []
        owners.push(name)
        duplicates.set(port, owners)
    }
    const collisions = [...duplicates.entries()].filter(
        ([, owners]) => owners.length > 1,
    )
    if (collisions.length > 0) {
        throw new Error(
            `UI E2E port map contains collisions: ${collisions
                .map(([port, owners]) => `${port} (${owners.join(', ')})`)
                .join('; ')}`,
        )
    }
    const developmentPorts = new Set(Object.values(DEFAULT_PORTS))
    const developmentBindings = entries.filter(([, port]) =>
        developmentPorts.has(port),
    )
    if (developmentBindings.length > 0) {
        throw new Error(
            `UI E2E services may not bind development ports: ${developmentBindings
                .map(([name, port]) => `${name}=${port}`)
                .join(', ')}`,
        )
    }
    const blockedBindings = entries.filter(([, port]) =>
        FETCH_BLOCKED_PORTS.has(port),
    )
    if (blockedBindings.length > 0) {
        throw new Error(
            `UI E2E service health URLs may not use Fetch-blocked ports: ${blockedBindings
                .map(([name, port]) => `${name}=${port}`)
                .join(', ')}`,
        )
    }

    return Object.freeze({ ...ports, mediaTranscription: ports.backgroundWorkers })
}

export function localServiceUrls(environment = process.env) {
    const ports = resolveLocalServicePorts(environment)
    const loopback = '127.0.0.1'
    const webOrigin =
        environment.UI_E2E_WEB_ORIGIN?.trim() ||
        `http://${loopback}:${ports.web}`
    const webUrl = new URL(webOrigin)
    if (!['127.0.0.1', 'localhost', '::1'].includes(webUrl.hostname)) {
        throw new Error(
            `UI_E2E_WEB_ORIGIN must use a loopback host; received ${webOrigin}`,
        )
    }
    if (Number(webUrl.port) !== ports.web) {
        throw new Error(
            `UI_E2E_WEB_ORIGIN must use the isolated web port ${ports.web}; received ${webOrigin}`,
        )
    }
    return Object.freeze({
        webOrigin: webUrl.origin,
        apiUrl: `http://${loopback}:${ports.api}`,
        databaseUrl: `postgresql://postgres:postgres@${loopback}:${ports.db}/postgres`,
        gatewayUrl: `http://${loopback}:${ports.gateway}`,
        backgroundWorkersUrl: `http://${loopback}:${ports.backgroundWorkers}`,
        mediaTranscriptionUrl: `http://${loopback}:${ports.mediaTranscription}`,
        providerRuntimeUrl: `http://${loopback}:${ports.providerRuntime}`,
        testServiceUrl: `http://${loopback}:${ports.testService}`,
        openHandsUrl: `http://${loopback}:${ports.openHands}`,
    })
}

export const DEFAULT_LOCAL_SERVICE_PORTS = Object.freeze({
    ...DEFAULT_PORTS,
    mediaTranscription: DEFAULT_PORTS.backgroundWorkers,
})
export { DEFAULT_UI_E2E_PORT_OFFSET }
