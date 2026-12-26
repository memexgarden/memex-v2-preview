import { cacheRead } from "@/features/core/utils/cache-read";
import type { AuthOperationContext } from "./operation-context";

type MigrationContext = Pick<AuthOperationContext, "cloudFunctions">;

export async function preflightSelfServeMigration(
  { cloudFunctions }: MigrationContext,
  params: { firebaseIdToken: string },
) {
  return cloudFunctions.callFunction(
    "self-serve-user-data-migration",
    {
      action: "preflight",
      firebaseIdToken: params.firebaseIdToken,
    },
    {
      skipJwtCheck: true,
    },
  );
}

export async function startSelfServeMigration(
  { cloudFunctions }: MigrationContext,
  params: { firebaseIdToken: string },
) {
  return cloudFunctions.callFunction("self-serve-user-data-migration", {
    action: "start",
    firebaseIdToken: params.firebaseIdToken,
  });
}

export function getSelfServeMigrationStatus(
  { cloudFunctions }: MigrationContext,
  signal: AbortSignal,
) {
  return cacheRead(() =>
    cloudFunctions.callFunction(
      "self-serve-user-data-migration",
      { action: "status" },
      { signal },
    ),
  );
}

export async function dismissSelfServeMigration({
  cloudFunctions,
}: MigrationContext) {
  return cloudFunctions.callFunction("self-serve-user-data-migration", {
    action: "dismiss",
  });
}
