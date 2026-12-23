import { Effect } from "effect";
import type { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { ExtGlobalUIState } from "../types";
import type {
  AnnotationEntity,
  SelectorEntity,
  ContentEntityReference,
} from "@app/common/features/page-interactions/types";
import { filterContentEntityReferences } from "@app/common/features/page-interactions/types";
import { emitErrorToContentScript } from "@/features/core/live/content-script/events";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import {
  getAnnotationReferenceIds,
  isSelectorReferencedByAnotherCachedEntity,
} from "../utils/content-reference-cache";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUINoteActionsControllerDeps = Pick<
  GlobalUIPartDeps,
  | "addAnnotationAwaitingReadConfirmation"
  | "bgModules"
  | "emitSharedEvent"
  | "ensureValidContext"
  | "events"
  | "forgetAnnotationAwaitingReadConfirmation"
  | "getSignal"
  | "getState"
  | "plugins"
  | "reportContentProcessingError"
  | "services"
  | "setSharedState"
  | "withTabBlocking"
>;

/**
 * Changes the privacy of a note and deletes notes, with an optimistic cache
 * update that rolls back when the request fails.
 */
export class GlobalUINoteActionsController {
  /**
   * The privacy that the server confirmed for each note with a running
   * change. The value in the cache can be a choice that is refused later.
   */
  private readonly privacyChanges = new Map<
    AnnotationEntity["id"],
    {
      confirmed: { isPrivate: boolean; updatedAt: number };
      newestChange: symbol;
      running: number;
    }
  >();

  constructor(private readonly deps: GlobalUINoteActionsControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  private get signal() {
    return this.deps.getSignal();
  }

  setNotePrivate = async (
    noteId: AnnotationEntity["id"],
    isPrivate: boolean,
    _options?: {
      sharedResourceId?: string;
    },
  ): Promise<void> => {
    if (!this.deps.ensureValidContext()) {
      return;
    }

    return this.deps.withTabBlocking(() =>
      Effect.runPromise(
        Effect.gen({ self: this }, function* () {
          const annotation = this.state.contentEntities[noteId];
          if (annotation?.type !== "annotation")
            return yield* Effect.fail(new Error("Note not found"));

          const userId = this.state.user?.id;
          const changedAt = Date.now();
          const change = Symbol(noteId);
          const changes = this.privacyChanges.get(noteId) ?? {
            confirmed: {
              isPrivate: (annotation as AnnotationEntity).private === true,
              updatedAt: annotation.updated_at,
            },
            newestChange: change,
            running: 0,
          };
          changes.newestChange = change;
          changes.running += 1;
          this.privacyChanges.set(noteId, changes);
          const showPrivacy = (value: boolean, updatedAt: number) => {
            // The note or the account can change while the request runs.
            if (this.state.user?.id !== userId) return;
            const current = this.state.contentEntities[noteId];
            if (current?.type !== "annotation") return;
            const next: AnnotationEntity = {
              ...current,
              updated_at: updatedAt,
            };
            if (value) next.private = true;
            else delete next.private;
            this.deps.setSharedState({
              contentEntities: {
                ...this.state.contentEntities,
                [noteId]: next,
              },
            });
          };
          showPrivacy(isPrivate, changedAt);

          yield* Effect.tryPromise({
            try: () =>
              this.deps.bgModules.pageInteractions.setAnnotationPrivate({
                annotationId: noteId,
                isPrivate,
              }),
            catch: (error) => error,
          }).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                changes.confirmed = { isPrivate, updatedAt: changedAt };
              }),
            ),
            Effect.tapError((error) =>
              Effect.sync(() => {
                // A newer choice of the person stays in view.
                if (changes.newestChange === change) {
                  const { confirmed } = changes;
                  const current = this.state.contentEntities[noteId];
                  showPrivacy(
                    confirmed.isPrivate,
                    current?.updated_at === changedAt
                      ? confirmed.updatedAt
                      : (current?.updated_at ?? changedAt),
                  );
                }
                this.deps.reportContentProcessingError(
                  error,
                  "set-note-private",
                );
                // oxlint-disable-next-line architecture/logic-signal -- Rule W: the privacy write runs to the end after cleanup, so its failure is still reported.
                this.deps.events.emitDetached({
                  type: "showError",
                  errorCategory: "red",
                  message:
                    "Error saving note privacy: " + (error as Error).message,
                } as ExtUIEvent);
              }),
            ),
            Effect.ensuring(
              Effect.sync(() => {
                changes.running -= 1;
                if (
                  changes.running === 0 &&
                  this.privacyChanges.get(noteId) === changes
                )
                  this.privacyChanges.delete(noteId);
              }),
            ),
          );
        }),
      ),
    );
  };

  deleteAnnotation = async (id: AnnotationEntity["id"]) => {
    if (!this.deps.ensureValidContext()) {
      return;
    }
    try {
      return await this.deps.withTabBlocking(async () => {
        const userId = this.state.user?.id;
        const pageId = this.state.currentContentEntity;
        const contentEntities = { ...this.state.contentEntities };
        const annotation = contentEntities[id];
        delete contentEntities[id];
        const wasAwaitingConfirmation =
          this.deps.forgetAnnotationAwaitingReadConfirmation(id);

        const referencesByContentEntityId: ExtGlobalUIState["referencesByContentEntityId"] =
          { ...this.state.referencesByContentEntityId };
        const removedReferences: Array<{
          contentId: string;
          index: number;
          reference: ContentEntityReference;
        }> = [];
        for (const [contentId, refs] of Object.entries(
          referencesByContentEntityId,
        )) {
          const index = refs.contentEntityIds.findIndex(
            (reference) => reference.id === id,
          );
          if (index >= 0) {
            removedReferences.push({
              contentId,
              index,
              reference: refs.contentEntityIds[index],
            });
            referencesByContentEntityId[contentId] = {
              ...refs,
              contentEntityIds: filterContentEntityReferences(
                refs.contentEntityIds,
                (reference) => reference.id !== id,
              ),
            };
          }
        }

        const removedSelectors: SelectorEntity[] = [];
        const annotationReferenceIds =
          annotation?.type === "annotation"
            ? getAnnotationReferenceIds(this.state, annotation)
            : [];
        for (const selectorId of annotationReferenceIds) {
          const referencedEntity = contentEntities[selectorId];
          if (
            referencedEntity?.type !== "selector" ||
            isSelectorReferencedByAnotherCachedEntity(this.state, {
              selectorId,
              deletedAnnotationId: id,
              contentEntities,
              referencesByContentEntityId,
            })
          ) {
            continue;
          }
          removedSelectors.push(referencedEntity);
          this.deps.emitSharedEvent({
            type: "removeHighlight",
            contentId: selectorId,
          });
          delete contentEntities[selectorId];
        }

        this.deps.setSharedState({
          contentEntities,
          referencesByContentEntityId,
        });

        try {
          await this.deps.bgModules.pageInteractions.deleteAnnotation({
            annotationContentId: id,
          });
        } catch (error) {
          if (!this.signal.aborted && this.state.user?.id === userId) {
            const currentEntities: ExtGlobalUIState["contentEntities"] = {
              ...this.state.contentEntities,
            };
            const currentReferences: ExtGlobalUIState["referencesByContentEntityId"] =
              { ...this.state.referencesByContentEntityId };
            if (annotation && !currentEntities[id]) {
              currentEntities[id] = annotation;
            }
            if (wasAwaitingConfirmation) {
              this.deps.addAnnotationAwaitingReadConfirmation(id);
            }
            for (const selector of removedSelectors) {
              currentEntities[selector.id] ??= selector;
            }
            for (const { contentId, index, reference } of removedReferences) {
              const refs = currentReferences[contentId];
              if (
                !refs ||
                refs.contentEntityIds.some((item) => item.id === id)
              ) {
                continue;
              }
              const contentEntityIds = [...refs.contentEntityIds];
              contentEntityIds.splice(index, 0, reference);
              currentReferences[contentId] = {
                ...refs,
                contentEntityIds,
              };
            }
            this.deps.setSharedState({
              contentEntities: currentEntities,
              referencesByContentEntityId: currentReferences,
            });
            if (
              removedSelectors.length > 0 &&
              this.state.currentContentEntity === pageId
            ) {
              void this.deps.plugins.highlightAnchoring
                .renderHighlights(removedSelectors)
                .catch((renderError) => {
                  this.deps.reportContentProcessingError(
                    renderError,
                    "restore-deleted-note-highlights",
                  );
                });
            }
          }
          throw error;
        }
      });
    } catch (error) {
      this.deps.reportContentProcessingError(error, "delete-annotation");
      if (this.signal.aborted) return;
      emitErrorToContentScript({
        logger: this.deps.services.logger,
        // The host gives the Logic event emitter with a narrower type.
        events: this.deps.events as EventEmitter<ExtUIEvent>,
        message: "Error deleting note: " + (error as Error).message,
        errorCategory: "red",
      });
    }
  };
}
