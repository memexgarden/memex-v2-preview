import { Logic } from "@app/common/features/core/logic/logic";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { timingSafeEqual } from "node:crypto";
import { Effect } from "effect";

import type {
  MigrationAdminOperation,
  MigrationAdminRequest,
  MigrationAdminResponse,
} from "../types";
import type { MigrationAdminCredentialsStorageInterface } from "../storage/migration-admin-credentials-storage";
import type { MemexV1MigrationWorkerService } from "../utils/memex-v1-migration-worker-service";

type OperationResult<
  Name extends Exclude<keyof MemexV1MigrationWorkerService, "importRun">,
> = Effect.Effect<
  Effect.Success<ReturnType<MemexV1MigrationWorkerService[Name]>>,
  unknown
>;

interface MigrationAdministrationRunner {
  startRun(runId: string): void;
  migrateStoredPdfs(
    payload?: unknown,
  ): OperationResult<"migrateStoredPdfContent">;
  retryFailedContent(
    payload?: unknown,
  ): OperationResult<"retryFailedContentItems">;
  repairAnnotationImages(
    payload?: unknown,
  ): OperationResult<"repairImportedAnnotations">;
  repairMissingAnnotationParents(
    payload?: unknown,
  ): OperationResult<"repairMissingAnnotationParents">;
  runFocusedPendingContent(
    payload?: unknown,
  ): OperationResult<"runFocusedPendingContentItems">;
}

type AuthenticationMode = "service-role" | "one-time-retry";

const OPERATION_FAILURE_MESSAGES: Record<MigrationAdminOperation, string> = {
  "migrate-stored-pdfs": "stored-PDF migration failed:",
  "retry-failed-content": "failed-content retry failed:",
  "repair-annotation-images": "annotation-image repair failed:",
  "repair-missing-annotation-parents":
    "missing-parent annotation repair failed:",
  "process-focused-pending-content": "focused content processing failed:",
};

function readRunId(payload: unknown): unknown {
  return payload !== null && typeof payload === "object" && "runId" in payload
    ? payload.runId
    : undefined;
}

function tokensMatch(
  expectedToken: string | undefined,
  suppliedToken: string | undefined,
): boolean {
  if (!expectedToken || !suppliedToken) return false;
  const expected = Buffer.from(expectedToken);
  const supplied = Buffer.from(suppliedToken);
  return (
    expected.length === supplied.length && timingSafeEqual(expected, supplied)
  );
}

interface MemexV1MigrationWorkerAdminLogicProps {
  runner: MigrationAdministrationRunner;
  credentialsStorage: MigrationAdminCredentialsStorageInterface;
  environment: Partial<
    Pick<
      NodeJS.ProcessEnv,
      | "MEMEX_SERVICE_ROLE_KEY"
      | "MIGRATION_RETRY_TOKEN"
      | "MIGRATION_WORKER_TOKEN"
    >
  >;
  logger: LoggerServiceInterface;
}

export class MemexV1MigrationWorkerAdminLogic extends Logic<
  MemexV1MigrationWorkerAdminLogicProps,
  Record<string, never>
> {
  private retryTokenConsumed = false;
  private adminOperationInProgress = false;

  constructor(deps: MemexV1MigrationWorkerAdminLogicProps) {
    super({ deps, initialState: {} });
  }

  /** Accepts one run. The import goes on after the response. */
  startRun(
    token: string | undefined,
    payload: unknown,
  ): MigrationAdminResponse {
    if (
      !tokensMatch(this.deps.environment.MIGRATION_WORKER_TOKEN?.trim(), token)
    )
      return { status: 401, body: { error: "unauthorized" } };
    const runId = readRunId(payload);
    if (typeof runId !== "string" || !runId.trim())
      return { status: 400, body: { error: "missing_run_id" } };
    this.deps.runner.startRun(runId.trim());
    return { status: 202, body: { accepted: true } };
  }

  execute(input: MigrationAdminRequest): Effect.Effect<MigrationAdminResponse> {
    return Effect.gen({ self: this }, function* () {
      const authenticationMode = yield* this.getAuthenticationMode(
        input.credentials,
        readRunId(input.payload),
      );
      if (!authenticationMode) {
        return { status: 401, body: { error: "unauthorized" } };
      }
      if (this.adminOperationInProgress) {
        return {
          status: 409,
          body: {
            error:
              input.operation === "retry-failed-content"
                ? "retry_already_running"
                : "admin_operation_already_running",
          },
        };
      }
      this.adminOperationInProgress = true;
      return yield* this.runOperation(input).pipe(
        Effect.map((body) => {
          if (authenticationMode === "one-time-retry") {
            this.retryTokenConsumed = true;
          }
          return { status: 200, body };
        }),
        Effect.catchDefect((defect) => Effect.fail(defect)),
        Effect.catch((error) =>
          Effect.sync(() => {
            this.deps.logger.error(
              "[user-data-migration-worker] Admin operation failed",
              {
                operation: input.operation,
                failure: OPERATION_FAILURE_MESSAGES[input.operation],
                error,
              },
            );
            return {
              status: 409,
              body: {
                error: error instanceof Error ? error.message : String(error),
              },
            };
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            this.adminOperationInProgress = false;
          }),
        ),
      );
    });
  }

  private runOperation(
    input: MigrationAdminRequest,
  ): Effect.Effect<unknown, unknown> {
    const { runner } = this.deps;
    switch (input.operation) {
      case "migrate-stored-pdfs":
        return runner.migrateStoredPdfs(input.payload);
      case "retry-failed-content":
        return runner.retryFailedContent(input.payload);
      case "repair-annotation-images":
        return runner.repairAnnotationImages(input.payload);
      case "repair-missing-annotation-parents":
        return runner.repairMissingAnnotationParents(input.payload);
      case "process-focused-pending-content":
        return runner.runFocusedPendingContent(input.payload);
    }
  }

  private getAuthenticationMode(
    credentials: MigrationAdminRequest["credentials"],
    runId: unknown,
  ): Effect.Effect<AuthenticationMode | null> {
    const { credentialsStorage, environment, logger } = this.deps;
    return Effect.gen({ self: this }, function* () {
      const exactServiceRoleMatch = tokensMatch(
        environment.MEMEX_SERVICE_ROLE_KEY?.trim(),
        credentials.bearerToken,
      );
      if (exactServiceRoleMatch) return "service-role";
      const verification = yield* credentialsStorage
        .verifyServiceRoleCredentials({
          token: credentials.bearerToken,
          apiKey: credentials.apiKey,
          runId,
        })
        .pipe(
          Effect.catch((error) =>
            Effect.succeed({ ok: false, status: null, error }),
          ),
        );
      logger.info(
        "[user-data-migration-worker] admin credential verification",
        {
          hasBearer: Boolean(credentials.bearerToken),
          hasApiKey: Boolean(credentials.apiKey),
          exactServiceRoleMatch,
          verificationStatus: verification.status,
          ...("error" in verification ? { error: verification.error } : {}),
        },
      );
      if (verification.ok) return "service-role";

      const isRetryAllowed =
        !this.retryTokenConsumed &&
        tokensMatch(
          environment.MIGRATION_RETRY_TOKEN?.trim(),
          credentials.retryToken,
        );
      return isRetryAllowed ? "one-time-retry" : null;
    });
  }
}
