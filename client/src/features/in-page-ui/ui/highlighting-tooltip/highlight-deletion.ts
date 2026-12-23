import { Cause, Effect } from "effect";
import {
  annotationOnlyReferencesSelector,
  findAnnotationsForSelector,
  getCacheWithoutEntities,
  getClickedSelector,
  isSelectorOwnedByCurrentUser,
} from "../../utils/highlight-ownership";
import type { HighlightingTooltipCore } from "./tooltip-core";
import { reportHighlightError } from "./tooltip-error-report";

interface DeletedHighlight {
  selectorId: string;
  /** The note that only references the highlight. */
  noteId: string | undefined;
}

/**
 * Rule W: a started delete and its failure report finish also after the
 * tooltip closes.
 */
function deleteHighlightContent(
  ctx: Pick<HighlightingTooltipCore, "deps" | "getInputs">,
  { selectorId, noteId }: DeletedHighlight,
): Effect.Effect<void, unknown> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      yield* Effect.tryPromise({
        try: () =>
          ctx.deps.bgModules.pageInteractions.deleteSelector({
            selectorContentId: selectorId,
          }),
        catch: (error) => error,
      });
      if (noteId) {
        yield* Effect.tryPromise({
          try: () =>
            ctx.deps.bgModules.pageInteractions.deleteAnnotation({
              annotationContentId: noteId,
            }),
          catch: (error) => error,
        });
      }
    }).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => {
          const error = Cause.squash(cause);
          reportHighlightError(ctx, {
            error,
            context: "highlighting-tooltip:delete-highlight",
            message: "Error deleting highlight: " + (error as Error).message,
          });
        }),
      ),
    ),
  );
}

/** Takes the deleted highlight and its note off the page and out of the cache. */
function removeDeletedHighlight(
  ctx: Pick<HighlightingTooltipCore, "deps">,
  { selectorId, noteId }: DeletedHighlight,
): void {
  const { globalLogic } = ctx.deps;
  globalLogic.plugins.highlightAnchoring.removeHighlight(selectorId);
  const { contentEntities, referencesByContentEntityId } =
    getCacheWithoutEntities({
      state: globalLogic.state,
      deletedIds: new Set([selectorId, ...(noteId ? [noteId] : [])]),
    });
  globalLogic.replaceContentEntityCache(
    contentEntities,
    referencesByContentEntityId,
  );
}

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
  await ctx.executeTask("deleteHighlight", () =>
    Effect.uninterruptible(
      Effect.gen(function* () {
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

        yield* deleteHighlightContent(ctx, {
          selectorId: clickedSelectorId,
          noteId: annotationToDelete?.id,
        });
        removeDeletedHighlight(ctx, {
          selectorId: clickedSelectorId,
          noteId: annotationToDelete?.id,
        });
        ctx.setState({
          isOpen: false,
          selectionRange: null,
          clickedSelectorId: null,
          canDeleteClickedSelector: false,
          isColorPickerOpen: false,
        });
      }),
    ),
  );
}
