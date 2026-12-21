export class ImageRenderService {
    constructor({ url, token }) {
        this.url = url
        this.token = token
    }

    isConfigured() {
        return Boolean(this.url && this.token)
    }

    render(payload, signal) {
        return fetch(`${this.url}/image/render`, {
            method: 'POST',
            headers: {
                authorization: `Bearer ${this.token}`,
                'content-type': 'application/json',
            },
            body: JSON.stringify(payload),
            signal,
        })
    }
}
