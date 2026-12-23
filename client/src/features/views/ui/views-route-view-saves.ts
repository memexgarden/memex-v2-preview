import { Effect } from "effect";
import type {
  ViewEntity,
  ViewListItem,
} from "@app/common/features/views/types";
import { findIncompleteRuleCondition } from "@/features/core/ui/components/rules-designer/expression";
import { buildLibraryViewScope } from "../utils/view-scope";
import { normalizeErrorMessage } from "../utils/views-route-format";
import { rulesToViewExpression } from "./view-rules-draft";
import type { ViewsRouteOperationCore } from "./views-route-operation-core";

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
  >,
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
  const userId = core.deps.globalReader.state.user?.id;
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
        }).pipe(
          Effect.tapError((error) =>
            Effect.sync(() => {
              // oxlint-disable-next-line architecture/logic-signal -- Rule W: report a failed save even after the editor closes.
              core.deps.bgModules.errorHandling.events.emitDetached({
                type: "captureError",
                error,
                options: { context: "View save failed", errorClass: "red" },
              });
            }),
          ),
          Effect.mapError((error) => new Error(normalizeErrorMessage(error))),
        );
        if (core.deps.globalReader.state.user?.id === userId) {
          syncSavedViewToLists(core, output.view, {
            placement: viewId ? "preserve" : "top",
            signal,
          });
        }
        if (signal.aborted) return;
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
      }),
    ),
  );
}

/** Deletes a View after the user confirms, then loads the Views again. */
export async function deleteViewsRouteView(
  core: Pick<
    ViewsRouteOperationCore,
    | "deps"
    | "getSignal"
    | "getState"
    | "setState"
    | "runQueuedMutation"
    | "confirm"
    | "reloadAfterWrite"
    | "discardCreateModal"
  >,
  view: ViewListItem,
): Promise<void> {
  const signal = core.getSignal();
  if (!(await core.confirm(`Delete view "${view.title}"?`))) {
    return;
  }

  core.setState({ deletingViewId: view.id, createError: null });
  await core.runQueuedMutation("deleteView", () =>
    Effect.tryPromise({
      try: () => core.deps.bgModules.search.deleteView({ viewId: view.id }),
      catch: (error) => error,
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the failure of the user's view deletion is reported also after the views page closes.
          core.deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "View deletion failed",
              errorClass: "red",
            },
          });
          if (!signal.aborted)
            core.setState({ createError: normalizeErrorMessage(error) });
        }),
      ),
      Effect.mapError((error) => new Error(normalizeErrorMessage(error))),
      Effect.tap(() =>
        Effect.sync(() => {
          if (!signal.aborted) core.discardCreateModal();
        }),
      ),
      Effect.andThen(
        core.reloadAfterWrite((views) =>
          views.filter((candidate) => candidate.id !== view.id),
        ),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          if (core.getState().deletingViewId === view.id)
            core.setState({ deletingViewId: null });
        }),
      ),
    ),
  );
}
