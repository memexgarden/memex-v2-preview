import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import { MemexAuthClientService } from "@/features/auth/services/memex-auth-client-service";
import type { ErrorHandlingServiceInterface } from "@/features/error-handling/services/types";
import { createDatabaseClient } from "@/features/core/live/setup/modular-database-client";
import { CloudFunctionsService, type Deps } from "../cloud-functions-service";

export const HOSTED_URL = "https://memex.example";
export const LOCAL_URL = "http://127.0.0.1:54321";
export const PUBLISHABLE_KEY = "publishable-key";
const STORAGE_KEY = "session";

export type Reply = (request: Request) => Response | Promise<Response>;

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

/** A streamed response that sends one chunk for each read. */
export function streamOf(chunks: string[], failure?: Error): Reply {
  const encoder = new TextEncoder();
  let index = 0;
  return () =>
    new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          const chunk = chunks[index++];
          if (chunk !== undefined) controller.enqueue(encoder.encode(chunk));
          else if (failure) controller.error(failure);
          else controller.close();
        },
      }),
    );
}

export async function collect(stream: AsyncIterable<unknown>) {
  const items: unknown[] = [];
  for await (const item of stream) items.push(item);
  return items;
}

/** The real service, data client and auth client over scripted replies. */
export function setUpCloudFunctionsService({
  url = HOSTED_URL,
  signedIn = false,
  beforeRefresh,
  replies = [],
  deps = {},
}: {
  url?: string;
  signedIn?: boolean;
  beforeRefresh?: () => Promise<void>;
  replies?: Reply[];
  deps?: Partial<Deps>;
} = {}) {
  const requests: Request[] = [];
  const pending = [...replies];
  const sendRequest: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    requests.push(request.clone());
    const reply = pending.shift();
    if (!reply) throw new Error(`No reply for ${request.url}`);
    return reply(request);
  };

  const createSession = (accessToken: string) => ({
    access_token: accessToken,
    refresh_token: `refresh-${accessToken}`,
    expires_at: Math.floor(Date.now() / 1000) + 3_600,
    expires_in: 3_600,
    token_type: "bearer",
    user: { id: "user" },
  });
  const stored = new Map<string, string>();
  if (signedIn) {
    stored.set(STORAGE_KEY, JSON.stringify(createSession("old-token")));
  }
  const auth = new MemexAuthClientService({
    request: Object.assign(
      async () => {
        await beforeRefresh?.();
        return createSession("new-token");
      },
      {
        ensureSelected: () => {},
      },
    ) as never,
    storageKey: STORAGE_KEY,
    storage: {
      getItem: async (key) => stored.get(key) ?? null,
      setItem: async (key, value) => void stored.set(key, value),
      removeItem: async (key) => void stored.delete(key),
    },
    detectSessionInUrl: false,
    observeStorage: () => () => {},
    reportError: (error) => {
      throw error;
    },
  });
  const db: CommonDataClient = createDatabaseClient({
    url,
    functionsUrl: `${url}/api/v1/functions`,
    key: PUBLISHABLE_KEY,
    fetch: sendRequest,
    auth,
    realtime: {},
  });

  const reports: Array<{ error: unknown; context?: string }> = [];
  const errorHandling: ErrorHandlingServiceInterface = {
    captureError: (error, options) =>
      void reports.push({ error, context: options?.context }),
    captureMessage: () => {},
    setUser: () => {},
  };
  const service = new CloudFunctionsService({
    db,
    getAuthClient: () => auth,
    getApiUrl: () => url,
    getFunctionsUrl: () => url,
    getPublishableKey: () => PUBLISHABLE_KEY,
    fetch: sendRequest,
    getServices: () => ({ errorHandling }) as ReturnType<Deps["getServices"]>,
    ...deps,
  });
  const authorizations = () =>
    requests.map((request) => request.headers.get("authorization"));
  return { service, requests, reports, authorizations };
}
