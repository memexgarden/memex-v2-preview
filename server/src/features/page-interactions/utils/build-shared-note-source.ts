import { Effect } from "effect";
import type { ContentReferenceSharedNoteSource } from "@app/common/features/page-interactions/types";
import { readEffect } from "~/features/core/utils/read-effect";
import { getEffectiveSharedResourceGrantRole } from "../../core/utils/sharing-access";
import type {
  SharedResourceGrantRow,
  SharedResourceRow,
} from "../../sharing/types";
import type { GetContentReferencesContext } from "./content-references-types";

export function listEffectiveWriterGrants(params: {
  deps: GetContentReferencesContext;
  sharedResource: SharedResourceRow;
}): Effect.Effect<SharedResourceGrantRow[], unknown> {
  const { sharing } = params.deps.storage;
  const { access_mode: accessMode, id } = params.sharedResource;
  return accessMode === "public_link_contribute"
    ? sharing.listActiveGrantsForResource(id)
    : sharing.listActiveWriterGrantsForResource(id);
}

export function buildSharedNoteSourceForContext(params: {
  deps: GetContentReferencesContext;
  sharedResource: SharedResourceRow;
  currentUserGrant?: SharedResourceGrantRow | null;
}): Effect.Effect<ContentReferenceSharedNoteSource | undefined, unknown> {
  return Effect.gen(function* () {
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
      : (params.currentUserGrant?.created_at ??
        params.sharedResource.created_at);
    const writerGrants = yield* listEffectiveWriterGrants({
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
    const profiles = yield* readEffect(() =>
      params.deps.storage.user.getPublicUserProfilesByIds(userIds),
    );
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
  });
}
