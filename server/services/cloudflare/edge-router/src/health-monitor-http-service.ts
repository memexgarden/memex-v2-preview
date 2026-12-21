export interface HealthMonitorHttpServiceInterface {
    probe(url: string): Promise<Response>
    sendAlert(input: { url: string; body: string }): Promise<Response>
}

export const HEALTH_PROBE_TIMEOUT_MS = 5_000
const HEALTH_ALERT_WEBHOOK_TIMEOUT_MS = 5_000

export class HealthMonitorHttpService implements HealthMonitorHttpServiceInterface {
    probe(url: string): Promise<Response> {
        return fetch(url, {
            method: 'GET',
            redirect: 'manual',
            signal: AbortSignal.timeout(HEALTH_PROBE_TIMEOUT_MS),
        })
    }

    sendAlert(input: { url: string; body: string }): Promise<Response> {
        return fetch(input.url, {
            method: 'POST',
            headers: {
                'content-type': 'application/json; charset=utf-8',
            },
            body: input.body,
            signal: AbortSignal.timeout(HEALTH_ALERT_WEBHOOK_TIMEOUT_MS),
        })
    }
}
