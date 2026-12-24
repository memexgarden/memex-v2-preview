import type { Effect } from "effect";
import { expect, test } from "vitest";
import type { FunctionHandlerDeps } from "../handlers/types";
import { triggerIndexContentBestEffort } from "./internal-function-invocation";

test("a failed indexing call ends only after its failure is recorded", async () => {
  const recorded = Promise.withResolvers<void>();
  const failures: string[] = [];
  const deps = {
    userId: "user",
    invokeRegisteredFunction: async () => {
      throw new Error("The functions process is away");
    },
    services: {
      logger: { error: () => undefined },
      backendSentry: { captureException: () => undefined },
      workOwnership: {
        hold: (_key: string, work: Effect.Effect<unknown, unknown>) => work,
      },
    },
    contentProcessingTriggerWorkflow: { recordFailure: async () => undefined },
    pageInteractionsRuntimeWorkflow: {
      failureInbox: {
        recordAsyncIngestionFailure: async (input: {
          failureMessage: string;
        }) => {
          await recorded.promise;
          failures.push(input.failureMessage);
        },
      },
    },
  } as unknown as FunctionHandlerDeps;
  let isDone = false;

  // An orderly stop of the process waits for this promise.
  const call = triggerIndexContentBestEffort(
    deps,
    { entity_id: "entity", processing_request_id: "request" },
    "test",
  ).then(() => {
    isDone = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(isDone).toBe(false);
  recorded.resolve();
  await call;

  expect(failures).toEqual(["The functions process is away"]);
});
