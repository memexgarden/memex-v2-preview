import type {
  OAuthAuthorizationRequest,
  OAuthRelayServiceInterface,
} from "./types";

export class OAuthRelayService implements OAuthRelayServiceInterface {
  constructor(private readonly deps: { fetch: typeof globalThis.fetch }) {}

  lookupClient(params: {
    endpoint: string;
    clientId: string;
    redirectUri: string;
    signal?: AbortSignal;
  }): Promise<Response> {
    const url = new URL(params.endpoint);
    url.searchParams.set("client_id", params.clientId);
    url.searchParams.set("redirect_uri", params.redirectUri);
    return this.deps.fetch(url.toString(), {
      method: "GET",
      signal: params.signal,
    });
  }

  authorize(params: {
    endpoint: string;
    accessToken: string;
    authorizationRequest: OAuthAuthorizationRequest;
  }): Promise<Response> {
    return this.deps.fetch(params.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${params.accessToken}`,
      },
      body: JSON.stringify({
        authorizationRequest: params.authorizationRequest,
      }),
    });
  }
}
