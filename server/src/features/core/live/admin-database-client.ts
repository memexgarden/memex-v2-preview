import { createRoutedDatabaseClient } from "../../self-hosting/runtime/database-client";
import type { BackendDatabaseClient } from "~/features/core/database/database";

export const createAdminDatabaseClient = (
  options: { fetch?: typeof globalThis.fetch } = {},
): BackendDatabaseClient => createRoutedDatabaseClient(options.fetch);
