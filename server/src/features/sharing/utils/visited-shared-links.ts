import { Effect } from "effect";
import type {
  ListVisitedSharedSearchLinksOutput,
  SharedSearchScopeDefinition,
  VisitedSharedLinkListItem,
} from "@app/common/features/sharing/types";
import { readEffect } from "~/features/core/utils/read-effect";
import type { SharingStorageInterface } from "../storage/types";
import { normalizeSharedSearchDefinition } from "./shared-search-definition";

export function listVisitedSharedSearchLinks({
  userId,
  sharing,
}: {
  userId: string;
  sharing: Pick<
    SharingStorageInterface,
    | "getShareableContentEntityById"
    | "listSharedResourcesByIds"
    | "listSharedResourceVisitsForUser"
  >;
}): Effect.Effect<ListVisitedSharedSearchLinksOutput, unknown> {
  return Effect.gen(function* () {
    const visits = yield* readEffect((signal) =>
      sharing.listSharedResourceVisitsForUser(userId, signal),
    );
    if (!visits.length) {
      return { links: [] };
    }

    const resources = yield* readEffect((signal) =>
      sharing.listSharedResourcesByIds(
        visits.map((visit) => visit.shared_resource_id),
        signal,
      ),
    );
    const resourcesById = new Map(
      resources
        .filter(
          (resource) =>
            (resource.access_mode === "public_link" ||
              resource.access_mode === "public_link_contribute") &&
            typeof resource.public_token === "string",
        )
        .map((resource) => [resource.id, resource]),
    );

    const items = yield* Effect.forEach(
      visits,
      (visit): Effect.Effect<VisitedSharedLinkListItem | null, unknown> =>
        Effect.gen(function* () {
          const resource = resourcesById.get(visit.shared_resource_id);
          if (!resource) {
            return null;
          }

          if (resource.resource_type === "search_scope") {
            const definition = yield* Effect.try({
              try: () =>
                normalizeSharedSearchDefinition(
                  resource.metadata as SharedSearchScopeDefinition,
                ),
              catch: (error) => error,
            });
            return {
              sharedResourceId: resource.id,
              resourceType: "search_scope" as const,
              alias: visit.alias ?? undefined,
              title: resource.title ?? undefined,
              description: resource.description ?? undefined,
              definition,
              publicToken: resource.public_token as string,
              firstViewedAt: visit.first_viewed_at,
              lastViewedAt: visit.last_viewed_at,
              viewCount: visit.view_count,
            };
          }

          if (
            resource.resource_type === "library_entry" &&
            typeof resource.resource_id === "string"
          ) {
            const contentEntityId = resource.resource_id;
            const contentEntity = yield* readEffect((signal) =>
              sharing.getShareableContentEntityById(
                {
                  ownerUserId: resource.owner_user_id,
                  contentEntityId,
                },
                signal,
              ),
            );

            if (!contentEntity || contentEntity.content_type !== "chatThread") {
              return null;
            }

            return {
              sharedResourceId: resource.id,
              resourceType: "library_entry" as const,
              contentType: "chatThread" as const,
              alias: visit.alias ?? undefined,
              title: resource.title ?? undefined,
              description: resource.description ?? undefined,
              contentId: contentEntity.id,
              publicToken: resource.public_token as string,
              firstViewedAt: visit.first_viewed_at,
              lastViewedAt: visit.last_viewed_at,
              viewCount: visit.view_count,
            };
          }

          return null;
        }),
      { concurrency: "unbounded" },
    );
    const links = items
      .filter((link): link is VisitedSharedLinkListItem => link != null)
      .sort((a, b) => {
        const timeDelta =
          new Date(b.firstViewedAt).getTime() -
          new Date(a.firstViewedAt).getTime();

        if (timeDelta !== 0) {
          return timeDelta;
        }

        return a.sharedResourceId.localeCompare(b.sharedResourceId);
      });

    return { links };
  });
}
