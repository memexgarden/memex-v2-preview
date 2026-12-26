import { Effect } from "effect";
import type {
  ListSharedNoteSourcesForContentInput,
  ListSharedNoteSourcesForContentOutput,
  SharedNoteSourceListItem,
  SharedResourceGrantRole,
} from "@app/common/features/sharing/types";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import { getEffectiveSharedResourceGrantRole } from "../../core/utils/sharing-access";
import type {
  SharedContentType,
  SharingStorageInterface,
} from "../storage/types";

const PAGE_COPY_TYPES: SharedContentType[] = ["web", "substack"];

export function listSharedNoteSourcesForContent({
  input,
  currentUserId,
  sharing,
  user,
}: {
  input: ListSharedNoteSourcesForContentInput;
  currentUserId: string;
  sharing: Pick<
    SharingStorageInterface,
    | "getContentEntityIdentity"
    | "listActiveGrantsForResources"
    | "listGrantedLibraryEntryResourcesForContent"
    | "listGrantedLibraryEntryResourcesForExternalId"
    | "listGrantedViewResources"
    | "listOwnedLibraryEntryResourcesForContent"
    | "listOwnedLibraryEntryResourcesForExternalId"
    | "listOwnedViewResources"
  >;
  user: Pick<
    FunctionHandlerDeps["storage"]["user"],
    "getPublicUserProfilesByIds"
  >;
}): Effect.Effect<ListSharedNoteSourcesForContentOutput, unknown> {
  return Effect.gen(function* () {
    const contentId = input?.contentId?.trim();
    if (!contentId) {
      return yield* Effect.fail(new Error("Content ID is required"));
    }

    const content = isUuidString(contentId)
      ? yield* sharing.getContentEntityIdentity(contentId)
      : null;
    const externalId = input.externalId?.trim() || content?.externalId;
    // A share names stored content. For content that is not stored, only the
    // copy of the same page in another account can have a share.
    const contentTypes = content ? [content.type] : PAGE_COPY_TYPES;
    const grantedResources = externalId
      ? yield* sharing.listGrantedLibraryEntryResourcesForExternalId({
          granteeUserId: currentUserId,
          externalId,
          contentTypes,
        })
      : yield* sharing.listGrantedLibraryEntryResourcesForContent({
          granteeUserId: currentUserId,
          contentId,
        });
    const ownedResources = externalId
      ? yield* sharing.listOwnedLibraryEntryResourcesForExternalId({
          ownerUserId: currentUserId,
          externalId,
          contentTypes,
        })
      : yield* sharing.listOwnedLibraryEntryResourcesForContent({
          ownerUserId: currentUserId,
          contentId,
        });
    const ownedViewResources = yield* sharing.listOwnedViewResources({
      ownerUserId: currentUserId,
    });
    const grantedViewResources = yield* sharing.listGrantedViewResources({
      granteeUserId: currentUserId,
    });
    const sourceEntries = [
      ...ownedResources.map((sharedResource) => ({
        sharedResource,
        currentUserRole: "writer" as SharedResourceGrantRole,
        currentUserGrantCreatedAt: sharedResource.created_at,
      })),
      ...ownedViewResources.map((sharedResource) => ({
        sharedResource,
        currentUserRole: "writer" as SharedResourceGrantRole,
        currentUserGrantCreatedAt: sharedResource.created_at,
      })),
      ...grantedResources
        .filter(
          ({ sharedResource }) =>
            sharedResource.owner_user_id !== currentUserId,
        )
        .map(({ grant, sharedResource }) => ({
          sharedResource,
          currentUserRole: getEffectiveSharedResourceGrantRole({
            accessMode: sharedResource.access_mode,
            grantRole: grant.role as SharedResourceGrantRole,
          }),
          currentUserGrantCreatedAt: grant.created_at,
        })),
      ...grantedViewResources
        .filter(
          ({ sharedResource }) =>
            sharedResource.owner_user_id !== currentUserId,
        )
        .map(({ grant, sharedResource }) => ({
          sharedResource,
          currentUserRole: getEffectiveSharedResourceGrantRole({
            accessMode: sharedResource.access_mode,
            grantRole: grant.role as SharedResourceGrantRole,
          }),
          currentUserGrantCreatedAt: grant.created_at,
        })),
    ];

    const sharedResourceIds = sourceEntries.map(
      ({ sharedResource }) => sharedResource.id,
    );
    const sharedResourcesById = new Map(
      sourceEntries.map(({ sharedResource }) => [
        sharedResource.id,
        sharedResource,
      ]),
    );
    const grants = (yield* sharing.listActiveGrantsForResources(
      sharedResourceIds,
    )).filter((grant) => {
      const sharedResource = sharedResourcesById.get(grant.shared_resource_id);
      return (
        sharedResource?.access_mode === "public_link_contribute" ||
        grant.role === "writer"
      );
    });
    const userIds = [
      ...new Set([
        ...sourceEntries.map(({ sharedResource }) => {
          return sharedResource.owner_user_id;
        }),
        ...sourceEntries
          .filter(
            ({ sharedResource }) =>
              sharedResource.owner_user_id !== currentUserId,
          )
          .map(() => currentUserId),
        ...grants.map((grant) => grant.grantee_user_id),
      ]),
    ];
    const profiles = yield* user.getPublicUserProfilesByIds(userIds);
    const profilesByUserId = new Map(
      profiles.map((profile) => [profile.userId, profile]),
    );
    const grantsBySharedResourceId = new Map<string, typeof grants>();

    for (const grant of grants) {
      const existing = grantsBySharedResourceId.get(grant.shared_resource_id);
      if (existing) {
        existing.push(grant);
      } else {
        grantsBySharedResourceId.set(grant.shared_resource_id, [grant]);
      }
    }

    const sources: SharedNoteSourceListItem[] = sourceEntries.map(
      ({ currentUserGrantCreatedAt, currentUserRole, sharedResource }) => {
        const resourceGrants =
          grantsBySharedResourceId.get(sharedResource.id) ?? [];
        const ownerProfile =
          profilesByUserId.get(sharedResource.owner_user_id) ?? null;
        const currentUserProfile = profilesByUserId.get(currentUserId) ?? null;
        const currentUserGrantParticipant =
          sharedResource.owner_user_id === currentUserId ||
          resourceGrants.some(
            (resourceGrant) => resourceGrant.grantee_user_id === currentUserId,
          )
            ? []
            : [
                {
                  userId: currentUserId,
                  role: currentUserRole,
                  name: currentUserProfile?.name ?? null,
                  profile: currentUserProfile,
                },
              ];

        return {
          sharedResourceId: sharedResource.id,
          ownerUserId: sharedResource.owner_user_id,
          resourceType: sharedResource.resource_type,
          resourceId: sharedResource.resource_id,
          viewId: sharedResource.view_id,
          externalId: sharedResource.external_id,
          accessMode: sharedResource.access_mode,
          title: sharedResource.title,
          description: sharedResource.description,
          metadata: sharedResource.metadata,
          createdAt: sharedResource.created_at,
          updatedAt: sharedResource.updated_at,
          currentUserRole,
          currentUserGrantCreatedAt,
          participants: [
            {
              userId: sharedResource.owner_user_id,
              role: "owner",
              name: ownerProfile?.name ?? null,
              profile: ownerProfile,
            },
            ...currentUserGrantParticipant,
            ...resourceGrants
              .filter(
                (resourceGrant) =>
                  resourceGrant.grantee_user_id !==
                  sharedResource.owner_user_id,
              )
              .map((resourceGrant) => {
                const profile =
                  profilesByUserId.get(resourceGrant.grantee_user_id) ?? null;

                return {
                  userId: resourceGrant.grantee_user_id,
                  role: getEffectiveSharedResourceGrantRole({
                    accessMode: sharedResource.access_mode,
                    grantRole: resourceGrant.role as SharedResourceGrantRole,
                  }),
                  name: profile?.name ?? null,
                  profile,
                };
              }),
          ],
        };
      },
    );

    return { sources };
  });
}
