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
  options: { placement: "top" | "preserve" },
): void {
  const currentViews = core.getState().views;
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

  core.setState({
    loadState: "success",
    views,
  });
  core.deps.viewsReader?.setCachedViews?.(views);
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

  await core.executeTask("create", async () => {
    try {
      const { search } = core.deps.bgModules;
      const draft = core.getState();
      if (draft.editingViewId) {
        const output = await search.updateView({
          viewId: draft.editingViewId,
          title,
          description: draft.descriptionDraft.trim(),
          favicon: draft.faviconDraft,
          scope: buildLibraryViewScope(rules.expression),
          aiFilters: rules.aiFilters,
        });
        syncSavedViewToLists(core, output.view, { placement: "preserve" });
      } else {
        const output = await search.createView({
          title,
          description: draft.descriptionDraft.trim(),
          favicon: draft.faviconDraft,
          scope: buildLibraryViewScope(rules.expression),
          aiFilters: rules.aiFilters,
        });
        syncSavedViewToLists(core, output.view, { placement: "top" });
      }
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
    } catch (error) {
      throw new Error(normalizeErrorMessage(error));
    }
  });
}

/** Deletes a View after the user confirms, then loads the Views again. */
export async function deleteViewsRouteView(
  core: Pick<
    ViewsRouteOperationCore,
    | "deps"
    | "getSignal"
    | "setState"
    | "runQueuedMutation"
    | "confirm"
    | "loadViews"
    | "discardCreateModal"
  >,
  view: ViewListItem,
): Promise<void> {
  if (!(await core.confirm(`Delete view "${view.title}"?`))) {
    return;
  }

  core.setState({ deletingViewId: view.id, createError: null });
  await core.runQueuedMutation("deleteView", async () => {
    try {
      await core.deps.bgModules.search.deleteView({
        viewId: view.id,
      });
      if (core.getSignal().aborted) return;
      core.discardCreateModal();
      await core.loadViews({ force: true });
    } catch (error) {
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the failure of the user's view deletion is reported also after the views page closes.
      core.deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: {
          context: "View deletion failed",
          errorClass: "red",
        },
      });
      core.setState({ createError: normalizeErrorMessage(error) });
      throw new Error(normalizeErrorMessage(error));
    } finally {
      core.setState({ deletingViewId: null });
    }
  });
}
