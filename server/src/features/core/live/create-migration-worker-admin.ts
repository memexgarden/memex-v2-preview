import { MemexV1MigrationWorkerAdminLogic } from "../../memex-v1-migration/logic/memex-v1-migration-worker-admin-logic";
import { MigrationWorkerHttpService } from "../../memex-v1-migration/services/migration-worker-http-service";
import { MigrationAdminCredentialsStorage } from "../../memex-v1-migration/storage/migration-admin-credentials-storage";
import { createConsoleLogger } from "./create-console-logger";

/** The admin requests of the user-data migration worker, and the HTTP server that receives them. */
export function createMigrationWorkerAdmin(
  runner: ConstructorParameters<
    typeof MemexV1MigrationWorkerAdminLogic
  >[0]["runner"],
) {
  return {
    httpService: new MigrationWorkerHttpService(),
    adminLogic: new MemexV1MigrationWorkerAdminLogic({
      runner,
      credentialsStorage: new MigrationAdminCredentialsStorage({
        environment: process.env,
        fetchFn: fetch,
      }),
      environment: process.env,
      logger: createConsoleLogger(),
    }),
  };
}
