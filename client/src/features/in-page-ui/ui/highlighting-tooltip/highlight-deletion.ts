import { Cause, Effect } from "effect";
import type { SelectorEntity } from "@app/common/features/page-interactions/types";
import { submitSelectorWrite } from "@/features/core/utils/selector-write-order";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import { trackAccount } from "@/features/core/utils/track-account";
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
  const { globalLogic } = ctx.deps;
  const selector = globalLogic.state.contentEntities?.[selectorId];
  const userId = globalLogic.state.user?.id;
  const isSameAccount = trackAccount(() => globalLogic.state);
  return Effect.uninterruptible(
    Effect.gen(function* () {
      yield* submitSelectorWrite<unknown, SelectorEntity>({
        globalLogic,
        selectorId,
        userId,
        stored: selector?.type === "selector" ? selector : undefined,
        // The server deletes by ID, so no value of a failed change is sent.
        runsAfterFailure: true,
        write: () =>
          Effect.tryPromise({
            try: () =>
              ctx.deps.bgModules.pageInteractions.deleteSelector({
                selectorContentId: selectorId,
                expectedUserId: userId,
              }),
            catch: (error) => error,
          }),
      });
      if (noteId) {
        if (!isSameAccount()) yield* Effect.fail(new AccountChangedError());
        yield* Effect.tryPromise({
          try: () =>
            ctx.deps.bgModules.pageInteractions.deleteAnnotation({
              annotationContentId: noteId,
              expectedUserId: userId,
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
            isSameAccount,
          });
        }),
      ),
    ),
  );
}

function removeDeletedHighlight(
  ctx: Pick<HighlightingTooltipCore, "deps">,
  { selectorId, noteId }: DeletedHighlight,
): void {
  const { globalLogic } = ctx.deps;
  globalLogic.plugins.highlightAnchoring.removeHighlight(selectorId);
  const deletedIds = new Set([selectorId, ...(noteId ? [noteId] : [])]);
  const { contentEntities, referencesByContentEntityId } =
    getCacheWithoutEntities({ state: globalLogic.state, deletedIds });
  globalLogic.replaceContentEntityCache(
    contentEntities,
    referencesByContentEntityId,
    deletedIds,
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
