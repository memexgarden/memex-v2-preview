import { Effect } from "effect";
import type { ViewSharingLinkListItem } from "@app/common/features/views/types";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { trackAccount } from "@/features/core/logic/track-account";
import { cacheRead } from "@/features/core/utils/cache-read";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import { normalizeErrorMessage } from "../utils/views-route-format";
import type { ViewsRouteOperationCore } from "./views-route-operation-core";

type AccessChangeCore = Pick<
  ViewsRouteOperationCore,
  | "deps"
  | "getSignal"
  | "getState"
  | "setState"
  | "runQueuedMutation"
  | "confirm"
  | "getShareModalGeneration"
  | "getSharingView"
>;

/** Compares the account and the open share modal with those at this call. */
function trackShareModal(core: AccessChangeCore) {
  const signal = core.getSignal();
  const generation = core.getShareModalGeneration();
  return {
    isSameAccount: trackAccount(() => core.deps.globalReader.state),
    isOpen: () =>
      !signal.aborted && generation === core.getShareModalGeneration(),
  };
}

/**
 * The write of an access change with one report of its failure. The open
 * modal shows the failure itself. After it closed, the user gets a message,
 * because the earlier access can still apply. The next account gets nothing,
 * and a change that still waits in the queue does not run for it.
 */
function accessChange({
  core,
  modal,
  context,
  message,
  write,
  showFailure,
}: {
  core: AccessChangeCore;
  modal: ReturnType<typeof trackShareModal>;
  context: string;
  message: string;
  write: () => Promise<unknown>;
  showFailure: (error: unknown) => void;
}): Effect.Effect<void, unknown> {
  return Effect.suspend(() =>
    modal.isSameAccount()
      ? Effect.tryPromise({ try: write, catch: (error) => error })
      : Effect.fail(new AccountChangedError()),
  ).pipe(
    Effect.asVoid,
    Effect.catch((error) =>
      Effect.suspend(() => {
        core.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: { context, errorClass: "red" },
        });
        if (!modal.isSameAccount()) return Effect.void;
        if (modal.isOpen()) {
          showFailure(error);
        } else {
          core.deps.events.emitDetached({
            type: "showError",
            errorCategory: "red",
            message,
          });
        }
        return Effect.fail(new Error(normalizeErrorMessage(error)));
      }),
    ),
  );
}

/** Turns access without a key on or off; the switch moves at once. */
export async function setViewsRoutePublicAccess(
  core: AccessChangeCore,
  isPublic: boolean,
): Promise<void> {
  const view = core.getSharingView();
  if (!view || view.accessRole !== "owner") {
    return;
  }

  const modal = trackShareModal(core);
  const wasPublic = core.getState().isSharingViewPublic;
  core.setState({
    isSharingViewPublic: isPublic,
    sharePublicAccessError: null,
  });
  await core.runQueuedMutation("sharePublicAccess", () =>
    accessChange({
      core,
      modal,
      context: "View access without a key update failed",
      message:
        "Could not change the access to your View. The earlier access may still apply.",
      write: () =>
        core.deps.bgModules.libraryResources.setViewPublic({
          viewId: view.id,
          isPublic,
        }),
      showFailure: () => {
        if (core.getState().isSharingViewPublic === isPublic) {
          core.setState({ isSharingViewPublic: wasPublic });
        }
      },
    }),
  );
}

/** Removes a share link after the user confirms, then loads the Views again. */
export function deleteViewsRouteShareLink(
  core: AccessChangeCore,
  link: ViewSharingLinkListItem,
): Promise<void> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const modal = trackShareModal(core);
      const isConfirmed = yield* cacheRead(() =>
        core.confirm(
          "Remove this sharing link? Everyone using it will lose access to this View, but their contributions will stay.",
        ),
      );
      // Only the account that saw the question can confirm it.
      if (!isConfirmed || !modal.isSameAccount()) return;

      core.setState({
        deletingSharedViewLinkId: link.sharedResourceId,
        shareCreationError: null,
        sharingIdentityError: null,
        deleteSharedViewLinkError: null,
      });
      yield* cacheRead(() =>
        core.runQueuedMutation("deleteSharedViewLink", () =>
          accessChange({
            core,
            modal,
            context: "View link deletion failed",
            message:
              "Could not remove the link of your View. The link may still work.",
            write: () =>
              core.deps.bgModules.search.deleteSharedViewLink({
                sharedResourceId: link.sharedResourceId,
              }),
            showFailure: (error) =>
              core.setState({
                shareCreationError: normalizeErrorMessage(error),
              }),
          }),
        ),
      );
      if (core.getState().deletingSharedViewLinkId === link.sharedResourceId)
        core.setState({ deletingSharedViewLinkId: null });
    }).pipe(Effect.uninterruptible),
  );
}
