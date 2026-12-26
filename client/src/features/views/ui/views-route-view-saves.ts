import { Effect } from "effect";
import type {
  ViewEntity,
  ViewListItem,
} from "@app/common/features/views/types";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { trackAccount } from "@/features/core/utils/track-account";
import { findIncompleteRuleCondition } from "@/features/core/ui/components/rules-designer/expression";
import { buildLibraryViewScope } from "../utils/view-scope";
import { normalizeErrorMessage } from "../utils/views-route-format";
import { rulesToViewExpression } from "./view-rules-draft";
import type { ViewsRouteOperationCore } from "./views-route-operation-core";

/** The task owns the inline error. A closed modal leaves only the account's toast. */
export function handleViewTaskFailure({
  deps,
  error,
  context,
  message,
  isSameAccount,
  isCurrent,
}: {
  deps: ViewsRouteOperationCore["deps"];
  error: unknown;
  context: string;
  message?: string;
  isSameAccount: () => boolean;
  isCurrent: () => boolean;
}): Effect.Effect<void, Error> {
  return Effect.suspend(() => {
    deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context, errorClass: "red" },
    });
    if (!isSameAccount()) return Effect.void;
    const text = message ?? normalizeErrorMessage(error);
    if (isCurrent()) return Effect.fail(new Error(text));
    deps.events.emitDetached({
      type: "showError",
      errorCategory: "red",
      message: text,
    });
    return Effect.void;
  });
}

function syncSavedViewToLists(
  core: Pick<
    ViewsRouteOperationCore,
    "deps" | "getState" | "setState" | "handleOpenViewActionRequest"
  >,
  view: ViewEntity,
  options: { placement: "top" | "preserve"; signal: AbortSignal },
): void {
  const cache = core.deps.viewsReader;
  const currentViews =
    options.signal.aborted && cache?.state.loadState === "success"
      ? cache.state.views
      : core.getState().views;
  const existingIndex = currentViews.findIndex(
    (candidate) => candidate.id === view.id,
  );
  const existingView =
    existingIndex >= 0 ? currentViews[existingIndex] : undefined;
  const listItem: ViewListItem = {
    ...existingView,
    ...view,
    accessRole: existingView?.accessRole ?? "owner",
    access: existingView?.access ?? {
      ownerUserId: view.userId,
      writeUserIds: [],
      readUserIds: [],
    },
    sharing: existingView?.sharing,
  };
  const viewsWithoutSavedView = currentViews.filter(
    (candidate) => candidate.id !== view.id,
  );
  const insertionIndex =
    options.placement === "preserve" && existingIndex >= 0 ? existingIndex : 0;
  const views = [
    ...viewsWithoutSavedView.slice(0, insertionIndex),
    listItem,
    ...viewsWithoutSavedView.slice(insertionIndex),
  ];

  cache?.setCachedViews?.(views);
  if (options.signal.aborted) return;
  core.setState({
    loadState: "success",
    views,
  });
  core.handleOpenViewActionRequest();
}

/**
 * Saves the View editor as a new View first in the list, or as the edited
 * View in its place, and closes the editor.
 */
export async function saveViewsRouteEditor(
  core: Pick<
    ViewsRouteOperationCore,
    | "deps"
    | "getState"
    | "setState"
    | "getSignal"
    | "executeTask"
    | "handleOpenViewActionRequest"
  > & {
    getCreateModalGeneration: () => number;
  },
): Promise<void> {
  const state = core.getState();
  const title = state.titleDraft.trim();
  if (!title) {
    core.setState({ createError: "Title is required" });
    return;
  }

  const rulesError =
    (state.rulesTextError ? "Fix the rule text before saving." : null) ??
    findIncompleteRuleCondition(state.rulesExpression);
  if (rulesError) {
    core.setState({ createState: "error", createError: rulesError });
    return;
  }
  const rules = rulesToViewExpression(state.rulesExpression);

  const signal = core.getSignal();
  const generation = core.getCreateModalGeneration();
  const isSameAccount = trackAccount(() => core.deps.globalReader.state);
  const isCurrentEditor = () =>
    !signal.aborted && generation === core.getCreateModalGeneration();
  const viewId = state.editingViewId;
  await core.executeTask("create", () =>
    Effect.uninterruptible(
      Effect.gen(function* () {
        const { search } = core.deps.bgModules;
        const output = yield* Effect.tryPromise({
          try: () => {
            const input = {
              title,
              description: state.descriptionDraft.trim(),
              favicon: state.faviconDraft,
              scope: buildLibraryViewScope(rules.expression),
              aiFilters: rules.aiFilters,
            };
            return viewId
              ? search.updateView({ ...input, viewId })
              : search.createView(input);
          },
          catch: (error) => error,
        });
        if (isSameAccount()) {
          syncSavedViewToLists(core, output.view, {
            placement: viewId ? "preserve" : "top",
            signal,
          });
        }
        if (!isSameAccount() || !isCurrentEditor()) return;
        core.setState({
          isCreateModalOpen: false,
          createError: null,
          createInitialSnapshot: null,
          editingViewId: null,
          titleDraft: "",
          descriptionDraft: "",
          faviconDraft: "",
          rulesExpression: null,
          rulesTextError: null,
          faviconPickerTarget: null,
        });
      }).pipe(
        Effect.catch((error) =>
          handleViewTaskFailure({
            deps: core.deps,
            error,
            context: "View save failed",
            isSameAccount,
            isCurrent: isCurrentEditor,
          }),
        ),
      ),
    ),
  );
}

function removeDeletedViewFromLists(
  core: Pick<ViewsRouteOperationCore, "deps" | "getState" | "setState">,
  { viewId, signal }: { viewId: string; signal: AbortSignal },
): void {
  const withoutView = (views: ViewListItem[]) =>
    views.filter((view) => view.id !== viewId);
  const cache = core.deps.viewsReader;
  if (cache?.state.loadState === "success")
    cache.setCachedViews(withoutView(cache.state.views));
  if (!signal.aborted)
    core.setState({ views: withoutView(core.getState().views) });
}

/** Runs for the account that asked, with one report of its failure. */
function viewDeletion({
  core,
  view,
  signal,
  isSameAccount,
  isCurrentEditor,
}: {
  core: Pick<
    ViewsRouteOperationCore,
    "deps" | "getState" | "setState" | "discardCreateModal"
  >;
  view: ViewListItem;
  signal: AbortSignal;
  isSameAccount: () => boolean;
  isCurrentEditor: () => boolean;
}): Effect.Effect<void, unknown> {
  // The account can change while the deletion waits in the queue.
  return Effect.suspend(() =>
    isSameAccount()
      ? cacheRead(() =>
          core.deps.bgModules.search.deleteView({ viewId: view.id }),
        )
      : Effect.void,
  ).pipe(
    Effect.map(() => {
      if (!isSameAccount()) return;
      // The next load can keep the shown views when they change meanwhile.
      removeDeletedViewFromLists(core, { viewId: view.id, signal });
      if (isCurrentEditor()) core.discardCreateModal();
    }),
    Effect.catch((error) =>
      Effect.suspend(() => {
        core.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: { context: "View deletion failed", errorClass: "red" },
        });
        if (!isSameAccount()) return Effect.void;
        const message = "The View could not be deleted. Try again.";
        if (isCurrentEditor()) {
          core.setState({ createError: message });
        } else {
          core.deps.events.emitDetached({
            type: "showError",
            errorCategory: "red",
            message,
          });
        }
        return Effect.fail(new Error(message, { cause: error }));
      }),
    ),
  );
}

/**
 * Deletes a View after the user confirms, then loads the Views again. Only
 * the account that saw the question can confirm it and sees the failure.
 */
export function deleteViewsRouteView(
  core: Pick<
    ViewsRouteOperationCore,
    | "deps"
    | "getSignal"
    | "getState"
    | "setState"
    | "runQueuedMutation"
    | "confirm"
    | "discardCreateModal"
  > & {
    getCreateModalGeneration: () => number;
  },
  view: ViewListItem,
): Promise<void> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const signal = core.getSignal();
      const generation = core.getCreateModalGeneration();
      const isSameAccount = trackAccount(() => core.deps.globalReader.state);
      const isCurrentEditor = () =>
        !signal.aborted && generation === core.getCreateModalGeneration();
      const isConfirmed = yield* cacheRead(() =>
        core.confirm(`Delete view "${view.title}"?`),
      );
      if (!isConfirmed || !isSameAccount()) return;

      core.setState({
        deletingViewId: view.id,
        ...(isCurrentEditor() ? { createError: null } : {}),
      });
      yield* cacheRead(() =>
        core.runQueuedMutation("deleteView", () =>
          viewDeletion({ core, view, signal, isSameAccount, isCurrentEditor }),
        ),
      );
      if (core.getState().deletingViewId === view.id)
        core.setState({ deletingViewId: null });
    }).pipe(Effect.uninterruptible),
  );
}
