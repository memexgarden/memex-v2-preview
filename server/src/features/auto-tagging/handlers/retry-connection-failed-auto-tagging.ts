import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import { retryConnectionFailedAutoTagging } from "../utils/connection-retry";
import { requireUserId } from "../utils/backfill-helpers";

/** The provider runtime calls this when it marks a user's connection connected. */
export async function retryConnectionFailedAutoTaggingForUser(
  _input: Record<string, never>,
  deps: FunctionHandlerDeps,
): Promise<{ queuedCount: number }> {
  const result = await retryConnectionFailedAutoTagging(
    { userId: requireUserId(deps) },
    deps,
  );
  return { queuedCount: result.queuedCount + result.updatedCount };
}

export const retryConnectionFailedAutoTaggingOptions: FunctionHandlerOptions = {
  requiresAuth: false,
  oauthExposure: false,
  serviceAuth: {
    envVar: "PROVIDER_RUNTIME_INTERNAL_TOKEN",
    headerName: "x-provider-runtime-token",
    userIdHeader: "x-memex-user-id",
  },
};
