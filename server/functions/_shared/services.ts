import { createBackendServices } from "~/features/core/live/backend-services.ts";
import type { BackendServicesModules } from "~/features/core/services/types.ts";
import type { BackendDatabaseClient } from "~/features/core/database/database.ts";

export type EdgeServicesModules = BackendServicesModules;

export type EdgeBuildMeta = ImportMeta & {
  readonly requestFixtures?: boolean;
  readonly openRouterFixtures?: boolean;
};

export async function createEdgeServices(options?: {
  fixtureBundleId?: string | null;
  db?: BackendDatabaseClient;
}): Promise<EdgeServicesModules> {
  if (!options?.db)
    throw new Error("Database client is required to create edge services");
  const services = createBackendServices(options);
  if (
    (import.meta as EdgeBuildMeta).openRouterFixtures !== false &&
    options.fixtureBundleId
  ) {
    const { createFixtureOpenRouterService } =
      await import("./test-fixtures/open-router.ts");
    services.openRouter = createFixtureOpenRouterService({
      bundleId: options.fixtureBundleId,
    });
  }
  return services;
}
