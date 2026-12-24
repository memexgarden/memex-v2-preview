import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import { Logic } from "@app/common/features/core/logic/logic";
import {
  type AddContentToViewInput,
  type AddContentToViewOutput,
  type CreateViewInput,
  type CreateViewOutput,
  type DeleteSharedViewLinkInput,
  type DeleteSharedViewLinkOutput,
  type DeleteViewInput,
  type DeleteViewOutput,
  type ExecuteViewSearchInput,
  type ExecuteViewSearchOutput,
  type GetViewInput,
  type GetViewOutput,
  type JoinViewInput,
  type JoinViewOutput,
  type ListViewsOutput,
  type RemoveContentFromViewInput,
  type RemoveContentFromViewOutput,
  type ShareViewInput,
  type ShareViewOutput,
  type UpdateViewInput,
  type UpdateViewOutput,
  type ViewAccessRole,
  type ViewExpression,
  type ViewScopeV1,
  collectViewExpressionTagIds,
} from "@app/common/features/views/types";
import { normalizeViewConfiguration } from "@app/common/features/views/utils/normalize";
import {
  generateSecretToken,
  hashSecretToken,
} from "@app/common/features/core/utils/secret-token";
import type { TablesInsert } from "@app/common/features/core/database/database.types";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import type { ViewSearchContext } from "../types";
import { type ViewRow, viewRowToEntity } from "../storage/views-storage";
import type { ViewAccess } from "../utils/view-read-access-cache";

import {
  assertCompiledViewExpression,
  buildViewAccessSummary,
  isPublicLinkAccessMode,
  normalizeFavicon,
  requireUserId,
  requireViewsStorage,
} from "../utils/view-helpers";
import { resolveAddTagIds } from "../utils/resolve-add-tag-ids";
import { searchWithinView } from "../utils/search-within-view";

type ViewsLogicDeps = {
  db: FunctionHandlerDeps["db"];
  storage: Pick<
    FunctionHandlerDeps["storage"],
    "views" | "sharing" | "user" | "searchQdrant"
  >;
  services: Pick<FunctionHandlerDeps["services"], "crypto">;
  resolveViewAccessById: (
    userId: string | null,
    viewId?: string,
  ) => Promise<ViewAccess>;
  searchWorkflow: Pick<
    FunctionHandlerDeps["searchWorkflow"],
    "resolveViewExpressionContentEntityIds"
  >;
  sharingRuntimeWorkflow: Pick<
    FunctionHandlerDeps["sharingRuntimeWorkflow"],
    "normalizeInviteEmails" | "publicSharedResourceContributeGrantRole"
  >;
};

export class ViewsLogic extends Logic<ViewsLogicDeps, Record<string, never>> {
  constructor(deps: ViewsLogicDeps) {
    super({ deps, initialState: {} });
  }

  private viewsStorage() {
    return requireViewsStorage(this.deps.storage.views);
  }

  private async resolvePublicTokenViewAccess(input: {
    token: string;
    createGrant?: boolean;
    requestedRole?: JoinViewInput["role"];
    userId: string | null;
  }): Promise<ViewAccess> {
    const tokenHash = await hashSecretToken(
      this.deps.services.crypto,
      input.token,
    );
    const sharedResource = await runBoundaryEffect(
      this.deps.storage.sharing.getSharedResourceByPublicTokenHash(tokenHash),
    );
    if (
      !sharedResource ||
      sharedResource.resource_type !== "view" ||
      sharedResource.view_id == null ||
      sharedResource.public_token_hash !== tokenHash
    ) {
      throw new Error("Invalid view token");
    }
    if (!isPublicLinkAccessMode(sharedResource.access_mode)) {
      throw new Error("A valid public view token is required");
    }

    const view = await this.viewsStorage().getViewById(sharedResource.view_id);
    if (!view) {
      throw new Error("View not found");
    }

    const maxAccessRole =
      sharedResource.access_mode === "public_link_contribute"
        ? this.deps.sharingRuntimeWorkflow
            .publicSharedResourceContributeGrantRole
        : "viewer";
    const requestedRole = input.requestedRole ?? maxAccessRole;
    if (requestedRole === "writer" && maxAccessRole !== "writer") {
      throw new Error("Collaborator access is not enabled for this view");
    }

    if (input.createGrant) {
      const userId = requireUserId(input.userId);
      await this.deps.storage.sharing.createSharedResourceGrantIfAbsent({
        sharedResourceId: sharedResource.id,
        granteeUserId: userId,
        role: requestedRole,
      });
    }

    return {
      view: viewRowToEntity(view),
      executableScope: view.scope as ViewScopeV1,
      accessRole: requestedRole,
      sharedResourceId: sharedResource.id,
      accessMode: sharedResource.access_mode,
    };
  }

  private async resolveViewAccess(input: {
    viewId?: string;
    token?: string;
    createPublicGrant?: boolean;
    userId: string | null;
  }): Promise<ViewAccess> {
    if (input.token) {
      return this.resolvePublicTokenViewAccess({
        token: input.token,
        createGrant: input.createPublicGrant ?? false,
        userId: input.userId,
      });
    }

    return this.deps.resolveViewAccessById(input.userId, input.viewId);
  }

  private assertCanAdd(accessRole: ViewAccessRole): void {
    if (accessRole !== "owner" && accessRole !== "writer") {
      throw new Error("Add access is required for this view");
    }
  }

  async contentEntityMatchesView(input: {
    view: ViewRow;
    contentEntityId: string;
  }): Promise<boolean> {
    const expression = (input.view.scope as ViewScopeV1).expression;
    assertCompiledViewExpression(expression);
    const matchingContentEntityIds =
      await this.deps.searchWorkflow.resolveViewExpressionContentEntityIds({
        viewId: input.view.id,
        viewOwnerId: input.view.user_id,
        expression,
        restrictToContentEntityId: input.contentEntityId,
      });
    return matchingContentEntityIds.includes(input.contentEntityId);
  }

  async createView(
    input: CreateViewInput,
    actorId: string | null,
  ): Promise<CreateViewOutput> {
    const userId = requireUserId(actorId);
    const title = input.title.trim();
    if (!title) {
      throw new Error("View title is required");
    }

    const configuration = normalizeViewConfiguration({
      scope: input.scope,
      aiFilters: input.aiFilters,
    });

    const view = await this.viewsStorage().createViewWithAi({
      userId,
      title,
      description: input.description?.trim() ?? "",
      favicon: normalizeFavicon(input.favicon),
      editorScope: configuration.scope,
      aiFilters: configuration.aiFilters,
    });

    return {
      view: viewRowToEntity(view),
    };
  }

  async updateView(
    input: UpdateViewInput,
    actorId: string | null,
  ): Promise<UpdateViewOutput> {
    const userId = requireUserId(actorId);
    const current = await this.viewsStorage().getViewById(input.viewId);
    if (!current || current.user_id !== userId) {
      throw new Error("View not found");
    }

    let title: string | undefined;
    if (input.title != null) {
      title = input.title.trim();
      if (!title) {
        throw new Error("View title is required");
      }
    }

    const configuration = normalizeViewConfiguration({
      scope: input.scope ?? (current.editor_scope as unknown as ViewScopeV1),
      aiFilters:
        input.aiFilters ??
        (current.ai_filters as unknown as NonNullable<
          UpdateViewInput["aiFilters"]
        >),
    });

    const view = await this.viewsStorage().updateViewWithAi({
      viewId: input.viewId,
      ownerUserId: userId,
      expectedRevision: input.expectedRevision ?? current.revision,
      title,
      description: input.description?.trim(),
      favicon:
        input.favicon != null ? normalizeFavicon(input.favicon) : undefined,
      editorScope: configuration.scope,
      aiFilters: configuration.aiFilters,
    });

    return {
      view: viewRowToEntity(view),
    };
  }

  async deleteView(
    input: DeleteViewInput,
    actorId: string | null,
  ): Promise<DeleteViewOutput> {
    const userId = requireUserId(actorId);
    await this.viewsStorage().deleteViewWithAi({
      viewId: input.viewId,
      ownerUserId: userId,
      expectedRevision: input.expectedRevision,
    });
    return { success: true };
  }

  private async getViewCreatorDisplayFields(userId: string) {
    const [creator] = await this.deps.storage.user.getPublicUserProfilesByIds([
      userId,
    ]);

    return (
      creator ?? {
        userId,
        name: null,
        bio: null,
        socials: {
          memex: null,
          x_com: null,
          website: null,
          facebook: null,
          reddit: null,
          tiktok: null,
          instagram: null,
          substack: null,
          youtube: null,
          other: [],
        },
      }
    );
  }

  private async describeViewForReader(access: ViewAccess) {
    const tagIds = collectViewExpressionTagIds(access.view.scope.expression);
    const [tagEntities, creator] = await Promise.all([
      this.viewsStorage().listTagEntities(tagIds),
      this.getViewCreatorDisplayFields(access.view.userId),
    ]);

    return {
      view: access.view,
      accessRole: access.accessRole,
      tagEntities,
      creator,
      sharedResourceId: access.sharedResourceId,
      accessMode: access.accessMode,
      canJoinAsCollaborator: access.accessMode === "public_link_contribute",
    };
  }

  async getView(
    input: GetViewInput,
    actorId: string | null,
  ): Promise<GetViewOutput> {
    const access = await this.resolveViewAccess({
      ...input,
      createPublicGrant: false,
      userId: actorId,
    });
    return this.describeViewForReader(access);
  }

  async joinView(
    input: JoinViewInput,
    actorId: string | null,
  ): Promise<JoinViewOutput> {
    const access = await this.resolvePublicTokenViewAccess({
      token: input.token,
      createGrant: true,
      requestedRole: input.role,
      userId: actorId,
    });
    return this.describeViewForReader(access);
  }

  async listViews(actorId: string | null): Promise<ListViewsOutput> {
    const userId = requireUserId(actorId);
    const [ownedViews, grantedViews] = await Promise.all([
      this.viewsStorage().listOwnedViews(userId),
      this.viewsStorage().listGrantedViewResources(userId),
    ]);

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
    const sharedResources =
      await this.viewsStorage().listSharedResourcesForViews(
        views.map((view) => view.id),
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
    const grants = await runBoundaryEffect(
      this.deps.storage.sharing.listActiveGrantsForResources(
        sharedResources.map((resource) => resource.id),
      ),
    );
    const profiles = await this.deps.storage.user.getPublicUserProfilesByIds(
      grants.map((grant) => grant.grantee_user_id),
    );
    const profilesByUserId = new Map(
      profiles.map((profile) => [profile.userId, profile]),
    );
    const ownerProfiles =
      await this.deps.storage.user.getPublicUserProfilesByIds(
        views.map((view) => view.userId),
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
      tagEntities: await this.viewsStorage().listTagEntities(tagIds),
    };
  }

  async shareView(
    input: ShareViewInput,
    actorId: string | null,
    sendInvites: (input: {
      sharedResourceId: string;
      invitedByUserId: string;
      granteeEmails: string[];
    }) => Promise<void>,
  ): Promise<ShareViewOutput> {
    const userId = requireUserId(actorId);
    const view = await this.viewsStorage().getViewById(input.viewId);
    if (!view || view.user_id !== userId) {
      throw new Error("Only the view owner can share a view");
    }

    const normalizedInviteEmails =
      this.deps.sharingRuntimeWorkflow.normalizeInviteEmails(
        input.granteeEmails,
      );
    if (
      input.accessMode === "granted" &&
      !input.granteeUserIds?.length &&
      normalizedInviteEmails.length === 0
    ) {
      throw new Error("Granted views require at least one grantee");
    }

    const publicToken = isPublicLinkAccessMode(input.accessMode)
      ? generateSecretToken(this.deps.services.crypto)
      : undefined;
    const publicTokenHash = publicToken
      ? await hashSecretToken(this.deps.services.crypto, publicToken)
      : null;
    const sharedResource = await this.deps.storage.sharing.createSharedResource(
      {
        owner_user_id: userId,
        resource_type: "view",
        access_mode: input.accessMode,
        title: input.title?.trim() || null,
        description: input.description?.trim() || null,
        public_token: publicToken ?? null,
        public_token_hash: publicTokenHash,
        view_id: view.id,
        metadata: {},
      },
    );

    try {
      if (input.accessMode === "granted" && input.granteeUserIds?.length) {
        const grantRows: TablesInsert<"shared_resource_grants">[] = [
          ...new Set(input.granteeUserIds),
        ].map((granteeUserId) => ({
          shared_resource_id: sharedResource.id,
          grantee_user_id: granteeUserId,
          role: "viewer",
        }));
        await this.deps.storage.sharing.createSharedResourceGrants(grantRows);
      }

      if (input.accessMode === "granted" && normalizedInviteEmails.length) {
        await sendInvites({
          sharedResourceId: sharedResource.id,
          invitedByUserId: userId,
          granteeEmails: normalizedInviteEmails,
        });
      }
    } catch (error) {
      await this.deps.storage.sharing.deleteSharedResource(sharedResource.id);
      throw error;
    }

    return {
      sharedResourceId: sharedResource.id,
      accessMode: sharedResource.access_mode,
      publicToken,
    };
  }

  async deleteSharedViewLink(
    input: DeleteSharedViewLinkInput,
    actorId: string | null,
  ): Promise<DeleteSharedViewLinkOutput> {
    const userId = requireUserId(actorId);
    const deleted =
      await this.deps.storage.sharing.deleteOwnedPublicSharedResource({
        sharedResourceId: input.sharedResourceId,
        ownerUserId: userId,
        resourceType: "view",
      });

    if (!deleted) {
      throw new Error("Shared link not found");
    }

    return { success: true };
  }

  async executeViewSearch(
    input: ExecuteViewSearchInput,
    context: ViewSearchContext,
  ): Promise<ExecuteViewSearchOutput> {
    const access = await this.resolveViewAccess({
      ...input,
      userId: context.userId,
    });
    return searchWithinView({
      input,
      access,
      context,
      viewsStorage: this.deps.storage.views,
      resolveViewExpressionContentEntityIds: (params) =>
        this.deps.searchWorkflow.resolveViewExpressionContentEntityIds(params),
    });
  }

  async addContentToView(
    input: AddContentToViewInput,
    actorId: string | null,
  ): Promise<AddContentToViewOutput> {
    const userId = requireUserId(actorId);
    const access = await this.resolveViewAccess({
      ...input,
      createPublicGrant: true,
      userId: actorId,
    });
    this.assertCanAdd(access.accessRole);

    const tagIds = resolveAddTagIds({
      scope: access.executableScope,
      requestedTagIds: input.tagIds,
    });

    await this.viewsStorage().addTagRelationships({
      userId,
      contentEntityId: input.contentEntityId,
      tagIds,
    });

    return { addedTagIds: tagIds };
  }

  async removeContentFromView(
    input: RemoveContentFromViewInput,
    actorId: string | null,
  ): Promise<RemoveContentFromViewOutput> {
    const userId = requireUserId(actorId);
    const access = await this.resolveViewAccess({
      viewId: input.viewId,
      userId: actorId,
    });
    this.assertCanAdd(access.accessRole);

    const tagIds = resolveAddTagIds({
      scope: access.executableScope,
      requestedTagIds: input.tagIds,
    });

    await this.viewsStorage().removeTagRelationships({
      userId,
      contentEntityId: input.contentEntityId,
      tagIds,
    });

    return { removedTagIds: tagIds };
  }
}
