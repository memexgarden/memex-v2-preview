import { getMigrations } from "better-auth/db/migration";

// The Memex migrations create memex_auth (server/database/migrations).
// Memex Auth runs no DDL: it refuses to start when Better Auth would need any.
export async function checkIdentitySchema({ pool, auth }) {
  const {
    rows: [connection],
  } = await pool.query(
    "select current_schema() as schema, current_user as login",
  );
  if (
    connection.login !== "memex_auth_service" ||
    connection.schema !== "memex_auth"
  ) {
    throw new Error(
      "Configure the auth pool with search_path=memex_auth,pg_catalog and apply the Memex migrations",
    );
  }
  const plan = await getMigrations(auth.options, { throwOnUnsafe: false });
  const missing = [
    ...plan.toBeCreated.map(({ table }) => `table ${table}`),
    ...plan.toBeAdded.flatMap(({ table, fields }) =>
      Object.keys(fields).map((field) => `column ${table}.${field}`),
    ),
    ...plan.toBeAddedIndexes.map(
      ({ table, name }) => `index ${name} on ${table}`,
    ),
    ...plan.schemaProblems,
  ];
  if (missing.length) {
    throw new Error(
      "The memex_auth schema does not match Better Auth; add a Memex migration for: " +
        missing.join("; "),
    );
  }
}
