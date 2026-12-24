import { Effect } from "effect";
import { readEffect } from "~/features/core/utils/read-effect";
import {
  createChatThreadAgentState,
  getChatMessageMemexMetadata,
  isChatMessageConversationVisible,
} from "@app/common/features/ai-chat/types";
import {
  isVideoTranscriptSelectorType,
  type ChatThreadEntity,
  type ContentEntity,
  type SelectorEntity,
} from "@app/common/features/page-interactions/types";
import type {
  GetSharedResourceInput,
  GetSharedResourceOutput,
} from "@app/common/features/sharing/types";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import type { SharingStorageInterface } from "../storage/types";
import {
  resolveSharedLibraryEntryAccess,
  resolveSharedResourceAccess,
  resolveSharedSearchAccess,
} from "./shared-resource-access";
import type { SharedAccessDeps } from "../types";

type PageInteractionsStorage =
  FunctionHandlerDeps["storage"]["pageInteractions"];

const YOUTUBE_SELECTOR_TYPES = new Set(["media_range", "video_screenshot"]);

function toSharedChatThread(
  thread: ContentEntity,
  messages: ChatThreadEntity["messages"],
): ChatThreadEntity {
  return {
    ...(thread as ChatThreadEntity),
    messages: messages
      .filter(isChatMessageConversationVisible)
      .map((message) => {
        const memex = getChatMessageMemexMetadata(message);
        return {
          ...message,
          content: {
            format: 2,
            parts: message.content.parts.filter((part) => part.type === "text"),
            metadata: memex
              ? {
                  memex: {
                    editor_content: memex.editor_content,
                    reference_content_entity_ids:
                      memex.reference_content_entity_ids,
                    visibility: "conversation",
                  },
                }
              : undefined,
          },
        };
      }),
    agent_state: createChatThreadAgentState(),
  };
}

function isOwnedChatThreadSummarySelector(
  entity: ContentEntity,
  ownerUserId: string,
): boolean {
  if (entity.type !== "selector") {
    return false;
  }

  const selector = entity as SelectorEntity;
  return selector.selector_type === "summary" && entity.user_id === ownerUserId;
}

export function openSharedResource({
  input,
  deps,
  pageInteractions,
}: {
  input: GetSharedResourceInput;
  deps: SharedAccessDeps;
  pageInteractions: Pick<
    PageInteractionsStorage,
    "getContentEntitiesByIds" | "getDirectContentEntitiesByIds"
  >;
}): Effect.Effect<GetSharedResourceOutput, unknown> {
  return Effect.gen(function* () {
    const { sharing } = deps.storage;
    const { sharedResource } = yield* resolveSharedResourceAccess({
      input,
      deps,
    });

    if (deps.userId) {
      yield* sharing.recordSharedResourceVisit({
        userId: deps.userId,
        sharedResourceId: sharedResource.id,
      });
    }

    if (sharedResource.resource_type === "search_scope") {
      const { sharedResource: searchResource } =
        yield* resolveSharedSearchAccess({ input, deps });

      const tagEntities = yield* readEffect(() =>
        sharing.getOwnerTagEntitiesByIds({
          ownerUserId: searchResource.owner_user_id,
          tagIds: searchResource.metadata.tag_ids ?? [],
        }),
      );

      return {
        resourceType: "search_scope" as const,
        sharedResourceId: searchResource.id,
        ownerUserId: searchResource.owner_user_id,
        accessMode: searchResource.access_mode,
        title: searchResource.title ?? undefined,
        description: searchResource.description ?? undefined,
        definition: searchResource.metadata,
        tagEntities,
      };
    }

    const {
      sharedResource: libraryResource,
      ownerUserId,
      ownerLibraryEntryId,
      libraryEntry,
      contentType,
    } = yield* resolveSharedLibraryEntryAccess({ input, deps });
    const contentId = libraryEntry.content_id;

    const rootEntity = yield* readRootEntity({
      pageInteractions,
      ownerUserId,
      contentId,
    });
    if (!rootEntity || rootEntity.type !== contentType) {
      return yield* Effect.fail(new Error("Shared library entry not found"));
    }

    const opened = {
      resourceType: "library_entry" as const,
      sharedResourceId: libraryResource.id,
      ownerUserId,
      accessMode: libraryResource.access_mode,
      title: libraryResource.title ?? undefined,
      description: libraryResource.description ?? undefined,
    };
    if (contentType !== "chatThread") {
      return {
        ...opened,
        libraryEntryId: libraryEntry.id,
        ownerLibraryEntryId,
        contentId,
        contentType,
      };
    }

    // The direct read has no messages, because they have their own table. The
    // complete entity also has the tags of the owner, so take only its messages.
    const [completeThread] = yield* readEffect(() =>
      pageInteractions.getContentEntitiesByIds([contentId], {
        user_id: ownerUserId,
      }),
    );
    if (!completeThread) {
      return yield* Effect.fail(new Error("Shared library entry not found"));
    }
    const sharedThread = yield* Effect.try({
      try: () =>
        toSharedChatThread(
          rootEntity,
          (completeThread as ChatThreadEntity).messages,
        ),
      catch: (error) => error,
    });
    const referenceEntities = yield* readThreadReferences({
      sharing,
      pageInteractions,
      ownerUserId,
      contentId,
    });

    return {
      ...opened,
      contentType: "chatThread" as const,
      entities: [
        sharedThread,
        ...referenceEntities.filter((entity) => entity.id !== rootEntity.id),
      ],
    };
  });
}

function readThreadReferences({
  sharing,
  pageInteractions,
  ownerUserId,
  contentId,
}: {
  ownerUserId: string;
  contentId: string;
  sharing: Pick<SharingStorageInterface, "getContentEntityReferenceContentIds">;
  pageInteractions: Pick<
    PageInteractionsStorage,
    "getDirectContentEntitiesByIds"
  >;
}): Effect.Effect<ContentEntity[], unknown> {
  const readEntities = (ids: string[]) =>
    ids.length === 0
      ? Effect.succeed([])
      : readEffect(() =>
          pageInteractions.getDirectContentEntitiesByIds(ids, {
            user_id: ownerUserId,
            includeHtml: false,
            includeSelectors: true,
          }),
        );
  return Effect.gen(function* () {
    const referenceIds = yield* sharing.getContentEntityReferenceContentIds({
      contentEntityId: contentId,
    });
    const references = yield* readEntities([...new Set(referenceIds)]);
    const videos = yield* readEntities([
      ...new Set(references.flatMap(videoTargetIds)),
    ]);
    return [...references, ...videos].filter(
      (entity) => !isOwnedChatThreadSummarySelector(entity, ownerUserId),
    );
  });
}

function videoTargetIds(entity: ContentEntity): string[] {
  if (entity.type !== "selector") {
    return [];
  }
  const selector = entity as SelectorEntity;
  const isVideoSelector =
    isVideoTranscriptSelectorType(selector.selector_type) ||
    YOUTUBE_SELECTOR_TYPES.has(selector.selector_type);
  return isVideoSelector && typeof selector.target_id === "string"
    ? [selector.target_id]
    : [];
}

function readRootEntity({
  pageInteractions,
  ownerUserId,
  contentId,
}: {
  ownerUserId: string;
  contentId: string;
  pageInteractions: Pick<
    PageInteractionsStorage,
    "getContentEntitiesByIds" | "getDirectContentEntitiesByIds"
  >;
}): Effect.Effect<ContentEntity | null, unknown> {
  const options = { user_id: ownerUserId };
  return Effect.gen(function* () {
    const [directEntity] = yield* readEffect(() =>
      pageInteractions.getDirectContentEntitiesByIds([contentId], options),
    );
    if (directEntity) {
      return directEntity;
    }
    const [libraryEntity] = yield* readEffect(() =>
      pageInteractions.getContentEntitiesByIds([contentId], options),
    );
    return libraryEntity ?? null;
  });
}
