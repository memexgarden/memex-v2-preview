import { Effect } from "effect";
import { databaseStep } from "~/features/core/utils/attempt";
import { readEffect } from "~/features/core/utils/read-effect";
import type {
  CreateSharedSearchScopeInput,
  CreateSharedSearchScopeOutput,
} from "@app/common/features/sharing/types";
import {
  generateSecretToken,
  hashSecretToken,
} from "@app/common/features/core/utils/secret-token";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import type { SharingStorageInterface } from "../storage/types";
import { normalizeSharedSearchDefinition } from "./shared-search-definition";
import {
  DEFAULT_SHARED_RESOURCE_GRANT_ROLE,
  DEFAULT_SHARED_RESOURCE_TYPE,
  normalizeInviteEmails,
} from "./sharing-utils";

const attempt = <A>(run: () => A): Effect.Effect<A, unknown> =>
  Effect.try({ try: run, catch: (error) => error });

const write = <A>(run: () => Promise<A>): Effect.Effect<A, unknown> =>
  Effect.tryPromise({ try: run, catch: (error) => error });

function isPublicLinkAccessMode(
  accessMode: CreateSharedSearchScopeInput["accessMode"],
): boolean {
  return (
    accessMode === "public_link" || accessMode === "public_link_contribute"
  );
}

function areNormalizedDefinitionsEqual(
  a: CreateSharedSearchScopeInput["definition"],
  b: CreateSharedSearchScopeInput["definition"],
): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function createSharedSearchScope({
  input,
  userId,
  sharing,
  services: { crypto, backendSentry },
  sendSharedResourceInvites,
}: {
  input: CreateSharedSearchScopeInput;
  userId: string;
  sharing: Pick<
    SharingStorageInterface,
    | "createSharedResource"
    | "createSharedResourceGrants"
    | "deleteSharedResource"
    | "listOwnedPublicSharedResources"
  >;
  services: Pick<FunctionHandlerDeps["services"], "crypto" | "backendSentry">;
  sendSharedResourceInvites: (params: {
    sharedResourceId: string;
    invitedByUserId: string;
    granteeEmails?: string[];
  }) => Effect.Effect<void, unknown>;
}): Effect.Effect<CreateSharedSearchScopeOutput, unknown> {
  return Effect.gen(function* () {
    const inviteEmails = normalizeInviteEmails(input.granteeEmails);
    if (
      input.accessMode === "granted" &&
      !input.granteeUserIds?.length &&
      inviteEmails.length === 0
    ) {
      return yield* Effect.fail(
        new Error("Granted shared search scopes require at least one grantee"),
      );
    }

    const isPublicLink = isPublicLinkAccessMode(input.accessMode);
    const definition = yield* attempt(() =>
      normalizeSharedSearchDefinition(input.definition),
    );

    if (isPublicLink) {
      const publicResources = yield* sharing.listOwnedPublicSharedResources({
        ownerUserId: userId,
        resourceType: "search_scope",
      });
      const hasDuplicatePublicLink = yield* attempt(() =>
        publicResources.some((resource) =>
          areNormalizedDefinitionsEqual(
            normalizeSharedSearchDefinition(
              resource.metadata as CreateSharedSearchScopeInput["definition"],
            ),
            definition,
          ),
        ),
      );
      if (hasDuplicatePublicLink) {
        return yield* Effect.fail(
          new Error("A public link already exists for this search scope"),
        );
      }
    }

    const publicToken = isPublicLink
      ? yield* attempt(() => generateSecretToken(crypto))
      : undefined;
    const publicTokenHash = publicToken
      ? yield* readEffect(() => hashSecretToken(crypto, publicToken))
      : null;

    const shareWithGrantees = (sharedResourceId: string) =>
      Effect.gen(function* () {
        if (input.accessMode !== "granted") {
          return;
        }
        const granteeUserIds = [...new Set(input.granteeUserIds)];
        if (granteeUserIds.length > 0) {
          yield* write(() =>
            sharing.createSharedResourceGrants(
              granteeUserIds.map((granteeUserId) => ({
                shared_resource_id: sharedResourceId,
                grantee_user_id: granteeUserId,
                role: DEFAULT_SHARED_RESOURCE_GRANT_ROLE,
              })),
            ),
          );
        }
        if (inviteEmails.length > 0) {
          yield* sendSharedResourceInvites({
            sharedResourceId,
            invitedByUserId: userId,
            granteeEmails: inviteEmails,
          });
        }
      });

    const removeShare = (sharedResourceId: string) =>
      databaseStep(() => sharing.deleteSharedResource(sharedResourceId)).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            backendSentry.captureException(error, {
              context: "sharing.create-shared-search-scope.remove-share",
              extras: { sharedResourceId },
            });
          }),
        ),
      );

    // A started share finishes, or removes what it stored.
    const sharedResource = yield* Effect.gen(function* () {
      const created = yield* write(() =>
        sharing.createSharedResource({
          owner_user_id: userId,
          resource_type: DEFAULT_SHARED_RESOURCE_TYPE,
          access_mode: input.accessMode,
          title: input.title?.trim() || null,
          description: input.description?.trim() || null,
          public_token: publicToken ?? null,
          public_token_hash: publicTokenHash,
          metadata: definition,
        }),
      );
      yield* shareWithGrantees(created.id).pipe(
        Effect.tapError(() => removeShare(created.id)),
      );
      return created;
    }).pipe(Effect.uninterruptible);

    return {
      sharedResourceId: sharedResource.id,
      accessMode:
        sharedResource.access_mode as CreateSharedSearchScopeOutput["accessMode"],
      publicToken,
    };
  });
}
