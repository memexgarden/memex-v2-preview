import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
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

export async function openSharedResource({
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
}): Promise<GetSharedResourceOutput> {
  const { sharedResource } = await runBoundaryEffect(
    resolveSharedResourceAccess({ input, deps }),
  );

  if (deps.userId) {
    await deps.storage.sharing.recordSharedResourceVisit({
      userId: deps.userId,
      sharedResourceId: sharedResource.id,
    });
  }

  if (sharedResource.resource_type === "search_scope") {
    const { sharedResource: searchResource } = await runBoundaryEffect(
      resolveSharedSearchAccess({ input, deps }),
    );

    const tagIds = searchResource.metadata.tag_ids ?? [];
    const tagEntities = await deps.storage.sharing.getOwnerTagEntitiesByIds({
      ownerUserId: searchResource.owner_user_id,
      tagIds,
    });

    return {
      resourceType: "search_scope",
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
  } = await resolveSharedLibraryEntryAccess({
    input,
    deps,
  });

  const rootEntity = await getRootLibraryEntryEntityForSharing({
    pageInteractions,
    ownerUserId,
    contentId: libraryEntry.content_id,
  });

  if (!rootEntity || rootEntity.type !== contentType) {
    throw new Error("Shared library entry not found");
  }

  if (contentType === "chatThread") {
    // The direct read has no messages, because they have their own table. The
    // complete entity also has the tags of the owner, so take only its messages.
    const [completeThread] = await pageInteractions.getContentEntitiesByIds(
      [libraryEntry.content_id],
      { user_id: ownerUserId },
    );
    if (!completeThread) {
      throw new Error("Shared library entry not found");
    }
    const referenceEntities =
      await getHydrationReferenceEntitiesForSharedThread({
        sharing: deps.storage.sharing,
        pageInteractions,
        ownerUserId,
        contentId: libraryEntry.content_id,
      });

    return {
      resourceType: "library_entry",
      sharedResourceId: libraryResource.id,
      ownerUserId,
      accessMode: libraryResource.access_mode,
      title: libraryResource.title ?? undefined,
      description: libraryResource.description ?? undefined,
      contentType: "chatThread",
      entities: [
        toSharedChatThread(
          rootEntity,
          (completeThread as ChatThreadEntity).messages,
        ),
        ...referenceEntities.filter(
          (entity): entity is ContentEntity => entity.id !== rootEntity.id,
        ),
      ],
    };
  }

  return {
    resourceType: "library_entry",
    sharedResourceId: libraryResource.id,
    ownerUserId,
    accessMode: libraryResource.access_mode,
    title: libraryResource.title ?? undefined,
    description: libraryResource.description ?? undefined,
    libraryEntryId: libraryEntry.id,
    ownerLibraryEntryId,
    contentId: libraryEntry.content_id,
    contentType,
  };
}

async function getHydrationReferenceEntitiesForSharedThread({
  sharing,
  pageInteractions,
  ...params
}: {
  ownerUserId: string;
  contentId: string;
  sharing: Pick<SharingStorageInterface, "getContentEntityReferenceContentIds">;
  pageInteractions: Pick<
    PageInteractionsStorage,
    "getDirectContentEntitiesByIds"
  >;
}): Promise<ContentEntity[]> {
  const directReferenceContentIds = await runBoundaryEffect(
    sharing.getContentEntityReferenceContentIds({
      contentEntityId: params.contentId,
    }),
  );
  const lookupIds = Array.from(new Set(directReferenceContentIds));

  if (lookupIds.length === 0) {
    return [];
  }

  const hydratedEntities = await getContentEntitiesByAnyIdsForSharing({
    pageInteractions,
    ownerUserId: params.ownerUserId,
    lookupIds,
  });
  const youtubeTargetIds = Array.from(
    new Set(
      hydratedEntities.flatMap((entity) => {
        if (entity.type !== "selector") {
          return [];
        }

        const selector = entity as SelectorEntity;
        if (
          !isVideoTranscriptSelectorType(selector.selector_type) &&
          !YOUTUBE_SELECTOR_TYPES.has(selector.selector_type)
        ) {
          return [];
        }

        return typeof selector.target_id === "string"
          ? [selector.target_id]
          : [];
      }),
    ),
  );
  const flattenedYouTubeTargets =
    youtubeTargetIds.length > 0
      ? await getContentEntitiesByAnyIdsForSharing({
          pageInteractions,
          ownerUserId: params.ownerUserId,
          lookupIds: youtubeTargetIds,
        })
      : [];

  return [...hydratedEntities, ...flattenedYouTubeTargets].filter(
    (entity) => !isOwnedChatThreadSummarySelector(entity, params.ownerUserId),
  );
}

async function getContentEntitiesByAnyIdsForSharing({
  pageInteractions,
  ...params
}: {
  ownerUserId: string;
  lookupIds: string[];
  pageInteractions: Pick<
    PageInteractionsStorage,
    "getDirectContentEntitiesByIds"
  >;
}): Promise<ContentEntity[]> {
  return pageInteractions.getDirectContentEntitiesByIds(params.lookupIds, {
    user_id: params.ownerUserId,
    includeHtml: false,
    includeSelectors: true,
  });
}

async function getRootLibraryEntryEntityForSharing({
  pageInteractions,
  ...params
}: {
  ownerUserId: string;
  contentId: string;
  pageInteractions: Pick<
    PageInteractionsStorage,
    "getContentEntitiesByIds" | "getDirectContentEntitiesByIds"
  >;
}): Promise<ContentEntity | null> {
  const [directEntity] = await pageInteractions.getDirectContentEntitiesByIds(
    [params.contentId],
    {
      user_id: params.ownerUserId,
    },
  );

  if (directEntity) {
    return directEntity;
  }

  const [libraryEntity] = await pageInteractions.getContentEntitiesByIds(
    [params.contentId],
    {
      user_id: params.ownerUserId,
    },
  );

  return libraryEntity ?? null;
}
