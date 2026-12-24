import { Effect } from "effect";
import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { parseSharedLinkUrl } from "@app/common/features/core/utils/content/shared-link-url";
import type {
  CreateSharedLibraryEntryInviteInput,
  CreateSharedLibraryEntryInviteOutput,
  CreateSharedSearchScopeInput,
  CreateSharedSearchScopeOutput,
  DeleteSharedLibraryEntryLinkInput,
  DeleteSharedLibraryEntryLinkOutput,
  DeleteSharedResourceGrantInput,
  DeleteSharedResourceGrantOutput,
  DeleteSharedSearchLinkInput,
  DeleteSharedSearchLinkOutput,
  DeleteVisitedSharedSearchLinkInput,
  DeleteVisitedSharedSearchLinkOutput,
  EnsureSharedLibraryEntryLinkInput,
  EnsureSharedLibraryEntryLinkOutput,
  ExecuteSharedSearchInput,
  ExecuteSharedSearchOutput,
  GetSharedResourceInput,
  GetSharedResourceOutput,
  GetSharedSearchScopeInput,
  GetSharedSearchScopeOutput,
  ListSharedLibraryEntryLinksInput,
  ListSharedLibraryEntryLinksOutput,
  ListSharedNoteSourcesForContentInput,
  ListSharedNoteSourcesForContentOutput,
  ListSharedResourceGrantsInput,
  ListSharedResourceGrantsOutput,
  ListSharedSearchLinksInput,
  ListSharedSearchLinksOutput,
  ListVisitedSharedSearchLinksInput,
  ListVisitedSharedSearchLinksOutput,
  ResolveSharedInviteInput,
  ResolveSharedInviteOutput,
  SharedResourceGrantRole,
  SharedSearchScopeDefinition,
  UpdateSharedLibraryEntryLinkMetadataInput,
  UpdateSharedLibraryEntryLinkMetadataOutput,
  UpdateSharedLibraryEntryLinkPermissionInput,
  UpdateSharedLibraryEntryLinkPermissionOutput,
  UpdateSharedSearchLinkMetadataInput,
  UpdateSharedSearchLinkMetadataOutput,
  UpdateVisitedSharedSearchLinkAliasInput,
  UpdateVisitedSharedSearchLinkAliasOutput,
} from "@app/common/features/sharing/types";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import { readEffect } from "~/features/core/utils/read-effect";
import {
  ensureSharedLibraryEntryLink,
  listSharedLibraryEntryLinks,
} from "../utils/shared-library-entry-links";
import { listSharedNoteSourcesForContent } from "../utils/shared-note-sources";
import { listVisitedSharedSearchLinks } from "../utils/visited-shared-links";
import { createSharedSearchScope } from "../utils/create-shared-search-scope";
import { openSharedResource } from "../utils/open-shared-resource";
import { resolveSharedSearchAccess } from "../utils/shared-resource-access";
import {
  isSearchContentOutput,
  normalizeSharedSearchDefinition,
} from "../utils/shared-search-definition";
import type { SharedResourceInviteSender } from "../types";
import { sendSharedResourceInvites } from "../utils/send-shared-resource-invites";
import { resolvePublicSharedInvite } from "../utils/sharing-utils";
import { SharedInviteLookupError } from "../utils/shared-invite-lookup-error";
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class SharingLogic extends Logic<
  FunctionHandlerDeps,
  Record<string, never>
> {
  constructor(deps: FunctionHandlerDeps) {
    super({ deps, initialState: {} });
  }

  createSharedLibraryEntryInvite(
    input: CreateSharedLibraryEntryInviteInput,
  ): Effect.Effect<CreateSharedLibraryEntryInviteOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const userId = yield* this.currentUserId();
      const sharedResourceId = input.sharedResourceId?.trim();
      if (!sharedResourceId) {
        return yield* Effect.fail(new Error("Shared resource ID is required"));
      }

      if (input.permission !== "read" && input.permission !== "collaborate") {
        return yield* Effect.fail(new Error("Invite permission is required"));
      }
      const role: SharedResourceGrantRole =
        input.permission === "collaborate" ? "writer" : "viewer";
      const { sharing } = this.deps.storage;
      const sharedResource =
        yield* sharing.getSharedResourceById(sharedResourceId);

      if (
        !sharedResource ||
        sharedResource.owner_user_id !== userId ||
        sharedResource.resource_type !== "library_entry" ||
        sharedResource.access_mode !== "granted"
      ) {
        return yield* Effect.fail(
          new Error("Shared library entry invite is not available"),
        );
      }

      const invite = yield* sharing.createSharedResourceInvite({
        shared_resource_id: sharedResource.id,
        invited_by_user_id: userId,
        invited_email: null,
        invited_email_normalized: null,
        role,
      });

      return { inviteId: invite.id };
    });
  }

  async createSharedSearchScope(
    input: CreateSharedSearchScopeInput,
  ): Promise<CreateSharedSearchScopeOutput> {
    return createSharedSearchScope({
      input,
      userId: this.requireUserId(),
      sharing: this.deps.storage.sharing,
      crypto: this.deps.services.crypto,
      sendSharedResourceInvites: (params) =>
        runBoundaryEffect(this.sendSharedResourceInvites(params)),
    });
  }

  async deleteSharedLibraryEntryLink(
    input: DeleteSharedLibraryEntryLinkInput,
  ): Promise<DeleteSharedLibraryEntryLinkOutput> {
    const userId = this.requireUserId();
    const deleted =
      await this.deps.storage.sharing.deleteOwnedPublicSharedResource({
        sharedResourceId: input.sharedResourceId,
        ownerUserId: userId,
        resourceType: "library_entry",
      });

    if (!deleted) {
      throw new Error("Shared link not found");
    }

    return { success: true };
  }

  deleteSharedResourceGrant(
    input: DeleteSharedResourceGrantInput,
  ): Effect.Effect<DeleteSharedResourceGrantOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const userId = yield* this.currentUserId();
      const sharedResourceId = input.sharedResourceId?.trim();
      const granteeUserId = input.granteeUserId?.trim();
      if (!sharedResourceId || !granteeUserId) {
        return yield* Effect.fail(
          new Error("Shared resource ID and grantee user ID are required"),
        );
      }

      const deleted =
        yield* this.deps.storage.sharing.revokeOwnedSharedResourceGrant({
          sharedResourceId,
          ownerUserId: userId,
          granteeUserId,
        });

      if (!deleted) {
        return yield* Effect.fail(new Error("Shared grant not found"));
      }

      return { success: true as const };
    });
  }

  async deleteSharedSearchLink(
    input: DeleteSharedSearchLinkInput,
  ): Promise<DeleteSharedSearchLinkOutput> {
    const userId = this.requireUserId();
    const deleted =
      await this.deps.storage.sharing.deleteOwnedPublicSharedResource({
        sharedResourceId: input.sharedResourceId,
        ownerUserId: userId,
      });

    if (!deleted) {
      throw new Error("Shared link not found");
    }

    return { success: true };
  }

  async deleteVisitedSharedSearchLink(
    input: DeleteVisitedSharedSearchLinkInput,
  ): Promise<DeleteVisitedSharedSearchLinkOutput> {
    const userId = this.requireUserId();
    const deleted = await this.deps.storage.sharing.deleteSharedResourceVisit({
      userId,
      sharedResourceId: input.sharedResourceId,
    });

    if (!deleted) {
      throw new Error("Visited shared link not found");
    }

    return { success: true };
  }

  async updateSharedLibraryEntryLinkMetadata(
    input: UpdateSharedLibraryEntryLinkMetadataInput,
  ): Promise<UpdateSharedLibraryEntryLinkMetadataOutput> {
    const userId = this.requireUserId();
    const updated =
      await this.deps.storage.sharing.updateOwnedPublicSharedResourceMetadata({
        sharedResourceId: input.sharedResourceId,
        ownerUserId: userId,
        resourceType: "library_entry",
        title: input.title,
        description: input.description,
      });

    if (!updated) {
      throw new Error("Shared link not found");
    }

    return { success: true };
  }

  async updateSharedSearchLinkMetadata(
    input: UpdateSharedSearchLinkMetadataInput,
  ): Promise<UpdateSharedSearchLinkMetadataOutput> {
    const userId = this.requireUserId();
    const updated =
      await this.deps.storage.sharing.updateOwnedPublicSharedResourceMetadata({
        sharedResourceId: input.sharedResourceId,
        ownerUserId: userId,
        title: input.title,
        description: input.description,
      });

    if (!updated) {
      throw new Error("Shared link not found");
    }

    return { success: true };
  }

  async updateSharedLibraryEntryLinkPermission(
    input: UpdateSharedLibraryEntryLinkPermissionInput,
  ): Promise<UpdateSharedLibraryEntryLinkPermissionOutput> {
    const userId = this.requireUserId();
    const sharedResourceId = input.sharedResourceId?.trim();
    if (!sharedResourceId) {
      throw new Error("Shared resource ID is required");
    }

    const accessMode =
      input.permission === "collaborate"
        ? "public_link_contribute"
        : input.permission === "read"
          ? "public_link"
          : input.permission === "invite_required"
            ? "granted"
            : null;

    if (accessMode == null) {
      throw new Error("Permission is required");
    }

    const updated =
      await this.deps.storage.sharing.updateOwnedPublicLibraryEntryAccessMode({
        sharedResourceId,
        ownerUserId: userId,
        accessMode,
      });

    if (!updated) {
      throw new Error("Shared link not found");
    }

    return { accessMode };
  }

  async updateVisitedSharedSearchLinkAlias(
    input: UpdateVisitedSharedSearchLinkAliasInput,
  ): Promise<UpdateVisitedSharedSearchLinkAliasOutput> {
    const userId = this.requireUserId();
    const updated =
      await this.deps.storage.sharing.updateSharedResourceVisitAlias({
        userId,
        sharedResourceId: input.sharedResourceId,
        alias: input.alias,
      });

    if (!updated) {
      throw new Error("Visited shared link not found");
    }

    return { success: true };
  }

  async ensureSharedLibraryEntryLink(
    input: EnsureSharedLibraryEntryLinkInput,
  ): Promise<EnsureSharedLibraryEntryLinkOutput> {
    return ensureSharedLibraryEntryLink({
      input,
      userId: this.requireUserId(),
      sharing: this.deps.storage.sharing,
      crypto: this.deps.services.crypto,
      saveContentEntity: (entity) =>
        this.deps.sharingRuntimeWorkflow.saveContentEntity(entity, this.deps),
    });
  }

  sendSharedResourceInvites(
    params: Parameters<
      SharedResourceInviteSender["sendSharedResourceInvites"]
    >[0],
  ): Effect.Effect<void, unknown> {
    return sendSharedResourceInvites({ ...params, deps: this.deps });
  }

  executeSharedSearch(
    input: ExecuteSharedSearchInput,
  ): Effect.Effect<ExecuteSharedSearchOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (input.token) {
        return yield* this.searchSharedContent(
          {
            publicToken: input.token,
            raw: true,
            tag_ids: input.refinement?.tag_ids,
            contentTypes: input.refinement?.contentTypes,
            timeRange: input.refinement?.timeRange,
            sortBy: input.refinement?.sortBy,
            offset: input.refinement?.offset,
            limit: input.refinement?.limit,
            includeNotes: input.refinement?.includeNotes,
            includeChunkContext: input.refinement?.includeChunkContext,
          },
          this.deps,
        );
      }

      const { ownerUserId, searchInput } = yield* resolveSharedSearchAccess({
        input,
        deps: this.deps,
      });

      return yield* this.searchSharedContent(
        {
          ...searchInput,
          includeChunkContext: input.refinement?.includeChunkContext,
          raw: true,
        },
        { ...this.deps, userId: ownerUserId },
      );
    });
  }

  private searchSharedContent(
    ...[input, deps]: Parameters<
      FunctionHandlerDeps["searchWorkflow"]["searchContentApi"]
    >
  ): Effect.Effect<ExecuteSharedSearchOutput, unknown> {
    // The search reads the request signal itself. A public link can first store
    // a grant, so wait for the search to stop and pass on a failed grant.
    return this.write(() =>
      this.deps.searchWorkflow.searchContentApi(input, deps),
    ).pipe(
      Effect.flatMap((output) =>
        isSearchContentOutput(output)
          ? Effect.succeed(output)
          : Effect.fail(
              new Error("Shared search returned an unexpected response"),
            ),
      ),
    );
  }

  getSharedSearchScope(
    input: GetSharedSearchScopeInput,
  ): Effect.Effect<GetSharedSearchScopeOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { sharing } = this.deps.storage;
      const { userId } = this.deps;
      const { sharedResource } = yield* resolveSharedSearchAccess({
        input,
        deps: this.deps,
      });

      if (userId) {
        yield* this.write(() =>
          sharing.recordSharedResourceVisit({
            userId,
            sharedResourceId: sharedResource.id,
          }),
        );
      }

      const tagEntities = yield* readEffect(() =>
        sharing.getOwnerTagEntitiesByIds({
          ownerUserId: sharedResource.owner_user_id,
          tagIds: sharedResource.metadata.tag_ids ?? [],
        }),
      );

      return {
        resourceType: "search_scope" as const,
        sharedResourceId: sharedResource.id,
        ownerUserId: sharedResource.owner_user_id,
        accessMode: sharedResource.access_mode,
        title: sharedResource.title ?? undefined,
        description: sharedResource.description ?? undefined,
        definition: sharedResource.metadata,
        tagEntities,
      };
    });
  }

  listSharedSearchLinks(
    _input: ListSharedSearchLinksInput,
  ): Effect.Effect<ListSharedSearchLinksOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const userId = yield* this.currentUserId();
      const resources =
        yield* this.deps.storage.sharing.listOwnedPublicSharedResources({
          ownerUserId: userId,
          resourceType: "search_scope",
        });

      return yield* Effect.try({
        try: () => ({
          links: resources
            .filter((resource) => typeof resource.public_token === "string")
            .map((resource) => ({
              sharedResourceId: resource.id,
              title: resource.title ?? undefined,
              description: resource.description ?? undefined,
              definition: normalizeSharedSearchDefinition(
                resource.metadata as SharedSearchScopeDefinition,
              ),
              createdAt: resource.created_at,
              publicToken: resource.public_token as string,
            })),
        }),
        catch: (error) => error,
      });
    });
  }

  listSharedResourceGrants(
    input: ListSharedResourceGrantsInput,
  ): Effect.Effect<ListSharedResourceGrantsOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const userId = yield* this.currentUserId();
      const sharedResourceId = input.sharedResourceId?.trim();
      if (!sharedResourceId) {
        return yield* Effect.fail(new Error("Shared resource ID is required"));
      }

      const sharedResource =
        yield* this.deps.storage.sharing.getSharedResourceById(
          sharedResourceId,
        );
      if (
        !sharedResource ||
        sharedResource.owner_user_id !== userId ||
        !["library_entry", "view"].includes(sharedResource.resource_type)
      ) {
        return yield* Effect.fail(new Error("Shared link not found"));
      }

      const grants =
        yield* this.deps.storage.sharing.listActiveGrantsForResource(
          sharedResourceId,
        );
      const profiles = yield* readEffect(() =>
        this.deps.storage.user.getPublicUserProfilesByIds(
          grants.map((grant) => grant.grantee_user_id),
        ),
      );
      const profilesByUserId = new Map(
        profiles.map((profile) => [profile.userId, profile]),
      );

      return {
        grants: grants.map((grant) => {
          const profile = profilesByUserId.get(grant.grantee_user_id);
          return {
            grantId: grant.id,
            userId: grant.grantee_user_id,
            role: grant.role as SharedResourceGrantRole,
            name: profile?.name ?? null,
            profile: profile ?? null,
          };
        }),
      };
    });
  }

  listSharedLibraryEntryLinks(
    input: ListSharedLibraryEntryLinksInput,
  ): Effect.Effect<ListSharedLibraryEntryLinksOutput, unknown> {
    return this.currentUserId().pipe(
      Effect.flatMap((userId) =>
        listSharedLibraryEntryLinks({
          input,
          userId,
          sharing: this.deps.storage.sharing,
        }),
      ),
    );
  }

  listVisitedSharedSearchLinks(
    _input: ListVisitedSharedSearchLinksInput,
  ): Effect.Effect<ListVisitedSharedSearchLinksOutput, unknown> {
    return this.currentUserId().pipe(
      Effect.flatMap((userId) =>
        listVisitedSharedSearchLinks({
          userId,
          sharing: this.deps.storage.sharing,
        }),
      ),
    );
  }

  listSharedNoteSourcesForContent(
    input: ListSharedNoteSourcesForContentInput,
  ): Effect.Effect<ListSharedNoteSourcesForContentOutput, unknown> {
    return this.currentUserId().pipe(
      Effect.flatMap((currentUserId) =>
        listSharedNoteSourcesForContent({
          input,
          currentUserId,
          sharing: this.deps.storage.sharing,
          user: this.deps.storage.user,
        }),
      ),
    );
  }

  resolveSharedInvite(
    input: ResolveSharedInviteInput,
  ): Effect.Effect<ResolveSharedInviteOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const key = yield* Effect.try({
        try: () => {
          const rawKey = input.key?.trim();
          return rawKey
            ? (parseSharedLinkUrl(rawKey)?.inviteToken ?? rawKey)
            : "";
        },
        catch: (error) => error,
      });
      if (!key) {
        return yield* Effect.fail(
          new SharedInviteLookupError(
            "Shared invite key is required",
            "SHARED_INVITE_KEY_REQUIRED",
          ),
        );
      }

      const publicResource = yield* this.write(() =>
        resolvePublicSharedInvite({
          publicToken: key,
          deps: this.deps,
          createGrantForRequester: true,
        }),
      );
      if (publicResource) {
        return publicResource;
      }

      if (UUID_PATTERN.test(key)) {
        const invite =
          yield* this.deps.storage.sharing.getActiveSharedResourceInviteById(
            key,
          );
        if (invite) {
          return {
            kind: "shared_resource_invite" as const,
            inviteId: invite.id,
          };
        }
      }

      return yield* Effect.fail(
        new SharedInviteLookupError(
          "Shared invite not found",
          "SHARED_INVITE_NOT_FOUND",
        ),
      );
    });
  }

  async getSharedResource(
    input: GetSharedResourceInput,
  ): Promise<GetSharedResourceOutput> {
    return openSharedResource({
      input,
      deps: this.deps,
      pageInteractions: this.deps.storage.pageInteractions,
    });
  }

  /** A write that has started finishes and reports its failure. */
  private write<T>(run: () => Promise<T>): Effect.Effect<T, unknown> {
    return Effect.uninterruptible(
      Effect.tryPromise({ try: run, catch: (error) => error }),
    );
  }

  private currentUserId() {
    return Effect.try({
      try: () => this.requireUserId(),
      catch: (error) => error,
    });
  }

  private requireUserId(): string {
    if (!this.deps.userId) {
      throw new Error("User not authenticated");
    }
    return this.deps.userId;
  }
}
