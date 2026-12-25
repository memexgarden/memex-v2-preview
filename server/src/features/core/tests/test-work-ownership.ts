import { openTestDatabase } from "../../../../../testing/e2e/pglite/database";
import { PostgresWorkOwnershipService } from "../services/postgres-work-ownership-service";

let database: ReturnType<typeof openTestDatabase> | undefined;

/**
 * The real locks for tests without a database of their own. Their session is
 * one of an empty in-process database, which a test file opens once.
 */
export function createTestWorkOwnership(): PostgresWorkOwnershipService {
  return new PostgresWorkOwnershipService({
    createClient: async () => {
      const { driver } = await (database ??= openTestDatabase());
      return {
        on: () => undefined,
        connect: async () => undefined,
        query: (sql, values = []) => driver.query(sql, values),
        end: async () => {
          await driver.query("select pg_advisory_unlock_all()", []);
        },
      };
    },
    onError: (error) => {
      throw error;
    },
  });
}
