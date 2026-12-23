import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import {
  restoreSnapshot,
  saveSnapshot,
  seededPagesProcessed,
} from "../testing/e2e/scripts/seed-snapshot.mjs";

const dir = mkdtempSync(path.join(tmpdir(), "seed-snapshot-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const cluster = "data/postgres/pgdata";
const day = 24 * 60 * 60 * 1000;

async function savedNamespace(name: string, seededAt: number) {
  const home = path.join(dir, name);
  mkdirSync(path.join(home, cluster), { recursive: true });
  writeFileSync(path.join(home, cluster, "PG_VERSION"), "17\n");
  writeFileSync(path.join(home, cluster, ".realtime-restricted-login"), "");
  writeFileSync(path.join(home, ".env"), "A=1\nSTRIPE_SECRET_KEY=private\n");
  writeFileSync(path.join(home, "generated-secrets.env"), "B=2\n");
  writeFileSync(
    path.join(home, "seed.json"),
    JSON.stringify({ seededAt: new Date(seededAt).toISOString() }),
  );
  const directory = path.join(dir, `${name}-snapshots`, "key");
  await saveSnapshot({
    home,
    directory,
    envFile: "A=1\nMEMEX_SERVER_VERSION=1.0.0\nB=2\n",
  });
  return directory;
}

test("a new namespace gets the data, without the port, the versions and the provider keys", async () => {
  const directory = await savedNamespace("recent", Date.now() - 6 * day);
  const home = path.join(dir, "new");
  mkdirSync(home);

  assert.equal(await restoreSnapshot({ home, directory }), true);

  assert.equal(
    readFileSync(path.join(home, cluster, "PG_VERSION"), "utf8"),
    "17\n",
  );
  // Realtime keeps the old Postgres port when prepare finds this marker.
  assert.equal(
    existsSync(path.join(home, cluster, ".realtime-restricted-login")),
    false,
  );
  assert.equal(readFileSync(path.join(home, ".env"), "utf8"), "A=1\nB=2\n");
});

test("data older than 7 days is deleted and not used", async () => {
  const directory = await savedNamespace("old", Date.now() - 8 * day);
  const home = path.join(dir, "late");
  mkdirSync(home);

  assert.equal(await restoreSnapshot({ home, directory }), false);

  assert.equal(existsSync(directory), false);
  assert.equal(existsSync(path.join(home, "data")), false);
});

test("namespaces that start at the same time do not break the shared data", async () => {
  const directory = await savedNamespace("shared", Date.now());
  const save = () =>
    saveSnapshot({
      home: path.join(dir, "shared"),
      directory,
      envFile: "A=1\n",
    });
  const restore = async (_: unknown, index: number) => {
    const home = path.join(dir, `parallel-${index}`);
    mkdirSync(home);
    assert.equal(await restoreSnapshot({ home, directory }), true);
    assert.ok(existsSync(path.join(home, cluster, "PG_VERSION")));
  };
  // A process that stopped without a cleanup must not block the others.
  mkdirSync(`${path.dirname(directory)}.lock`);
  await Promise.all([save(), save(), ...[0, 1].map(restore), save()]);
});

async function processed(answers: object[][]) {
  const envFile = path.join(dir, "service.env");
  writeFileSync(envFile, "MEMEX_SERVICE_ROLE_KEY=test\n");
  const server = createServer((_, response) => {
    response.end(JSON.stringify(answers.shift()));
  }).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  try {
    return await seededPagesProcessed({
      envFile,
      apiUrl: `http://127.0.0.1:${port}`,
    });
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

test("data is complete only when each page is processed without an error", async () => {
  const running = { overall_status: "running" };
  const failed = {
    overall_status: "failed",
    last_error_message: "Insufficient credits",
  };
  const answers = [[running], []];
  assert.equal(await processed(answers), true);
  assert.equal(answers.length, 0);
  assert.equal(await processed([[running, failed]]), false);
});
