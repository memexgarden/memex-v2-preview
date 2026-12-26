import { ProviderRuntimeService } from "@app/common/features/ai-runtime/services/provider-runtime-service";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { UsersStorage } from "@app/common/features/users/storage/users-storage";
import { AiBillingLogic } from "../../../server/src/features/ai-billing/logic/ai-billing-logic";
import { createCredentials } from "../../../server/src/features/ai-billing/utils/test-open-router-credentials";
import type { BackendDatabaseClient } from "../../../server/src/features/core/database/database";
import type { OpenRouterKeyAction } from "../../../server/src/features/core/handlers/types";

/**
 * Saves and removes OpenRouter keys with the code of the server. `db` has the
 * rights of the server, and the provider runtime checks and stores each key.
 */
export function createOpenRouterKeys({
  db,
  runtime,
}: {
  db: BackendDatabaseClient;
  runtime: { origin: string; internalToken: string };
}) {
  const billing = new AiBillingLogic({
    storage: {
      user: new UsersStorage({ storage: db }),
      openRouterCredentials: createCredentials(db),
    } as never,
    services: {
      providerRuntime: new ProviderRuntimeService({
        serviceUrl: runtime.origin,
        internalToken: runtime.internalToken,
      }),
    },
  });
  return async (userId: string, input: OpenRouterKeyAction) => {
    const result = await runBoundaryEffect(
      billing.manageOpenRouterKey({ ...input, userId }),
    );
    if ("error" in result) throw result.error;
    return result;
  };
}
