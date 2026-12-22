import {
  annotationOnlyReferencesSelector,
  findAnnotationsForSelector,
  getCacheWithoutEntities,
  getClickedSelector,
  isSelectorOwnedByCurrentUser,
} from "../../utils/highlight-ownership";
import type { HighlightingTooltipCore } from "./tooltip-core";

/**
 * Deletes the clicked highlight of the current user. When the highlight is the
 * only reference of the user's note, the note is deleted too.
 */
export async function deleteClickedHighlight(
  ctx: Pick<
    HighlightingTooltipCore,
    "deps" | "getState" | "setState" | "getInputs" | "executeTask"
  >,
): Promise<void> {
  await ctx.executeTask("deleteHighlight", async () => {
    const clickedSelectorId = ctx.getState().clickedSelectorId;
    if (!clickedSelectorId) {
      return;
    }

    if (
      !isSelectorOwnedByCurrentUser(
        ctx.deps.globalLogic.state,
        clickedSelectorId,
      )
    ) {
      return;
    }
    const clickedSelector = getClickedSelector({
      clickedSelectorId,
      contentEntities: ctx.deps.globalLogic.state.contentEntities,
    });
    const currentUserId = ctx.deps.globalLogic.state.user?.id?.trim();
    const relatedAnnotations = findAnnotationsForSelector(
      ctx.deps.globalLogic.state,
      clickedSelectorId,
    ).filter(
      (annotation) =>
        !currentUserId || annotation.user_id?.trim() === currentUserId,
    );
    const annotationToDelete =
      clickedSelector &&
      relatedAnnotations.length === 1 &&
      annotationOnlyReferencesSelector({
        state: ctx.deps.globalLogic.state,
        annotation: relatedAnnotations[0],
        selector: clickedSelector,
      })
        ? relatedAnnotations[0]
        : null;

    try {
      await ctx.deps.bgModules.pageInteractions.deleteSelector({
        selectorContentId: clickedSelectorId,
      });
      if (annotationToDelete) {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user's delete of the highlight's only note finishes after the tooltip closes.
        await ctx.deps.bgModules.pageInteractions.deleteAnnotation({
          annotationContentId: annotationToDelete.id,
        });
      }
    } catch (error) {
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user's delete finishes after the tooltip closes, so its failure is still reported.
      ctx.deps.bgModules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: {
          context: "highlighting-tooltip:delete-highlight",
          errorClass: "red",
        },
      });
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user must learn that the delete failed, also after the tooltip closes.
      ctx.getInputs().events.emitDetached({
        type: "showError",
        errorCategory: "red",
        message: "Error deleting highlight: " + (error as Error).message,
      });
      throw error;
    }

    // oxlint-disable-next-line architecture/logic-signal -- Rule W: the deleted highlight leaves the page also after the tooltip closes.
    ctx.deps.globalLogic.plugins.highlightAnchoring.removeHighlight(
      clickedSelectorId,
    );
    const { contentEntities, referencesByContentEntityId } =
      getCacheWithoutEntities({
        state: ctx.deps.globalLogic.state,
        deletedIds: new Set([
          clickedSelectorId,
          ...(annotationToDelete?.id ? [annotationToDelete.id] : []),
        ]),
      });
    // oxlint-disable-next-line architecture/logic-signal -- Rule W: the deleted highlight and note leave the global cache also after the tooltip closes.
    ctx.deps.globalLogic.replaceContentEntityCache(
      contentEntities,
      referencesByContentEntityId,
    );

    ctx.setState({
      isOpen: false,
      selectionRange: null,
      clickedSelectorId: null,
      canDeleteClickedSelector: false,
      isColorPickerOpen: false,
    });
  });
}
