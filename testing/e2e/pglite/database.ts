import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { vector } from "@electric-sql/pglite/vector";
import { App, getStorageSchemaSql } from "@supabase/lite";
import { createPgliteConnection } from "@supabase/lite/pglite";
import { readFile, readdir } from "node:fs/promises";

const migrations = new URL(
  "../../../server/database/migrations/",
  import.meta.url,
);

function connect(snapshot?: Blob) {
  return createPgliteConnection({
    pgliteOptions: {
      extensions: { vector, pg_trgm },
      loadDataDir: snapshot,
    },
  });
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
