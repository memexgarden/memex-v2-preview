import { Effect } from "effect";
import type { BackendDatabaseClient } from "../database/database";
import { attempt } from "../utils/attempt";
import type {
  CloudFunctionServiceInterface,
  InternalCallCloudFunctionOptions,
} from "./types";

export class CloudFunctionService implements CloudFunctionServiceInterface {
  constructor(
    private readonly deps: {
      db: BackendDatabaseClient;
      fetch: typeof globalThis.fetch;
      baseUrl: string;
      serviceRoleKey: string;
    },
  ) {}

  invoke(
    functionName: string,
    body: unknown,
    options?: { headers?: Record<string, string> },
  ): Effect.Effect<unknown, unknown> {
    return Effect.tryPromise({
      try: (signal) =>
        this.deps.db.functions.invoke(functionName, {
          body: body as object,
          headers: options?.headers,
          signal,
        }),
      catch: (error) => error,
    }).pipe(
      Effect.flatMap(({ data, error }) =>
        error ? Effect.fail(error) : Effect.succeed(data ?? null),
      ),
    );
  }

  callInternal(
    options: InternalCallCloudFunctionOptions,
  ): Effect.Effect<unknown, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { baseUrl, serviceRoleKey } = this.deps;

      if (!baseUrl) {
        return yield* Effect.fail(
          new Error("MEMEX_FUNCTIONS_URL or MEMEX_API_URL is not set"),
        );
      }

      const includeServiceRoleAuth = options.includeServiceRoleAuth ?? false;
      if (includeServiceRoleAuth && !serviceRoleKey) {
        return yield* Effect.fail(
          new Error("MEMEX_SERVICE_ROLE_KEY environment variable is not set"),
        );
      }

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        ...(options.headers ?? {}),
      };
      if (includeServiceRoleAuth) {
        headers.Authorization = `Bearer ${serviceRoleKey}`;
        headers["x-memex-key"] = serviceRoleKey;
      }

      const response = yield* attempt(() =>
        this.deps.fetch(`${baseUrl}/${options.functionName}`, {
          method: "POST",
          headers,
          body: JSON.stringify(options.data),
        }),
      );
      if (!response.ok) {
        const errorText = yield* attempt(() => response.text());
        return yield* Effect.fail(
          new Error(
            `Cloud function ${options.functionName} failed: ${response.status} ${response.statusText}. ${errorText}`,
          ),
        );
      }

      return yield* attempt((): Promise<unknown> => response.json());
    }).pipe(Effect.uninterruptible);
  }
}
