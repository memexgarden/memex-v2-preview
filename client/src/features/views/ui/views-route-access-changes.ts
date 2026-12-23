import { Effect } from "effect";
import type {
  ViewListItem,
  ViewSharingLinkListItem,
} from "@app/common/features/views/types";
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
  | "reloadAfterWrite"
  | "getShareModalGeneration"
  | "getSharingView"
>;

/** Turns access without a key on or off; the switch moves at once. */
export async function setViewsRoutePublicAccess(
  core: AccessChangeCore,
  isPublic: boolean,
): Promise<void> {
  const view = core.getSharingView();
  if (!view || view.accessRole !== "owner") {
    return;
  }

  const signal = core.getSignal();
  const generation = core.getShareModalGeneration();
  const wasPublic = core.getState().isSharingViewPublic;
  core.setState({
    isSharingViewPublic: isPublic,
    sharePublicAccessError: null,
  });
  await core.runQueuedMutation("sharePublicAccess", () =>
    Effect.tryPromise({
      try: () =>
        core.deps.bgModules.libraryResources.setViewPublic({
          viewId: view.id,
          isPublic,
        }),
      catch: (error) => error,
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the failure of the user's change of access without a key is reported also after the views page closes.
          core.deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "View access without a key update failed",
              errorClass: "red",
            },
          });
          if (
            !signal.aborted &&
            generation === core.getShareModalGeneration() &&
            core.getState().isSharingViewPublic === isPublic
          ) {
            core.setState({ isSharingViewPublic: wasPublic });
          }
        }),
      ),
      Effect.mapError((error) => new Error(normalizeErrorMessage(error))),
      Effect.andThen(core.reloadAfterWrite()),
    ),
  );
}

/** The view without one of its links. The newest link that stays becomes the main one, as in the server's list. */
function withoutShareLink(
  view: ViewListItem,
  sharedResourceId: string,
): ViewListItem {
  const { sharing } = view;
  if (
    !sharing?.links?.some((link) => link.sharedResourceId === sharedResourceId)
  )
    return view;
  const links = sharing.links.filter(
    (link) => link.sharedResourceId !== sharedResourceId,
  );
  if (sharing.sharedResourceId !== sharedResourceId)
    return { ...view, sharing: { ...sharing, links } };
  const [main] = links;
  return {
    ...view,
    sharing: main && {
      sharedResourceId: main.sharedResourceId,
      accessMode: main.accessMode,
      publicToken: main.publicToken,
      grants: sharing.grants,
      links,
    },
  };
}

/** Removes a share link after the user confirms, then loads the Views again. */
export async function deleteViewsRouteShareLink(
  core: AccessChangeCore,
  link: ViewSharingLinkListItem,
): Promise<void> {
  const signal = core.getSignal();
  const generation = core.getShareModalGeneration();
  if (
    !(await core.confirm(
      "Remove this sharing link? Everyone using it will lose access to this View, but their contributions will stay.",
    ))
  ) {
    return;
  }

  core.setState({
    deletingSharedViewLinkId: link.sharedResourceId,
    shareCreationError: null,
    sharingIdentityError: null,
    deleteSharedViewLinkError: null,
  });
  await core.runQueuedMutation("deleteSharedViewLink", () =>
    Effect.tryPromise({
      try: () =>
        core.deps.bgModules.search.deleteSharedViewLink({
          sharedResourceId: link.sharedResourceId,
        }),
      catch: (error) => error,
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: report a failed removal even after cleanup.
          core.deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "View link deletion failed",
              errorClass: "red",
            },
          });
          if (!signal.aborted && generation === core.getShareModalGeneration())
            core.setState({
              shareCreationError: normalizeErrorMessage(error),
            });
        }),
      ),
      Effect.mapError((error) => new Error(normalizeErrorMessage(error))),
      Effect.andThen(
        core.reloadAfterWrite((views) =>
          views.map((view) => withoutShareLink(view, link.sharedResourceId)),
        ),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          if (
            core.getState().deletingSharedViewLinkId === link.sharedResourceId
          )
            core.setState({ deletingSharedViewLinkId: null });
        }),
      ),
    ),
  );
}
