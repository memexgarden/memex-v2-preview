import { Effect } from "effect";
import {
  collectViewExpressionTagIds,
  type ListViewsOutput,
} from "@app/common/features/views/types";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import { readEffect } from "~/features/core/utils/read-effect";
import { viewRowToEntity } from "../storage/views-storage";
import type { ViewsStorageInterface } from "../storage/types";
import { buildViewAccessSummary, isPublicLinkAccessMode } from "./view-helpers";

/** The views that a user owns or can open through a grant. */
export function listViews({
  userId,
  views: viewsStorage,
  sharing,
  user,
}: {
  userId: string;
  views: Pick<
    ViewsStorageInterface,
    | "listGrantedViewResources"
    | "listOwnedViews"
    | "listSharedResourcesForViews"
    | "listTagEntities"
  >;
  sharing: Pick<
    FunctionHandlerDeps["storage"]["sharing"],
    "listActiveGrantsForResources"
  >;
  user: Pick<
    FunctionHandlerDeps["storage"]["user"],
    "getPublicUserProfilesByIds"
  >;
}): Effect.Effect<ListViewsOutput, unknown> {
  return Effect.gen(function* () {
    const [ownedViews, grantedViews] = yield* Effect.all(
      [
        readEffect((signal) => viewsStorage.listOwnedViews(userId, signal)),
        readEffect((signal) =>
          viewsStorage.listGrantedViewResources(userId, signal),
        ),
      ],
      { concurrency: "unbounded" },
    );

    const viewsById = new Map<string, ListViewsOutput["views"][number]>();
    for (const view of ownedViews) {
      viewsById.set(view.id, {
        ...viewRowToEntity(view),
        accessRole: "owner",
        access: {
          ownerUserId: view.user_id,
          writeUserIds: [],
          readUserIds: [],
        },
      });
    }
    for (const granted of grantedViews) {
      if (viewsById.has(granted.view.id)) continue;
      viewsById.set(granted.view.id, {
        ...viewRowToEntity(granted.view),
        accessRole: granted.grant.role,
        access: {
          ownerUserId: granted.view.user_id,
          writeUserIds: [],
          readUserIds: [],
        },
      });
    }

    const views = [...viewsById.values()];
    const tagIds = views.flatMap((view) =>
      collectViewExpressionTagIds(view.scope.expression),
    );
    const sharedResources = yield* readEffect((signal) =>
      viewsStorage.listSharedResourcesForViews(
        views.map((view) => view.id),
        signal,
      ),
    );
    const sharedResourcesByViewId = new Map<string, typeof sharedResources>();
    for (const resource of sharedResources) {
      if (resource.view_id == null) continue;
      const resources = sharedResourcesByViewId.get(resource.view_id);
      if (resources) {
        resources.push(resource);
      } else {
        sharedResourcesByViewId.set(resource.view_id, [resource]);
      }
    }
    const grants = yield* readEffect((signal) =>
      sharing.listActiveGrantsForResources(
        sharedResources.map((resource) => resource.id),
        signal,
      ),
    );
    const profiles = yield* readEffect(() =>
      user.getPublicUserProfilesByIds(
        grants.map((grant) => grant.grantee_user_id),
      ),
    );
    const profilesByUserId = new Map(
      profiles.map((profile) => [profile.userId, profile]),
    );
    const ownerProfiles = yield* readEffect(() =>
      user.getPublicUserProfilesByIds(views.map((view) => view.userId)),
    );
    const ownerProfilesByUserId = new Map(
      ownerProfiles.map((profile) => [profile.userId, profile]),
    );
    const grantsBySharedResourceId = new Map<
      string,
      NonNullable<ListViewsOutput["views"][number]["sharing"]>["grants"]
    >();
    const grantsByViewId = new Map<string, typeof grants>();
    const resourceViewIdsById = new Map(
      sharedResources.map((resource) => [resource.id, resource.view_id]),
    );
    for (const grant of grants) {
      const profile = profilesByUserId.get(grant.grantee_user_id);
      const current = grantsBySharedResourceId.get(grant.shared_resource_id);
      const nextGrant = {
        grantId: grant.id,
        userId: grant.grantee_user_id,
        role: grant.role,
        name: profile?.name ?? null,
        profile: profile ?? null,
      };
      if (current) {
        current.push(nextGrant);
      } else {
        grantsBySharedResourceId.set(grant.shared_resource_id, [nextGrant]);
      }

      const viewId = resourceViewIdsById.get(grant.shared_resource_id);
      if (!viewId) continue;
      const viewGrants = grantsByViewId.get(viewId);
      if (viewGrants) {
        viewGrants.push(grant);
      } else {
        grantsByViewId.set(viewId, [grant]);
      }
    }

    const tagEntities = yield* readEffect((signal) =>
      viewsStorage.listTagEntities(tagIds, signal),
    );

    return {
      views: views.map((view) => {
        const resources = sharedResourcesByViewId.get(view.id) ?? [];
        const primarySharedResource = resources[0];
        const access = buildViewAccessSummary({
          ownerUserId: view.userId,
          grants: grantsByViewId.get(view.id) ?? [],
        });
        if (!primarySharedResource) {
          return {
            ...view,
            access,
            ownerProfile: ownerProfilesByUserId.get(view.userId) ?? null,
          };
        }
        const links = resources
          .filter((resource) => isPublicLinkAccessMode(resource.access_mode))
          .map((resource) => ({
            sharedResourceId: resource.id,
            accessMode: resource.access_mode,
            publicToken:
              view.accessRole === "owner"
                ? (resource.public_token ?? undefined)
                : undefined,
            createdAt: resource.created_at,
            grants: grantsBySharedResourceId.get(resource.id) ?? [],
          }));

        return {
          ...view,
          access,
          ownerProfile: ownerProfilesByUserId.get(view.userId) ?? null,
          sharing: {
            sharedResourceId: primarySharedResource.id,
            accessMode: primarySharedResource.access_mode,
            publicToken:
              view.accessRole === "owner"
                ? (primarySharedResource.public_token ?? undefined)
                : undefined,
            grants:
              grantsBySharedResourceId.get(primarySharedResource.id) ?? [],
            links,
          },
        };
      }),
      tagEntities,
    };
  });
}
