import type { SearchRpcName, SearchServiceInterface } from "./types";

export class PostgrestSearchService implements SearchServiceInterface {
  constructor(private readonly deps: { fetch: typeof globalThis.fetch }) {}

  async executeSearchRpc(params: {
    apiUrl: string;
    rpcName: SearchRpcName;
    apiKey: string;
    authorizationHeader: string;
    payload: Record<string, unknown>;
    signal?: AbortSignal;
  }): Promise<unknown> {
    const response = await this.deps.fetch(
      `${params.apiUrl}/api/v1/rest/rpc/${params.rpcName}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "x-memex-key": params.apiKey,
          Authorization: params.authorizationHeader,
        },
        body: JSON.stringify(params.payload),
        signal: params.signal,
      },
    );
    const responseBody = await this.parseResponseBody(response);

    if (!response.ok) {
      throw (
        responseBody ?? {
          message: `${params.rpcName} RPC failed with status ${response.status}`,
        }
      );
    }

    return responseBody;
  }

  private async parseResponseBody(response: Response): Promise<unknown> {
    const responseText = await response.text();
    if (responseText.trim().length === 0) {
      return null;
    }

    try {
      return JSON.parse(responseText) as unknown;
    } catch {
      return { message: responseText };
    }
  }
}
