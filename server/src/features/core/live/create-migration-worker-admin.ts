import { MemexV1MigrationRecoveryLogic } from "../../memex-v1-migration/logic/memex-v1-migration-recovery-logic";
import { MemexV1MigrationWorkerAdminLogic } from "../../memex-v1-migration/logic/memex-v1-migration-worker-admin-logic";
import { MigrationWorkerHttpService } from "../../memex-v1-migration/services/migration-worker-http-service";
import { MemexV1MigrationProgressStorage } from "../../memex-v1-migration/storage/memex-v1-migration-progress-storage";
import { MigrationAdminCredentialsStorage } from "../../memex-v1-migration/storage/migration-admin-credentials-storage";
import { createAdminDatabaseClient } from "./admin-database-client";
import { createConsoleLogger } from "./create-console-logger";

/** The admin requests of the user-data migration worker, and the HTTP server that receives them. */
export function createMigrationWorkerAdmin(
  runner: ConstructorParameters<
    typeof MemexV1MigrationWorkerAdminLogic
  >[0]["runner"],
) {
  const logger = createConsoleLogger();
  return {
    httpService: new MigrationWorkerHttpService({ logger }),
    adminLogic: new MemexV1MigrationWorkerAdminLogic({
      runner,
      credentialsStorage: new MigrationAdminCredentialsStorage({
        environment: process.env,
        fetchFn: fetch,
      }),
      environment: process.env,
      logger,
    }),
  };
}

/** Kept apart from the import itself, which loads the whole save pipeline. */
export function createMigrationRecoveryLogic(): MemexV1MigrationRecoveryLogic {
  const logger = createConsoleLogger();
  return new MemexV1MigrationRecoveryLogic({
    runs: new MemexV1MigrationProgressStorage({
      db: createAdminDatabaseClient({ logger }),
    }),
    storage: {},
    services: { logger },
  });
}
