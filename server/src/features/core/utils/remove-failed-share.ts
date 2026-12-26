import { Effect } from "effect";
import type { SharingStorageInterface } from "~/features/sharing/storage/types";
import type { FunctionHandlerDeps } from "../handlers/types";
import { databaseStep } from "./attempt";

/**
 * Removes a share whose grants or invites failed. A failed removal is only
 * reported, so the caller still gets the first error.
 */
export function removeFailedShare({
  sharing,
  backendSentry,
  sharedResourceId,
  context,
}: {
  sharing: Pick<SharingStorageInterface, "deleteSharedResource">;
  backendSentry: Pick<
    FunctionHandlerDeps["services"]["backendSentry"],
    "captureException"
  >;
  sharedResourceId: string;
  context: string;
}): Effect.Effect<void> {
  return databaseStep(() =>
    sharing.deleteSharedResource(sharedResourceId),
  ).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        backendSentry.captureException(error, {
          context,
          extras: { sharedResourceId },
        });
      }),
    ),
    Effect.asVoid,
  );
}
