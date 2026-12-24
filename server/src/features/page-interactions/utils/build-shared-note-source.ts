import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import type { ContentReferenceSharedNoteSource } from "@app/common/features/page-interactions/types";
import { getEffectiveSharedResourceGrantRole } from "../../core/utils/sharing-access";
import type {
  SharedResourceGrantRow,
  SharedResourceRow,
} from "../../sharing/types";
import type { GetContentReferencesContext } from "./content-references-types";

export async function listEffectiveWriterGrants(params: {
  deps: GetContentReferencesContext;
  sharedResource: SharedResourceRow;
}): Promise<SharedResourceGrantRow[]> {
  if (params.sharedResource.access_mode === "public_link_contribute") {
    return runBoundaryEffect(
      params.deps.storage.sharing.listActiveGrantsForResource(
        params.sharedResource.id,
      ),
    );
  }

  return runBoundaryEffect(
    params.deps.storage.sharing.listActiveWriterGrantsForResource(
      params.sharedResource.id,
    ),
  );
}

export async function buildSharedNoteSourceForContext(params: {
  deps: GetContentReferencesContext;
  sharedResource: SharedResourceRow;
  currentUserGrant?: SharedResourceGrantRow | null;
}): Promise<ContentReferenceSharedNoteSource | undefined> {
  if (
    params.sharedResource.resource_type !== "library_entry" &&
    params.sharedResource.resource_type !== "view" &&
    params.sharedResource.resource_type !== "search_scope"
  ) {
    return undefined;
  }

  const currentUserId = params.deps.userId ?? null;
  const isOwner =
    currentUserId != null &&
    params.sharedResource.owner_user_id === currentUserId;
  const currentUserRole = isOwner
    ? "writer"
    : getEffectiveSharedResourceGrantRole({
        accessMode: params.sharedResource.access_mode,
        grantRole: params.currentUserGrant?.role ?? "viewer",
      });
  const currentUserGrantCreatedAt = isOwner
    ? params.sharedResource.created_at
    : (params.currentUserGrant?.created_at ?? params.sharedResource.created_at);
  const writerGrants = await listEffectiveWriterGrants({
    deps: params.deps,
    sharedResource: params.sharedResource,
  });
  const userIds = [
    ...new Set([
      params.sharedResource.owner_user_id,
      ...(currentUserId != null ? [currentUserId] : []),
      ...writerGrants.map((grant) => grant.grantee_user_id),
    ]),
  ];
  const profiles =
    await params.deps.storage.user.getPublicUserProfilesByIds(userIds);
  const profilesByUserId = new Map(
    profiles.map((profile) => [profile.userId, profile]),
  );
  const ownerProfile =
    profilesByUserId.get(params.sharedResource.owner_user_id) ?? null;
  const currentUserProfile =
    currentUserId != null
      ? (profilesByUserId.get(currentUserId) ?? null)
      : null;
  const currentUserGrantParticipant =
    currentUserId != null &&
    !isOwner &&
    !writerGrants.some((grant) => grant.grantee_user_id === currentUserId)
      ? [
          {
            userId: currentUserId,
            role: currentUserRole,
            name: currentUserProfile?.name ?? null,
            profile: currentUserProfile,
          },
        ]
      : [];

  return {
    sharedResourceId: params.sharedResource.id,
    ownerUserId: params.sharedResource.owner_user_id,
    resourceType: params.sharedResource.resource_type,
    resourceId: params.sharedResource.resource_id,
    viewId: params.sharedResource.view_id,
    externalId: params.sharedResource.external_id,
    accessMode: params.sharedResource.access_mode,
    title: params.sharedResource.title,
    description: params.sharedResource.description,
    metadata: params.sharedResource.metadata,
    createdAt: params.sharedResource.created_at,
    updatedAt: params.sharedResource.updated_at,
    currentUserRole,
    currentUserGrantCreatedAt,
    participants: [
      {
        userId: params.sharedResource.owner_user_id,
        role: "owner",
        name: ownerProfile?.name ?? null,
        profile: ownerProfile,
      },
      ...currentUserGrantParticipant,
      ...writerGrants
        .filter(
          (grant) =>
            grant.grantee_user_id !== params.sharedResource.owner_user_id,
        )
        .map((grant) => {
          const profile = profilesByUserId.get(grant.grantee_user_id) ?? null;
          return {
            userId: grant.grantee_user_id,
            role: getEffectiveSharedResourceGrantRole({
              accessMode: params.sharedResource.access_mode,
              grantRole: grant.role,
            }),
            name: profile?.name ?? null,
            profile,
          };
        }),
    ],
  };
}
