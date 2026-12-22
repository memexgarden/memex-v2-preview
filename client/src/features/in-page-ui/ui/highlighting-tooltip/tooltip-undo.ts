import { filterContentEntityReferences } from "@app/common/features/page-interactions/types";
import { getSelectorEntitiesFromContentEntities } from "@app/common/features/core/utils/content/content-entity-utils";
import type { HighlightHistoryItem } from "./floating-style-types";
import type { HighlightingTooltipCore } from "./tooltip-core";
import { reportHighlightError } from "./tooltip-error-report";

type TooltipUndoContext = Pick<
  HighlightingTooltipCore,
  "deps" | "getState" | "setState" | "getSignal" | "getInputs" | "executeTask"
>;

/**
 * Undo and redo of new highlights. It owns the highlight history, the
 * highlights that wait for their delete and the countdown timers.
 */
export function createTooltipUndo(ctx: TooltipUndoContext) {
  const highlightHistory: HighlightHistoryItem[] = [];
  const highlightsToDelete: HighlightHistoryItem[] = [];
  let undoDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let countdownInterval: ReturnType<typeof setInterval> | null = null;

  const clearUndoTimers = () => {
    if (undoDebounceTimer) {
      clearTimeout(undoDebounceTimer);
      undoDebounceTimer = null;
    }
    if (countdownInterval) {
      clearInterval(countdownInterval);
      countdownInterval = null;
    }
  };

  const restoreHighlight = (item: HighlightHistoryItem): void => {
    const selectorEntities = getSelectorEntitiesFromContentEntities(
      ctx.deps.globalLogic.state.contentEntities ?? {},
    );
    const selector = selectorEntities[item.selectorId];

    if (selector) {
      ctx.deps.globalLogic.plugins.highlightAnchoring.renderHighlights([
        selector,
      ]);
    }

    highlightHistory.push(item);
  };

  const deleteHighlightPermanently = async (item: HighlightHistoryItem) => {
    const { noteId } = item;
    await ctx.deps.bgModules.pageInteractions.deleteAnnotation({
      annotationContentId: noteId,
    });

    const contentEntities = {
      ...(ctx.deps.globalLogic.state.contentEntities ?? {}),
    };
    delete contentEntities[noteId];

    const referencesByContentEntityId = {
      ...ctx.deps.globalLogic.state.referencesByContentEntityId,
    };
    for (const contentId of Object.keys(referencesByContentEntityId)) {
      const refs = referencesByContentEntityId[contentId];
      referencesByContentEntityId[contentId] = {
        contentEntityIds: filterContentEntityReferences(
          refs.contentEntityIds,
          (reference) => reference.id !== noteId,
        ),
        tagIds: refs.tagIds,
      };
    }

    // oxlint-disable-next-line architecture/logic-signal -- Rule W: the deleted note leaves the global cache also after the tooltip closes.
    ctx.deps.globalLogic.replaceContentEntityCache(
      contentEntities,
      referencesByContentEntityId,
    );
  };

  const executePendingDeletes = async () => {
    const { pendingDeletes } = ctx.getState();
    clearUndoTimers();
    if (pendingDeletes.length === 0) {
      return;
    }

    highlightsToDelete.push(...pendingDeletes);
    ctx.setState({
      isUndoTooltipVisible: false,
      pendingDeletes: [],
      undoCountdown: 0,
    });

    const signal = ctx.getSignal();
    await ctx.executeTask("deletePendingHighlights", async () => {
      const failures: unknown[] = [];
      for (
        let item = highlightsToDelete.shift();
        item;
        item = highlightsToDelete.shift()
      ) {
        try {
          await deleteHighlightPermanently(item);
        } catch (error) {
          failures.push(error);
          if (!signal.aborted) {
            restoreHighlight(item);
          }
        }
      }

      if (failures.length > 0) {
        const error = new AggregateError(
          failures,
          "Could not delete highlights.",
        );
        reportHighlightError(ctx, {
          error,
          context: "highlighting-tooltip:delete-pending-highlights",
          message: "Could not delete highlights.",
        });
        throw error;
      }
    });
  };

  const startCountdown = () => {
    clearUndoTimers();

    ctx.setState({
      undoCountdown: 10,
    });

    countdownInterval = setInterval(() => {
      const newCountdown = ctx.getState().undoCountdown - 1;
      if (newCountdown <= 0) {
        executePendingDeletes();
      } else {
        ctx.setState({
          undoCountdown: newCountdown,
        });
      }
    }, 1000);

    undoDebounceTimer = setTimeout(() => {
      executePendingDeletes();
    }, 10000);
  };

  return {
    clearUndoTimers,
    hasHistory: () => highlightHistory.length > 0,
    recordHighlight: (item: HighlightHistoryItem) => {
      highlightHistory.push(item);
    },
    handleUndo: () => {
      if (highlightHistory.length === 0) {
        return;
      }

      const item = highlightHistory.pop();
      if (!item) {
        return;
      }

      ctx.deps.globalLogic.plugins.highlightAnchoring.removeHighlight(
        item.selectorId,
      );

      const pendingDeletes = [...ctx.getState().pendingDeletes, item];

      ctx.setState({
        isUndoTooltipVisible: true,
        pendingDeletes,
        undoCountdown: 10,
      });

      startCountdown();
    },
    handleRedo: () => {
      const { pendingDeletes } = ctx.getState();

      if (pendingDeletes.length === 0) {
        return;
      }

      const item = pendingDeletes[pendingDeletes.length - 1];
      const remainingDeletes = pendingDeletes.slice(0, -1);

      restoreHighlight(item);

      if (remainingDeletes.length === 0) {
        clearUndoTimers();
        ctx.setState({
          isUndoTooltipVisible: false,
          pendingDeletes: [],
          undoCountdown: 0,
        });
      } else {
        ctx.setState({
          pendingDeletes: remainingDeletes,
          undoCountdown: 10,
        });
        startCountdown();
      }
    },
    executeImmediateDelete: () => {
      executePendingDeletes();
    },
    /** Deletes the pending highlights at once, without the countdown. */
    flushPendingDeletes: async () => {
      const flushPendingHighlights = (async () => {
        const { pendingDeletes } = ctx.getState();

        if (pendingDeletes.length === 0) {
          return;
        }

        for (const item of pendingDeletes) {
          await ctx.deps.bgModules.pageInteractions.deleteAnnotation({
            annotationContentId: item.noteId,
          });
        }
      })();
      await ctx.executeTask("flushPendingHighlights", async () => {
        await flushPendingHighlights;
      });
      await flushPendingHighlights;
    },
  };
}
