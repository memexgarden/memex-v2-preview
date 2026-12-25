import { once } from "node:events";
import { connect, createServer, type AddressInfo, type Socket } from "node:net";
import { Effect, Exit } from "effect";
import { expect, it, onTestFinished } from "vitest";
import {
  readDirectPgEffect,
  runDirectPgReadTransaction,
} from "../storage/backend-read-query";
import { createTestBackend } from "../tests/api";
import { getDirectPgPool, type DirectPgClient } from "./direct-pg-pool";

/** An address of the test database whose open connections a test can cut. */
async function openCuttableDatabase(databaseUrl: string) {
  const target = new URL(databaseUrl);
  const sockets = new Set<Socket>();
  const proxy = createServer((client) => {
    const database = connect(Number(target.port), target.hostname);
    for (const socket of [client, database]) {
      sockets.add(socket);
      socket.on("error", () => {});
      socket.on("close", () => {
        sockets.delete(socket);
        client.destroy();
        database.destroy();
      });
    }
    client.pipe(database).pipe(client);
  }).listen(0, "127.0.0.1");
  await once(proxy, "listening");
  const cut = () => {
    for (const socket of sockets) socket.destroy();
  };
  onTestFinished(() => {
    cut();
    proxy.close();
  });
  const url = new URL(databaseUrl);
  url.hostname = "127.0.0.1";
  url.port = String((proxy.address() as AddressInfo).port);
  return { url: url.href, cut };
}

it("fails only the read of a database connection that breaks", async () => {
  const backend = await createTestBackend();
  onTestFinished(() => backend.close());
  const user = await backend.createUser();
  const database = await openCuttableDatabase(backend.stack.databaseUrl);
  process.env.MEMEX_DIRECT_DATABASE_URL = database.url;
  process.env.SEARCH_PG_POOL_MAX = "1";
  const reports: string[] = [];
  const read = (query: (client: DirectPgClient) => Promise<unknown>) =>
    Effect.runPromiseExit(
      readDirectPgEffect({
        getPool: () => getDirectPgPool(() => reports.push("pool")),
        onError: () => reports.push("read"),
        run: (client, signal) =>
          runDirectPgReadTransaction({
            client,
            signal,
            query,
            onRollbackError: () => reports.push("rollback"),
          }),
      }),
    );
  const readProfile = async (client: DirectPgClient) =>
    (
      await client.query<{ id: string }>(
        "select id from public.user_profiles where id = $1",
        [user.id],
      )
    ).rows;

  const broken = await read(async (client) => {
    const answer = client.query("select pg_sleep(30)");
    database.cut();
    return answer;
  });

  expect(Exit.isFailure(broken)).toBe(true);
  expect(reports).toEqual(["read"]);
  // The pool holds one connection, so this read needs a new one.
  expect(await read(readProfile)).toEqual(Exit.succeed([{ id: user.id }]));
  expect(reports).toEqual(["read"]);
});
