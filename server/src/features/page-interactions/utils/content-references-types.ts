import type { FunctionHandlerDeps } from "~/features/core/handlers/types";

export type GetContentReferencesDeps = {
  storage: Pick<
    FunctionHandlerDeps["storage"],
    "pageInteractions" | "sharing" | "user"
  >;
  services: Pick<FunctionHandlerDeps["services"], "crypto">;
  sharingAccessWorkflow: Pick<
    FunctionHandlerDeps["sharingAccessWorkflow"],
    "resolvePublicSharedAccessContext"
  >;
};

export type GetContentReferencesContext = GetContentReferencesDeps &
  Pick<FunctionHandlerDeps, "userId">;

export type SharedResourceRow = NonNullable<
  Awaited<
    ReturnType<
      FunctionHandlerDeps["storage"]["sharing"]["getSharedResourceById"]
    >
  >
>;

export type SharedGrantRow = NonNullable<
  Awaited<
    ReturnType<FunctionHandlerDeps["storage"]["sharing"]["getActiveGrant"]>
  >
>;
