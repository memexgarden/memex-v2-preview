export class StorageQuotaService {
    constructor({ url, token }) {
        this.url = url
        this.token = token
    }

    async request(payload) {
        if (!this.url || !this.token) {
            throw new Error('Storage quota service is not configured')
        }
        const response = await fetch(`${this.url}/internal/storage-quota`, {
            method: 'POST',
            headers: {
                authorization: `Bearer ${this.token}`,
                'content-type': 'application/json',
            },
            body: JSON.stringify(payload),
            redirect: 'error',
            signal: AbortSignal.timeout(30_000),
        })
        if (!response.ok) {
            await response.body?.cancel()
            throw new Error(
                `Storage quota service failed (HTTP ${response.status})`,
            )
        }
        return response.json()
    }
}
