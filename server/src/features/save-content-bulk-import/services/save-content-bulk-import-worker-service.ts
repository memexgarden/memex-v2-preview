import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import {
  SaveFunctionUnavailableError,
  type SaveContentBulkImportItemOutcome,
  type SaveContentBulkImportWorkerServiceInterface,
} from "./types";

function parseOutcome(value: unknown): SaveContentBulkImportItemOutcome | null {
  if (!value || typeof value !== "object") return null;
  const { ok, started, failed } = value as Record<string, unknown>;
  return ok === true &&
    typeof started === "boolean" &&
    typeof failed === "boolean"
    ? { started, failed }
    : null;
}

export class SaveContentBulkImportWorkerService implements SaveContentBulkImportWorkerServiceInterface {
  constructor(
    private readonly deps: {
      functionUrl: string;
      serviceRoleKey: string;
      workerServiceToken: string;
      fetch: typeof globalThis.fetch;
    },
  ) {}

  saveItem({
    itemRequestId,
    resume,
  }: {
    itemRequestId: string;
    resume: boolean;
  }): Effect.Effect<SaveContentBulkImportItemOutcome, Error> {
    const { functionUrl, serviceRoleKey, workerServiceToken } = this.deps;
    return Effect.gen({ self: this }, function* () {
      const signal = yield* Effect.abortSignal;
      const response = yield* Effect.tryPromise({
        try: () =>
          this.deps.fetch(functionUrl, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-memex-key": serviceRoleKey,
              Authorization: `Bearer ${serviceRoleKey}`,
              "x-background-worker-token": workerServiceToken,
            },
            body: JSON.stringify({
              action: "processQueuedSaveContentBulkImportItem",
              processingRequestId: itemRequestId,
              resume,
            }),
            signal,
          }),
        catch: (cause) =>
          new SaveFunctionUnavailableError(
            "The save service is not reachable",
            {
              cause,
            },
          ),
      });
      if (!response.ok) {
        // The status says enough about a refusal whose text is lost.
        const text = yield* attempt(() => response.text()).pipe(
          Effect.orElseSucceed(() => ""),
        );
        const message = `The save service refused the item (status ${response.status}): ${text}`;
        return yield* Effect.fail(
          response.status >= 500 || response.status === 429
            ? new SaveFunctionUnavailableError(message)
            : new Error(message),
        );
      }
      const answer = yield* Effect.tryPromise({
        try: () => response.json(),
        catch: (cause) =>
          new Error("The save service sent an unreadable response", { cause }),
      });
      const outcome = parseOutcome(answer);
      if (!outcome) {
        return yield* Effect.fail(
          new Error("The save service sent an invalid response"),
        );
      }
      return outcome;
    }).pipe(Effect.scoped);
  }
}
