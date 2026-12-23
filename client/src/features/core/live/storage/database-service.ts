import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";

export type DatabaseService = {
  kind: "postgrest";
  db: CommonDataClient;
};

export const createDatabaseService = (
  db: CommonDataClient,
): DatabaseService => ({
  kind: "postgrest",
  db,
});
