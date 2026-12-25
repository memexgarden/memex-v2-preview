import { Effect } from "effect";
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
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import {
  attempt,
  attemptSync,
  databaseStep,
} from "~/features/core/utils/attempt";
import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import { readEffect } from "~/features/core/utils/read-effect";
import type { ViewSearchContext } from "../types";
import { type ViewRow, viewRowToEntity } from "../storage/views-storage";
import type { ViewAccess } from "../utils/view-read-access-cache";

import {
  assertCompiledViewExpression,
  isPublicLinkAccessMode,
  normalizeFavicon,
  requireUserId,
  requireViewsStorage,
} from "../utils/view-helpers";
import { listViews } from "../utils/list-views";
import { resolveAddTagIds } from "../utils/resolve-add-tag-ids";
import { searchWithinView } from "../utils/search-within-view";

type ViewsLogicDeps = {
  db: FunctionHandlerDeps["db"];
  storage: Pick<
    FunctionHandlerDeps["storage"],
    "views" | "sharing" | "user" | "searchQdrant"
  >;
  services: Pick<FunctionHandlerDeps["services"], "crypto" | "backendSentry">;
  resolveViewAccessById: (
    userId: string | null,
    viewId?: string,
  ) => Effect.Effect<ViewAccess, unknown>;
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

  private resolvePublicTokenViewAccess(input: {
    token: string;
    createGrant?: boolean;
    requestedRole?: JoinViewInput["role"];
    userId: string | null;
  }): Effect.Effect<ViewAccess, unknown> {
    return Effect.gen({ self: this }, function* () {
      const tokenHash = yield* readEffect(() =>
        hashSecretToken(this.deps.services.crypto, input.token),
      );
      const sharedResource =
        yield* this.deps.storage.sharing.getSharedResourceByPublicTokenHash(
          tokenHash,
        );
      if (
        !sharedResource ||
        sharedResource.resource_type !== "view" ||
        sharedResource.view_id == null ||
        sharedResource.public_token_hash !== tokenHash
      ) {
        return yield* Effect.fail(new Error("Invalid view token"));
      }
      if (!isPublicLinkAccessMode(sharedResource.access_mode)) {
        return yield* Effect.fail(
          new Error("A valid public view token is required"),
        );
      }

      const view = yield* this.getViewById(sharedResource.view_id);
      if (!view) {
        return yield* Effect.fail(new Error("View not found"));
      }

      const maxAccessRole =
        sharedResource.access_mode === "public_link_contribute"
          ? this.deps.sharingRuntimeWorkflow
              .publicSharedResourceContributeGrantRole
          : "viewer";
      const requestedRole = input.requestedRole ?? maxAccessRole;
      if (requestedRole === "writer" && maxAccessRole !== "writer") {
        return yield* Effect.fail(
          new Error("Collaborator access is not enabled for this view"),
        );
      }

      if (input.createGrant) {
        // A submitted grant finishes after a disconnect.
        yield* Effect.uninterruptible(
          Effect.tryPromise({
            try: async () =>
              this.deps.storage.sharing.createSharedResourceGrantIfAbsent({
                sharedResourceId: sharedResource.id,
                granteeUserId: requireUserId(input.userId),
                role: requestedRole,
              }),
            catch: (error) => error,
          }),
        );
      }

      return {
        view: viewRowToEntity(view),
        executableScope: view.scope as ViewScopeV1,
        accessRole: requestedRole,
        sharedResourceId: sharedResource.id,
        accessMode: sharedResource.access_mode,
      } satisfies ViewAccess;
    });
  }

  private getViewById(viewId: string) {
    return Effect.try({
      try: () => this.viewsStorage(),
      catch: (error) => error,
    }).pipe(Effect.flatMap((views) => views.getViewById(viewId)));
  }

  private resolveViewAccess(input: {
    viewId?: string;
    token?: string;
    createPublicGrant?: boolean;
    userId: string | null;
  }): Effect.Effect<ViewAccess, unknown> {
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

  createView(
    input: CreateViewInput,
    actorId: string | null,
  ): Effect.Effect<CreateViewOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const params = yield* attemptSync(() => {
        const userId = requireUserId(actorId);
        const title = input.title.trim();
        if (!title) {
          throw new Error("View title is required");
        }
        const configuration = normalizeViewConfiguration({
          scope: input.scope,
          aiFilters: input.aiFilters,
        });
        return {
          userId,
          title,
          description: input.description?.trim() ?? "",
          favicon: normalizeFavicon(input.favicon),
          editorScope: configuration.scope,
          aiFilters: configuration.aiFilters,
        };
      });
      const views = yield* attemptSync(() => this.viewsStorage());
      return { view: viewRowToEntity(yield* views.createViewWithAi(params)) };
    });
  }

  updateView(
    input: UpdateViewInput,
    actorId: string | null,
  ): Effect.Effect<UpdateViewOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const userId = yield* attemptSync(() => requireUserId(actorId));
      const current = yield* this.getViewById(input.viewId);
      if (!current || current.user_id !== userId) {
        return yield* Effect.fail(new Error("View not found"));
      }

      const params = yield* attemptSync(() => {
        const title = input.title?.trim();
        if (title === "") {
          throw new Error("View title is required");
        }
        const configuration = normalizeViewConfiguration({
          scope:
            input.scope ?? (current.editor_scope as unknown as ViewScopeV1),
          aiFilters:
            input.aiFilters ??
            (current.ai_filters as unknown as NonNullable<
              UpdateViewInput["aiFilters"]
            >),
        });
        return {
          viewId: input.viewId,
          ownerUserId: userId,
          expectedRevision: input.expectedRevision ?? current.revision,
          title,
          description: input.description?.trim(),
          favicon:
            input.favicon != null ? normalizeFavicon(input.favicon) : undefined,
          editorScope: configuration.scope,
          aiFilters: configuration.aiFilters,
        };
      });
      const views = yield* attemptSync(() => this.viewsStorage());
      return { view: viewRowToEntity(yield* views.updateViewWithAi(params)) };
    });
  }

  deleteView(
    input: DeleteViewInput,
    actorId: string | null,
  ): Effect.Effect<DeleteViewOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const userId = yield* attemptSync(() => requireUserId(actorId));
      const views = yield* attemptSync(() => this.viewsStorage());
      yield* views.deleteViewWithAi({
        viewId: input.viewId,
        ownerUserId: userId,
        expectedRevision: input.expectedRevision,
      });
      return { success: true };
    });
  }

  private getViewCreatorDisplayFields(userId: string) {
    return this.deps.storage.user.getPublicUserProfilesByIds([userId]).pipe(
      Effect.map(
        ([creator]) =>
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
          },
      ),
    );
  }

  private describeViewForReader(
    access: ViewAccess,
  ): Effect.Effect<GetViewOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const views = yield* Effect.try({
        try: () => this.viewsStorage(),
        catch: (error) => error,
      });
      const tagIds = collectViewExpressionTagIds(access.view.scope.expression);
      const [tagEntities, creator] = yield* Effect.all(
        [
          views.listTagEntities(tagIds),
          this.getViewCreatorDisplayFields(access.view.userId),
        ],
        { concurrency: "unbounded" },
      );

      return {
        view: access.view,
        accessRole: access.accessRole,
        tagEntities,
        creator,
        sharedResourceId: access.sharedResourceId,
        accessMode: access.accessMode,
        canJoinAsCollaborator: access.accessMode === "public_link_contribute",
      };
    });
  }

  getView(
    input: GetViewInput,
    actorId: string | null,
  ): Effect.Effect<GetViewOutput, unknown> {
    return this.resolveViewAccess({
      ...input,
      createPublicGrant: false,
      userId: actorId,
    }).pipe(Effect.flatMap((access) => this.describeViewForReader(access)));
  }

  async joinView(
    input: JoinViewInput,
    actorId: string | null,
  ): Promise<JoinViewOutput> {
    const joined = this.resolvePublicTokenViewAccess({
      token: input.token,
      createGrant: true,
      requestedRole: input.role,
      userId: actorId,
    }).pipe(Effect.flatMap((access) => this.describeViewForReader(access)));
    return runBoundaryEffect(joined);
  }

  listViews(actorId: string | null): Effect.Effect<ListViewsOutput, unknown> {
    return Effect.try({
      try: () => ({
        userId: requireUserId(actorId),
        views: this.viewsStorage(),
        sharing: this.deps.storage.sharing,
        user: this.deps.storage.user,
      }),
      catch: (error) => error,
    }).pipe(Effect.flatMap(listViews));
  }

  shareView(
    input: ShareViewInput,
    actorId: string | null,
    sendInvites: (input: {
      sharedResourceId: string;
      invitedByUserId: string;
      granteeEmails: string[];
    }) => Promise<void>,
  ): Effect.Effect<ShareViewOutput, unknown> {
    const { sharing } = this.deps.storage;
    const { crypto, backendSentry } = this.deps.services;
    return Effect.gen({ self: this }, function* () {
      const userId = yield* attemptSync(() => requireUserId(actorId));
      const view = yield* this.getViewById(input.viewId);
      if (!view || view.user_id !== userId) {
        return yield* Effect.fail(
          new Error("Only the view owner can share a view"),
        );
      }

      const inviteEmails =
        this.deps.sharingRuntimeWorkflow.normalizeInviteEmails(
          input.granteeEmails,
        );
      if (
        input.accessMode === "granted" &&
        !input.granteeUserIds?.length &&
        inviteEmails.length === 0
      ) {
        return yield* Effect.fail(
          new Error("Granted views require at least one grantee"),
        );
      }

      const publicToken = isPublicLinkAccessMode(input.accessMode)
        ? yield* attemptSync(() => generateSecretToken(crypto))
        : undefined;
      const publicTokenHash = publicToken
        ? yield* attempt(() => hashSecretToken(crypto, publicToken))
        : null;

      const shareWithGrantees = (sharedResourceId: string) =>
        Effect.gen(function* () {
          if (input.accessMode !== "granted") return;
          const granteeUserIds = [...new Set(input.granteeUserIds)];
          if (granteeUserIds.length > 0) {
            yield* attempt(() =>
              sharing.createSharedResourceGrants(
                granteeUserIds.map((granteeUserId) => ({
                  shared_resource_id: sharedResourceId,
                  grantee_user_id: granteeUserId,
                  role: "viewer",
                })),
              ),
            );
          }
          if (inviteEmails.length > 0) {
            yield* attempt(() =>
              sendInvites({
                sharedResourceId,
                invitedByUserId: userId,
                granteeEmails: inviteEmails,
              }),
            );
          }
        });
      const removeShare = (sharedResourceId: string) =>
        databaseStep(() => sharing.deleteSharedResource(sharedResourceId)).pipe(
          Effect.catch((error) =>
            Effect.sync(() => {
              backendSentry.captureException(error, {
                context: "views.share-view.remove-share",
                extras: { sharedResourceId },
              });
            }),
          ),
        );

      // A started share finishes, or removes what it stored.
      const sharedResource = yield* Effect.gen(function* () {
        const created = yield* attempt(() =>
          sharing.createSharedResource({
            owner_user_id: userId,
            resource_type: "view",
            access_mode: input.accessMode,
            title: input.title?.trim() || null,
            description: input.description?.trim() || null,
            public_token: publicToken ?? null,
            public_token_hash: publicTokenHash,
            view_id: view.id,
            metadata: {},
          }),
        );
        yield* shareWithGrantees(created.id).pipe(
          Effect.tapError(() => removeShare(created.id)),
        );
        return created;
      }).pipe(Effect.uninterruptible);

      return {
        sharedResourceId: sharedResource.id,
        accessMode: sharedResource.access_mode,
        publicToken,
      };
    });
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

  executeViewSearch(
    input: ExecuteViewSearchInput,
    context: ViewSearchContext,
  ): Effect.Effect<ExecuteViewSearchOutput, unknown> {
    return this.resolveViewAccess({ ...input, userId: context.userId }).pipe(
      Effect.flatMap((access) =>
        searchWithinView({
          input,
          access,
          context,
          viewsStorage: this.deps.storage.views,
          resolveViewExpressionContentEntityIds: (params) =>
            this.deps.searchWorkflow.resolveViewExpressionContentEntityIds(
              params,
            ),
        }),
      ),
    );
  }

  async addContentToView(
    input: AddContentToViewInput,
    actorId: string | null,
  ): Promise<AddContentToViewOutput> {
    const userId = requireUserId(actorId);
    const access = await runBoundaryEffect(
      this.resolveViewAccess({
        ...input,
        createPublicGrant: true,
        userId: actorId,
      }),
    );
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
    const access = await runBoundaryEffect(
      this.resolveViewAccess({
        viewId: input.viewId,
        userId: actorId,
      }),
    );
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
