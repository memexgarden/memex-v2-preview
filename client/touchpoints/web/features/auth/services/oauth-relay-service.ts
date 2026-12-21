export type OAuthAuthorizationRequest = {
    client_id: string
    redirect_uri: string
    response_type: 'code'
    state?: string
    scope?: string
    code_challenge: string
    code_challenge_method: 'S256'
    resource?: string
}

export interface OAuthRelayServiceInterface {
    lookupClient(params: {
        endpoint: string
        clientId: string
        redirectUri: string
        signal?: AbortSignal
    }): Promise<Response>
    authorize(params: {
        endpoint: string
        accessToken: string
        authorizationRequest: OAuthAuthorizationRequest
    }): Promise<Response>
}

export class OAuthRelayService implements OAuthRelayServiceInterface {
    constructor(private readonly fetch: typeof globalThis.fetch) {}

    lookupClient(params: {
        endpoint: string
        clientId: string
        redirectUri: string
        signal?: AbortSignal
    }): Promise<Response> {
        const url = new URL(params.endpoint)
        url.searchParams.set('client_id', params.clientId)
        url.searchParams.set('redirect_uri', params.redirectUri)
        return this.fetch(url.toString(), {
            method: 'GET',
            signal: params.signal,
        })
    }

    authorize(params: {
        endpoint: string
        accessToken: string
        authorizationRequest: OAuthAuthorizationRequest
    }): Promise<Response> {
        return this.fetch(params.endpoint, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${params.accessToken}`,
            },
            body: JSON.stringify({
                authorizationRequest: params.authorizationRequest,
            }),
        })
    }
}
