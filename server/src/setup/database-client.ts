import { createRoutedDatabaseClient } from "../features/self-hosting/database-client";
import type { BackendDatabaseClient } from "~/types/database";

export const createAdminDatabaseClient = (
  options: { fetch?: typeof globalThis.fetch } = {},
): BackendDatabaseClient => createRoutedDatabaseClient(options.fetch);
