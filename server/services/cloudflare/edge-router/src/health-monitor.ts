import {
    HEALTH_PROBE_TIMEOUT_MS,
    type HealthMonitorHttpServiceInterface,
} from './health-monitor-http-service'

export interface HealthMonitorEnv {
    AUTH_ORIGIN: string
    REST_ORIGIN: string
    ALWAYS_ON_FUNCTIONS_ORIGIN: string
    STORAGE_ORIGIN: string
    REALTIME_ORIGIN: string
    PUBLIC_HOST?: string
    MEMEX_PUBLIC_ORIGIN?: string
    PUBLIC_ORIGIN?: string
    HEALTH_ALERT_WEBHOOK_URL?: string
}

export type CoreServiceName =
    | 'auth'
    | 'rest'
    | 'functionsAlwaysOn'
    | 'storage'
    | 'realtime'

export interface CoreServiceHealthResult {
    service: CoreServiceName
    ok: boolean
    status: number | null
    latencyMs: number
    error?: string
}

export interface CoreServicesHealthReport {
    ok: boolean
    checkedAt: string
    services: Record<CoreServiceName, CoreServiceHealthResult>
}

interface ServiceProbeConfig {
    service: CoreServiceName
    origin: string
    path: string
    isHealthyStatus: (status: number) => boolean
}

const normalizeOrigin = (origin: string): string => origin.replace(/\/$/, '')

const isSuccessStatus = (status: number): boolean =>
    status >= 200 && status < 300

const isTimeoutError = (error: unknown): boolean => {
    if (typeof error === 'object' && error !== null && 'name' in error) {
        return error.name === 'TimeoutError' || error.name === 'AbortError'
    }
    return false
}

const resolveAlertHost = (env: HealthMonitorEnv): string => {
    const origin = env.MEMEX_PUBLIC_ORIGIN || env.PUBLIC_ORIGIN
    if (origin) {
        try {
            return new URL(origin).host
        } catch {
            // Fall through to PUBLIC_HOST
        }
    }
    return env.PUBLIC_HOST || 'memex-edge-router'
}

const parseHttpsWebhookUrl = (rawUrl: string | undefined): string | null => {
    const trimmed = rawUrl?.trim()
    if (!trimmed) {
        return null
    }
    try {
        const parsed = new URL(trimmed)
        if (parsed.protocol !== 'https:') {
            console.error(
                JSON.stringify({
                    event: 'edge_router.health_alert_webhook_invalid_protocol',
                    message:
                        'HEALTH_ALERT_WEBHOOK_URL must use https://; skipping alert delivery',
                }),
            )
            return null
        }
        return parsed.toString()
    } catch {
        console.error(
            JSON.stringify({
                event: 'edge_router.health_alert_webhook_invalid_url',
                message:
                    'HEALTH_ALERT_WEBHOOK_URL is not a valid URL; skipping alert delivery',
            }),
        )
        return null
    }
}

const probeService = async (
    config: ServiceProbeConfig,
    http: HealthMonitorHttpServiceInterface,
): Promise<CoreServiceHealthResult> => {
    const trimmedOrigin = config.origin?.trim()
    if (!trimmedOrigin) {
        return {
            service: config.service,
            ok: false,
            status: null,
            latencyMs: 0,
            error: 'Origin not configured',
        }
    }

    const startedAt = Date.now()
    const probeUrl = `${normalizeOrigin(trimmedOrigin)}${config.path}`

    try {
        const response = await http.probe(probeUrl)
        const latencyMs = Date.now() - startedAt
        await response.body?.cancel().catch(() => undefined)

        if (config.isHealthyStatus(response.status)) {
            return {
                service: config.service,
                ok: true,
                status: response.status,
                latencyMs,
            }
        }

        return {
            service: config.service,
            ok: false,
            status: response.status,
            latencyMs,
            error: `Unexpected HTTP ${response.status}`,
        }
    } catch (error) {
        const latencyMs = Date.now() - startedAt
        const message = isTimeoutError(error)
            ? `Timed out after ${HEALTH_PROBE_TIMEOUT_MS}ms`
            : error instanceof Error
              ? error.message
              : String(error)

        return {
            service: config.service,
            ok: false,
            status: null,
            latencyMs,
            error: message,
        }
    }
}

const sendHealthAlertWebhook = async (input: {
    webhookUrl: string
    host: string
    report: CoreServicesHealthReport
    failingServices: CoreServiceHealthResult[]
    http: HealthMonitorHttpServiceInterface
}): Promise<void> => {
    const { webhookUrl, host, report, failingServices, http } = input
    const failureSummary = failingServices
        .map((result) => {
            const detail =
                result.status !== null
                    ? `HTTP ${result.status}`
                    : result.error || 'unreachable'
            return `${result.service} (${detail}, ${result.latencyMs}ms)`
        })
        .join(', ')

    const summaryText = `[Memex Health Alert] ${host}: ${failingServices.length} core service(s) unhealthy — ${failureSummary}`

    const payload = {
        text: summaryText,
        content: summaryText,
        ok: false,
        checkedAt: report.checkedAt,
        host,
        failingServices,
        services: report.services,
    }

    try {
        const response = await http.sendAlert({
            url: webhookUrl,
            body: JSON.stringify(payload),
        })
        await response.body?.cancel().catch(() => undefined)
        if (!response.ok) {
            console.error(
                JSON.stringify({
                    event: 'edge_router.health_alert_webhook_http_error',
                    status: response.status,
                }),
            )
        }
    } catch (error) {
        console.error(
            JSON.stringify({
                event: 'edge_router.health_alert_webhook_failed',
                errorName: error instanceof Error ? error.name : 'UnknownError',
                timedOut: isTimeoutError(error),
            }),
        )
    }
}

export const checkCoreServicesHealth = async (
    env: HealthMonitorEnv,
    http: HealthMonitorHttpServiceInterface,
): Promise<CoreServicesHealthReport> => {
    const checkedAt = new Date().toISOString()
    const probes: ServiceProbeConfig[] = [
        {
            service: 'auth',
            origin: env.AUTH_ORIGIN,
            path: '/api/v1/auth/health',
            isHealthyStatus: isSuccessStatus,
        },
        {
            service: 'rest',
            origin: env.REST_ORIGIN,
            path: '/',
            isHealthyStatus: (status) => status < 500,
        },
        {
            service: 'functionsAlwaysOn',
            origin: env.ALWAYS_ON_FUNCTIONS_ORIGIN,
            path: '/ping',
            isHealthyStatus: isSuccessStatus,
        },
        {
            service: 'storage',
            origin: env.STORAGE_ORIGIN,
            path: '/healthz',
            isHealthyStatus: isSuccessStatus,
        },
        {
            service: 'realtime',
            origin: env.REALTIME_ORIGIN,
            path: '/healthz',
            isHealthyStatus: isSuccessStatus,
        },
    ]

    const results = await Promise.all(
        probes.map((probe) => probeService(probe, http)),
    )
    const services = Object.fromEntries(
        results.map((result) => [result.service, result]),
    ) as Record<CoreServiceName, CoreServiceHealthResult>

    const failingServices = results.filter((result) => !result.ok)
    const report: CoreServicesHealthReport = {
        ok: failingServices.length === 0,
        checkedAt,
        services,
    }

    if (!report.ok) {
        const host = resolveAlertHost(env)
        console.error(
            JSON.stringify({
                event: 'edge_router.core_services_health_unhealthy',
                checkedAt,
                host,
                failingServices,
                services,
            }),
        )

        const webhookUrl = parseHttpsWebhookUrl(env.HEALTH_ALERT_WEBHOOK_URL)
        if (webhookUrl) {
            await sendHealthAlertWebhook({
                webhookUrl,
                host,
                report,
                failingServices,
                http,
            })
        }
    }

    return report
}
