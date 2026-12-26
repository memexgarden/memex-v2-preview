import type { PGlite, Results } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { vector } from "@electric-sql/pglite/vector";
import { App, getStorageSchemaSql } from "@supabase/lite";
import { createPgliteConnection } from "@supabase/lite/pglite";
import { readFile, readdir } from "node:fs/promises";

const migrations = new URL(
  "../../../server/database/migrations/",
  import.meta.url,
);

// Each test signs up its accounts. This is the lowest cost of a password hash
// that Lite accepts.
process.env.LITE_AUTH_BCRYPT_COST = "4";

const SETTING = /^SELECT set_config\('([\w.]+)', \$1, true\)$/;
const ROLE = /^SET LOCAL ROLE "(\w+)"$/;
const TRANSACTION_END = /^(COMMIT|ROLLBACK)$/i;

/**
 * Lite sends each setting of a request as a statement of its own, up to 11 for
 * one read. A statement costs PGlite more than most reads. So this keeps the
 * settings of the transaction and sends them as one statement, directly before
 * the next statement that is not a setting.
 */
export function joinSettings(driver: Pick<PGlite, "query" | "exec">): void {
  const query = driver.query.bind(driver);
  const exec = driver.exec.bind(driver);
  let settings: [name: string, value: unknown][] = [];
  const sendSettings = async () => {
    if (settings.length === 0) return;
    const calls = settings.map(
      (_, index) => `set_config($${index * 2 + 1}, $${index * 2 + 2}, true)`,
    );
    const values = settings.flat();
    settings = [];
    await query(`SELECT ${calls.join(", ")}`, values);
  };
  driver.query = async <T>(
    ...args: Parameters<typeof query>
  ): Promise<Results<T>> => {
    const [sql, params] = args;
    const role = ROLE.exec(sql)?.[1];
    const name = role ? "role" : SETTING.exec(sql)?.[1];
    if (name) {
      const value = role ?? params?.[0];
      settings.push([name, value]);
      return { rows: [{ set_config: value } as T], fields: [] };
    }
    // The settings end with the transaction.
    if (TRANSACTION_END.test(sql)) settings = [];
    await sendSettings();
    return query<T>(...args);
  };
  driver.exec = async (...args) => {
    await sendSettings();
    return exec(...args);
  };
}

async function connect(snapshot?: Blob) {
  const connection = await createPgliteConnection({
    pgliteOptions: {
      extensions: { vector, pg_trgm },
      loadDataDir: snapshot,
    },
  });
  joinSettings(connection.driver);
  return connection;
}

export async function createDatabaseTemplate() {
  const connection = await connect();
  try {
    const app = new App({ connection, auth: { enabled: true } });
    await app.ensureSystemSchema();
    await connection.driver.exec(getStorageSchemaSql());
    await connection.driver.exec(
      await readFile(
        new URL("./database-services.sql", import.meta.url),
        "utf8",
      ),
    );

    const files = (await readdir(migrations))
      .filter((file) => file.endsWith(".sql"))
      .sort();
    for (const file of files) {
      const migration = await readFile(new URL(file, migrations), "utf8");
      // Keep the application's schema and migration order. PGlite cannot
      // load these server-side extensions, whose test boundaries are above.
      const sql = migration
        .replace(
          /^[ \t]*create extension if not exists "?(?:pg_cron|pg_net|pg_repack)"?(?: with schema "?\w+"?)?;/gim,
          "",
        )
        .replace(
          /^[ \t]*comment on extension "?(?:pg_cron|pg_net|pg_repack)"? is '[^']*';/gim,
          "",
        );
      try {
        await connection.driver.exec(sql);
      } catch (cause) {
        throw new Error(`PGlite could not apply ${file}`, { cause });
      }
    }

    await connection.driver.exec("checkpoint");
    return await connection.driver.dumpDataDir("none");
  } finally {
    await connection.close();
  }
}

/** Reads a template that `build-template.ts` wrote. */
export async function readDatabaseTemplate(file: string) {
  return new Blob([await readFile(file)]);
}

/** Without a snapshot the database is empty. */
export function openTestDatabase(snapshot?: Blob) {
  return connect(snapshot);
}
