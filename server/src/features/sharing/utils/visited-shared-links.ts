import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import type {
  ListVisitedSharedSearchLinksOutput,
  SharedSearchScopeDefinition,
  VisitedSharedLinkListItem,
} from "@app/common/features/sharing/types";
import type { SharingStorageInterface } from "../storage/types";
import { normalizeSharedSearchDefinition } from "./shared-search-definition";

export async function listVisitedSharedSearchLinks({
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
}): Promise<ListVisitedSharedSearchLinksOutput> {
  const visits = await runBoundaryEffect(
    sharing.listSharedResourceVisitsForUser(userId),
  );
  if (!visits.length) {
    return { links: [] };
  }

  const resources = await runBoundaryEffect(
    sharing.listSharedResourcesByIds(
      visits.map((visit) => visit.shared_resource_id),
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

  const links = (
    await Promise.all(
      visits.map(async (visit): Promise<VisitedSharedLinkListItem | null> => {
        const resource = resourcesById.get(visit.shared_resource_id);
        if (!resource) {
          return null;
        }

        if (resource.resource_type === "search_scope") {
          return {
            sharedResourceId: resource.id,
            resourceType: "search_scope",
            alias: visit.alias ?? undefined,
            title: resource.title ?? undefined,
            description: resource.description ?? undefined,
            definition: normalizeSharedSearchDefinition(
              resource.metadata as SharedSearchScopeDefinition,
            ),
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
          const contentEntity = await runBoundaryEffect(
            sharing.getShareableContentEntityById({
              ownerUserId: resource.owner_user_id,
              contentEntityId: resource.resource_id,
            }),
          );

          if (!contentEntity || contentEntity.content_type !== "chatThread") {
            return null;
          }

          return {
            sharedResourceId: resource.id,
            resourceType: "library_entry",
            contentType: "chatThread",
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
    )
  )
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
}
