import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { createRoutedDatabaseClient } from "../../self-hosting/runtime/database-client";
import type { BackendDatabaseClient } from "~/features/core/database/database";

export const createAdminDatabaseClient = (options: {
  logger: LoggerServiceInterface;
  fetch?: typeof globalThis.fetch;
}): BackendDatabaseClient => createRoutedDatabaseClient(options);
