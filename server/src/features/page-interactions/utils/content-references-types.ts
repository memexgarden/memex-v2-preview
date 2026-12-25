import type { FunctionHandlerDeps } from "~/features/core/handlers/types";

export type GetContentReferencesDeps = {
  storage: Pick<
    FunctionHandlerDeps["storage"],
    "pageInteractions" | "sharing" | "user"
  >;
  services: Pick<FunctionHandlerDeps["services"], "crypto">;
  sharingAccessWorkflow: Pick<
    FunctionHandlerDeps["sharingAccessWorkflow"],
    "resolvePublicSharedAccessContextEffect"
  >;
};

export type GetContentReferencesContext = GetContentReferencesDeps &
  Pick<FunctionHandlerDeps, "userId">;
