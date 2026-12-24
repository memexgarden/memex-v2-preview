import { Effect } from "effect";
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

  saveItem(input: {
    itemRequestId: string;
    resume: boolean;
  }): Effect.Effect<SaveContentBulkImportItemOutcome, unknown> {
    return Effect.tryPromise({
      try: (signal) => this.post(input, signal),
      catch: (error) => error,
    });
  }

  private async post(
    { itemRequestId, resume }: { itemRequestId: string; resume: boolean },
    signal: AbortSignal,
  ): Promise<SaveContentBulkImportItemOutcome> {
    const response = await this.deps
      .fetch(this.deps.functionUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-memex-key": this.deps.serviceRoleKey,
          Authorization: `Bearer ${this.deps.serviceRoleKey}`,
          "x-background-worker-token": this.deps.workerServiceToken,
        },
        body: JSON.stringify({
          action: "processQueuedSaveContentBulkImportItem",
          processingRequestId: itemRequestId,
          resume,
        }),
        signal,
      })
      .catch((cause: unknown) => {
        throw new SaveFunctionUnavailableError(
          "The save service is not reachable",
          { cause },
        );
      });
    if (!response.ok) {
      const message = `The save service refused the item (status ${response.status}): ${await response.text()}`;
      throw response.status >= 500 || response.status === 429
        ? new SaveFunctionUnavailableError(message)
        : new Error(message);
    }
    const outcome = parseOutcome(await response.json());
    if (!outcome) throw new Error("The save service sent an invalid response");
    return outcome;
  }
}
