import { randomUUID } from "node:crypto";
import { once } from "node:events";
import http from "node:http";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { App } from "@supabase/lite";
import {
  createDatabaseTemplate,
  openTestDatabase,
} from "../../../../../testing/e2e/pglite/database";
import { toWebRequest, writeWebResponse } from "../../core/utils/node-http";

const TERMINATE = 0x58;
const QUERY = 0x51;
const SYNC = 0x53;
const READY_IN_TRANSACTION = "T".charCodeAt(0);
const READY_AFTER_FAILURE = "E".charCodeAt(0);

function serverMessage(type: string, body: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeInt32BE(body.length + 4);
  return Buffer.concat([Buffer.from(type), length, body]);
}

const authenticationOk = serverMessage("R", Buffer.alloc(4));
const readyForQuery = serverMessage("Z", Buffer.from("I"));

/** The settings of a client: its login role and its search path. */
function readStartup(packet: Buffer) {
  const fields = packet.subarray(8).toString().split("\0");
  const values = new Map<string, string>();
  for (let index = 0; index + 1 < fields.length; index += 2) {
    values.set(fields[index]!, fields[index + 1]!);
  }
  return {
    role: values.get("user")!,
    searchPath: /search_path=(\S+)/.exec(values.get("options") ?? "")?.[1],
  };
}

/** Holds the first call whose text matches, until the test releases it. */
function createHolds() {
  const holds: {
    matches: (text: string) => boolean;
    reached: () => void;
    released: Promise<void>;
  }[] = [];
  return {
    hold(matches: (text: string) => boolean) {
      const reached = Promise.withResolvers<void>();
      const released = Promise.withResolvers<void>();
      holds.push({
        matches,
        reached: reached.resolve,
        released: released.promise,
      });
      return { reached: reached.promise, release: released.resolve };
    },
    async pass(text: string) {
      const index = holds.findIndex(({ matches }) => matches(text));
      if (index === -1) return;
      const [held] = holds.splice(index, 1);
      held!.reached();
      await held!.released;
    },
  };
}

/**
 * A real database with every migration, in this process. Memex Auth and the
 * session check of the functions reach it over the PostgreSQL protocol, and
 * the other calls of the functions over the HTTP protocol of PostgREST.
 */
export async function openCoreDatabase() {
  const connection = await openTestDatabase(await createDatabaseTemplate());
  const { driver } = connection;
  const { hold, pass } = createHolds();
  const secretKey = `sb_secret_${randomUUID().replaceAll("-", "")}`;
  const app = new App({
    connection,
    auth: {
      enabled: true,
      jwt_secret: randomUUID() + randomUUID(),
      publishable_key: "sb_publishable_memex_pglite",
      secret_key: secretKey,
      site_url: "http://127.0.0.1",
      email: { enable_confirmations: false },
    },
    options: { server: { disableFallback: true } },
  });
  await app.init();

  // All clients share one connection, so a transaction of one client ends
  // before the work of another client starts.
  let last: Promise<unknown> = Promise.resolve();
  const inOrder = <Result>(work: () => Promise<Result>): Promise<Result> => {
    const result = last.then(work);
    last = result.catch(() => {});
    return result;
  };

  async function serveClient(socket: Socket) {
    const messages = readMessages(socket);
    const startup = (await messages.next()).value;
    if (!startup) return;
    const { role, searchPath } = readStartup(startup);
    socket.write(Buffer.concat([authenticationOk, readyForQuery]));

    const nextBatch = async () => {
      const batch: Buffer[] = [];
      for (;;) {
        // A for-await loop would end the messages when it returns.
        const message = (await messages.next()).value;
        if (!message || message[0] === TERMINATE) return null;
        batch.push(message);
        if (message[0] !== SYNC && message[0] !== QUERY) continue;
        const complete = Buffer.concat(batch);
        await pass(complete.toString("latin1"));
        return complete;
      }
    };
    for (;;) {
      let work = await nextBatch();
      if (!work) return;
      await inOrder(async () => {
        await driver.exec(
          `set role "${role}"; set search_path = ${searchPath ?? "public"}`,
        );
        while (work) {
          const answer = await driver.execProtocolRaw(work);
          socket.write(answer);
          const status = answer.at(-1);
          const isOpen =
            status === READY_IN_TRANSACTION || status === READY_AFTER_FAILURE;
          work = isOpen ? await nextBatch() : null;
          if (isOpen && !work) await driver.exec("rollback");
        }
        await driver.exec("reset role; reset search_path");
      });
    }
  }

  const sockets = new Set<Socket>();
  const wire = createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => undefined);
    socket.once("close", () => sockets.delete(socket));
    void serveClient(socket).finally(() => socket.end());
  }).listen(0, "127.0.0.1");
  const rest = http.createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url ?? "/", "http://127.0.0.1");
      url.pathname = url.pathname.replace("/api/v1/rest", "/rest/v1");
      const received = await toWebRequest({
        request,
        url,
        maxBodyBytes: 10_000_000,
      });
      const body = received.body ? await received.text() : undefined;
      const headers = new Headers(received.headers);
      headers.set("apikey", headers.get("x-memex-key") ?? "");
      headers.delete("x-memex-key");
      await pass(`${received.method} ${url.pathname}${url.search} ${body}`);
      const answer = await inOrder(async () =>
        app.fetch(new Request(url, { method: received.method, headers, body })),
      );
      await writeWebResponse({
        requestMethod: received.method,
        source: answer,
        target: response,
      });
    })().catch((error: unknown) => {
      console.error(error);
      response.destroy();
    });
  });
  rest.listen(0, "127.0.0.1");
  await Promise.all([once(wire, "listening"), once(rest, "listening")]);
  const { port } = wire.address() as AddressInfo;

  return {
    secretKey,
    restOrigin: `http://127.0.0.1:${(rest.address() as AddressInfo).port}`,
    urlFor: (role: string) => `postgres://${role}@127.0.0.1:${port}/postgres`,
    hold,
    async query<Row>(sql: string, values: unknown[]): Promise<Row[]> {
      return (await inOrder(() => driver.query<Row>(sql, values))).rows;
    },
    async close() {
      wire.close();
      for (const socket of sockets) socket.destroy();
      rest.close();
      rest.closeAllConnections();
      await connection.close();
    },
  };
}

/** The startup packet of a client, then each of its messages. */
async function* readMessages(socket: Socket): AsyncGenerator<Buffer, void> {
  let received = Buffer.alloc(0);
  let typeBytes = 0;
  try {
    for await (const chunk of socket) {
      received = Buffer.concat([received, chunk as Buffer]);
      while (received.length >= typeBytes + 4) {
        const end = typeBytes + received.readInt32BE(typeBytes);
        if (received.length < end) break;
        yield received.subarray(0, end);
        received = received.subarray(end);
        typeBytes = 1;
      }
    }
  } catch {
    // The process under test ended with its connection open.
  }
}
