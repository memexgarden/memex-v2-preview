import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import type {
  CreateSharedSearchScopeInput,
  CreateSharedSearchScopeOutput,
} from "@app/common/features/sharing/types";
import type { TablesInsert } from "@app/common/features/core/database/database.types";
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

export async function createSharedSearchScope({
  input,
  userId,
  sharing,
  crypto,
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
  crypto: FunctionHandlerDeps["services"]["crypto"];
  sendSharedResourceInvites: (params: {
    sharedResourceId: string;
    invitedByUserId: string;
    granteeEmails?: string[];
  }) => Promise<void>;
}): Promise<CreateSharedSearchScopeOutput> {
  const normalizedInviteEmails = normalizeInviteEmails(input.granteeEmails);

  if (
    input.accessMode === "granted" &&
    !input.granteeUserIds?.length &&
    normalizedInviteEmails.length === 0
  ) {
    throw new Error(
      "Granted shared search scopes require at least one grantee",
    );
  }

  const definition = normalizeSharedSearchDefinition(input.definition);

  if (isPublicLinkAccessMode(input.accessMode)) {
    const existingPublicResources = await runBoundaryEffect(
      sharing.listOwnedPublicSharedResources({
        ownerUserId: userId,
        resourceType: "search_scope",
      }),
    );

    const hasDuplicatePublicLink = existingPublicResources.some((resource) =>
      areNormalizedDefinitionsEqual(
        normalizeSharedSearchDefinition(
          resource.metadata as CreateSharedSearchScopeInput["definition"],
        ),
        definition,
      ),
    );

    if (hasDuplicatePublicLink) {
      throw new Error("A public link already exists for this search scope");
    }
  }

  const title = input.title?.trim() || null;
  const description = input.description?.trim() || null;
  const publicToken = isPublicLinkAccessMode(input.accessMode)
    ? generateSecretToken(crypto)
    : undefined;
  const publicTokenHash = publicToken
    ? await hashSecretToken(crypto, publicToken)
    : null;

  const resourceInsert: TablesInsert<"shared_resources"> = {
    owner_user_id: userId,
    resource_type: DEFAULT_SHARED_RESOURCE_TYPE,
    access_mode: input.accessMode,
    title,
    description,
    public_token: publicToken ?? null,
    public_token_hash: publicTokenHash,
    metadata: definition,
  };

  const sharedResource = await sharing.createSharedResource(resourceInsert);

  try {
    if (input.accessMode === "granted" && input.granteeUserIds?.length) {
      const granteeUserIds = [...new Set(input.granteeUserIds)];
      const grantRows: TablesInsert<"shared_resource_grants">[] =
        granteeUserIds.map((granteeUserId) => ({
          shared_resource_id: sharedResource.id,
          grantee_user_id: granteeUserId,
          role: DEFAULT_SHARED_RESOURCE_GRANT_ROLE,
        }));

      await sharing.createSharedResourceGrants(grantRows);
    }

    if (input.accessMode === "granted" && normalizedInviteEmails.length) {
      await sendSharedResourceInvites({
        sharedResourceId: sharedResource.id,
        invitedByUserId: userId,
        granteeEmails: normalizedInviteEmails,
      });
    }
  } catch (error) {
    await sharing.deleteSharedResource(sharedResource.id);
    throw error;
  }

  return {
    sharedResourceId: sharedResource.id,
    accessMode:
      sharedResource.access_mode as CreateSharedSearchScopeOutput["accessMode"],
    publicToken,
  };
}
