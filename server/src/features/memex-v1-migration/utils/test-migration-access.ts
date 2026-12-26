import { afterAll, beforeAll } from "vitest";
import { openIsolatedDatabase } from "../../core/tests/isolated-database";
import type { TestRow } from "./test-migration-database-functions";

let database: Awaited<ReturnType<typeof openIsolatedDatabase>> | undefined;

/** A test file whose notes link to content needs the real access check. */
export function useAccessDatabase(): void {
  beforeAll(async () => {
    database = await openIsolatedDatabase();
  }, 60_000);
  afterAll(() => database?.close());
}

const TABLES = {
  content_entities: "id, type, user_id, external_id",
  user_content_entities: "id, user_id, content_id",
  content_entities_relationships: "source_id, target_id, relationship_type",
};

/**
 * Runs the SQL function of the app on the rows that the migration has stored
 * so far. The other tables that the function reads are empty in a migration.
 */
export async function runAccessFunction(
  rows: (table: string) => TestRow[],
  input: TestRow,
): Promise<{ data: unknown }> {
  if (!database) throw new Error("This test file needs useAccessDatabase");
  const { query } = database;
  await query(
    `insert into memex_auth."user" (id, name, email, "emailVerified")
     values ($1, 'Migration', 'migration@example.com', true)
     on conflict (id) do nothing`,
    [input.p_user_id],
  );
  await query("delete from public.content_entities", []);
  for (const [table, columns] of Object.entries(TABLES))
    await query(
      `insert into public.${table} (${columns})
       select ${columns} from jsonb_populate_recordset(null::public.${table}, $1)`,
      [JSON.stringify(rows(table))],
    );
  const [{ data }] = await query<{ data: unknown }>(
    "select public.memex_accessible_content_ids($1, $2) as data",
    [input.p_user_id, input.p_content_ids],
  );
  return { data };
}
