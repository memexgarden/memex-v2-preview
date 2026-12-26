import { Effect } from "effect";
import { MigrationAdminCredentialsUnverifiedError } from "../types";

export interface MigrationAdminCredentialVerification {
  ok: boolean;
  status: number | null;
}

export interface MigrationAdminCredentialsStorageInterface {
  verifyServiceRoleCredentials(input: {
    token: string;
    apiKey: string;
    runId: unknown;
  }): Effect.Effect<
    MigrationAdminCredentialVerification,
    MigrationAdminCredentialsUnverifiedError
  >;
}

export class MigrationAdminCredentialsStorage implements MigrationAdminCredentialsStorageInterface {
  constructor(
    private readonly deps: {
      environment: Partial<Pick<NodeJS.ProcessEnv, "MEMEX_API_URL">>;
      fetchFn: typeof fetch;
    },
  ) {}

  verifyServiceRoleCredentials(input: {
    token: string;
    apiKey: string;
    runId: unknown;
  }): Effect.Effect<
    MigrationAdminCredentialVerification,
    MigrationAdminCredentialsUnverifiedError
  > {
    if (!input.apiKey || !input.runId) {
      return Effect.succeed({ ok: false, status: null });
    }
    const headers: Record<string, string> = {
      "x-memex-key": input.apiKey,
      "content-type": "application/json",
    };
    if (input.token) {
      headers.authorization = `Bearer ${input.token}`;
    }
    const unverified = (cause: unknown) =>
      new MigrationAdminCredentialsUnverifiedError(
        "The answer about the migration admin credentials is lost",
        { cause },
      );
    return Effect.gen({ self: this }, function* () {
      const signal = yield* Effect.abortSignal;
      const response = yield* Effect.tryPromise({
        try: () =>
          this.deps.fetchFn(
            new URL(
              "/api/v1/rest/rpc/get_migration_processing_summary",
              this.deps.environment.MEMEX_API_URL,
            ),
            {
              method: "POST",
              headers,
              body: JSON.stringify({ p_run_id: input.runId }),
              signal,
            },
          ),
        catch: unverified,
      });
      yield* Effect.tryPromise({
        try: () => response.arrayBuffer(),
        catch: unverified,
      });
      return { ok: response.ok, status: response.status };
    }).pipe(Effect.scoped);
  }
}
