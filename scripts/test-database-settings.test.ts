import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { joinSettings } from "../testing/e2e/pglite/database.ts";

async function openDatabase(t: TestContext) {
  const database = await PGlite.create();
  t.after(() => database.close());
  await database.exec("create role reader");
  const sent: string[] = [];
  const query = database.query.bind(database);
  database.query = (sql, ...rest) => {
    sent.push(sql);
    return query(sql, ...rest);
  };
  joinSettings(database);
  const set = (name: string, value: string) =>
    database.query(`SELECT set_config('${name}', $1, true)`, [value]);
  const readSettings = async () => {
    const { rows } = await database.query(
      `select current_user as role,
              current_setting('request.method', true) as method,
              current_setting('request.path', true) as path`,
    );
    return rows[0];
  };
  return { database, sent, set, readSettings };
}

test("sends the settings of a request before its first statement", async (t) => {
  const { database, sent, set, readSettings } = await openDatabase(t);

  await database.query("BEGIN");
  await set("request.method", "GET");
  await set("request.path", "/old");
  await database.query('SET LOCAL ROLE "reader"');
  await set("request.path", "/it's new");
  const settings = await readSettings();
  await database.query("COMMIT");

  assert.deepEqual(settings, {
    role: "reader",
    method: "GET",
    path: "/it's new",
  });
  // BEGIN, all settings, the read and COMMIT.
  assert.equal(sent.length, 4);
});

test("sends a setting that comes after a statement", async (t) => {
  const { database, set, readSettings } = await openDatabase(t);

  await database.query("BEGIN");
  await set("request.method", "GET");
  await database.exec("select 1");
  await set("request.method", "POST");
  const settings = await readSettings();
  await database.query("COMMIT");

  assert.deepEqual(settings, { role: "postgres", method: "POST", path: null });
});

for (const end of ["COMMIT", "ROLLBACK"]) {
  test(`gives no setting to the transaction after a ${end}`, async (t) => {
    const { database, set, readSettings } = await openDatabase(t);
    await database.query("BEGIN");
    await set("role", "reader");
    await database.query(end);

    await database.query("BEGIN");
    const settings = await readSettings();
    await database.query("COMMIT");

    assert.deepEqual(settings, { role: "postgres", method: null, path: null });
  });
}

test("fails the statement of a role that does not exist", async (t) => {
  const { database, set, readSettings } = await openDatabase(t);

  await database.query("BEGIN");
  await set("role", "nobody");

  await assert.rejects(readSettings(), /role "nobody" does not exist/);
});
