import { Effect } from "effect";
import type { SearchRpcParams, SearchServiceInterface } from "./types";

export class PostgrestSearchService implements SearchServiceInterface {
  constructor(private readonly deps: { fetch: typeof globalThis.fetch }) {}

  executeSearchRpc(params: SearchRpcParams): Effect.Effect<unknown, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { response, responseBody } = yield* Effect.tryPromise({
        // The signal must cover the body too, because the headers arrive first.
        try: async (signal) => {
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
              signal,
            },
          );
          return {
            response,
            responseBody: await this.parseResponseBody(response),
          };
        },
        catch: (error) => error,
      });

      if (!response.ok) {
        return yield* Effect.fail(
          responseBody ?? {
            message: `${params.rpcName} RPC failed with status ${response.status}`,
          },
        );
      }

      return responseBody;
    });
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
