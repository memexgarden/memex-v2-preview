import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import { Logic } from "@app/common/features/core/logic/logic";
import type { AnnotationEntity } from "@app/common/features/page-interactions/types";
import type { WelcomeCloudServiceInterface } from "../services/types";
import type {
  SavedPageBackgroundRemoteInterface,
  SavedPageContext,
} from "./types";

interface SavedPageBackgroundDependencies {
  welcomeCloud: Pick<WelcomeCloudServiceInterface, "savePageAnnotation">;
}

export class SavedPageBackgroundLogic extends Logic<
  SavedPageBackgroundDependencies,
  Record<string, never>
> {
  readonly remoteInterface: SavedPageBackgroundRemoteInterface = {
    loadSavedPage: this.loadSavedPage.bind(this),
    loadSavedPageTags: this.loadSavedPageTags.bind(this),
    savePageTags: this.savePageTags.bind(this),
    savePageNote: this.savePageNote.bind(this),
  };

  constructor(deps: SavedPageBackgroundDependencies) {
    super({ deps, initialState: {} });
  }

  private async storage(context: SavedPageContext) {
    const { createSavedPageStorage } =
      await import("~/features/core/live/create-saved-page-storage");
    return createSavedPageStorage(context);
  }

  private runRead<A, E>(work: Effect.Effect<A, E>, caller?: AbortSignal) {
    const lifetime = new AbortController();
    const signal = combineSignals(
      this.signal,
      lifetime.signal,
      ...(caller ? [caller] : []),
    );
    return runBoundaryEffect(work, { signal }).finally(() => lifetime.abort());
  }

  loadSavedPage(
    context: SavedPageContext,
    processingRequestId: string,
    signal?: AbortSignal,
  ) {
    return this.runRead(
      Effect.gen({ self: this }, function* () {
        const storage = yield* Effect.promise(() => this.storage(context));
        const deadline = Date.now() + 30_000;
        while (Date.now() < deadline) {
          const request =
            yield* storage.processingRequests.getProcessingRequest(
              processingRequestId,
            );
          if (request.fetch_status === "failed") {
            return yield* Effect.fail(
              new Error(request.fetch_error || "The link could not be saved."),
            );
          }
          const contentId = request.content_entity_id;
          if (contentId && request.fetch_status === "completed") {
            const [entity] = yield* Effect.promise((stepSignal) =>
              storage.pageInteractions.getContentEntitiesByIds([contentId], {
                user_id: context.userId,
                signal: stepSignal,
              }),
            );
            if (!entity)
              return yield* Effect.fail(
                new Error("The saved link could not be loaded."),
              );
            return { contentId, tagIds: entity.tag_ids ?? [] };
          }
          yield* Effect.sleep(750);
        }
        return yield* Effect.fail(
          new Error("This link is still processing. Try again in a moment."),
        );
      }),
      signal,
    );
  }

  loadSavedPageTags(context: SavedPageContext, signal?: AbortSignal) {
    return this.runRead(
      Effect.gen({ self: this }, function* () {
        const storage = yield* Effect.promise(() => this.storage(context));
        return yield* Effect.promise((stepSignal) =>
          storage.pageInteractions.getAllTagsSortedByLastUsed(
            { recentlyUsedTagIds: [] },
            { user_id: context.userId, signal: stepSignal },
          ),
        );
      }),
      signal,
    );
  }

  async savePageTags(
    context: SavedPageContext,
    params: {
      contentId: string;
      addedTagIds: string[];
      removedTagIds: string[];
    },
  ) {
    const { pageInteractions } = await this.storage(context);
    const options = { user_id: context.userId };
    await Promise.all([
      ...params.addedTagIds.map((id) =>
        pageInteractions.addTagRelationship(params.contentId, id, options),
      ),
      ...params.removedTagIds.map((id) =>
        pageInteractions.deleteTagRelationship(params.contentId, id, options),
      ),
    ]);
  }

  async savePageNote(
    context: SavedPageContext,
    params: {
      contentId: string;
      note: string;
      annotationId: string;
      annotation: AnnotationEntity | null;
    },
  ): Promise<AnnotationEntity> {
    const result = await this.deps.welcomeCloud.savePageAnnotation(context, {
      data: {
        ...params.annotation,
        id: params.annotationId,
        type: "annotation",
        text: params.note,
        content: {
          type: "doc",
          content: params.note.split("\n").map((text) => ({
            type: "paragraph",
            ...(text ? { content: [{ type: "text", text }] } : {}),
          })),
        },
      },
      relatedContentIds: [params.contentId],
    });
    if (!("entity" in result) || result.entity.type !== "annotation") {
      throw new Error("The note could not be saved.");
    }
    return result.entity;
  }
}
