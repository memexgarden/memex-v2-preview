import type { PGlite } from "@electric-sql/pglite";
import { once } from "node:events";
import { createServer, type AddressInfo, type Socket } from "node:net";

const SSL_REQUEST = 80877103;
const QUERY = "Q".charCodeAt(0);
const SYNC = "S".charCodeAt(0);
const TERMINATE = "X".charCodeAt(0);
const IDLE = "I".charCodeAt(0);

function message(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(5);
  head.write(type);
  head.writeUInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
}

/** Trust authentication, the text encoding and "ready for a query". */
const STARTUP_ANSWER = Buffer.concat([
  message("R", Buffer.alloc(4)),
  message("S", Buffer.from("client_encoding\0UTF8\0")),
  message("S", Buffer.from("standard_conforming_strings\0on\0")),
  message("Z", Buffer.from("I")),
]);

/**
 * Gives PGlite a Postgres address, so that the server reads its database with
 * `pg` as in production. PGlite has one session. `runAlone` keeps a query out
 * of the transactions of other requests, and a transaction keeps its turn until
 * it ends.
 */
export async function servePostgresAddress({
  getDatabase,
  runAlone,
}: {
  getDatabase: () => PGlite;
  runAlone: <A>(work: () => Promise<A>) => Promise<A>;
}) {
  const createSession = () => {
    let database: PGlite;
    let endTurn: (() => void) | undefined;
    const startTurn = () =>
      new Promise<void>((resolve, reject) => {
        runAlone(() => {
          database = getDatabase();
          const { promise, resolve: end } = Promise.withResolvers<void>();
          endTurn = end;
          resolve();
          return promise;
        }).catch(reject);
      });
    const finish = () => {
      endTurn?.();
      endTurn = undefined;
    };
    return {
      answer: async (batch: Buffer) => {
        if (!endTurn) await startTurn();
        const result = Buffer.from(await database.execProtocolRaw(batch));
        if (result.at(-1) === IDLE) finish();
        return result;
      },
      /** A lost connection takes back its open transaction. */
      close: async () => {
        if (!endTurn) return;
        await database.exec("rollback").finally(finish);
      },
    };
  };

  const serve = async (
    socket: Socket,
    { answer }: ReturnType<typeof createSession>,
  ) => {
    let received = Buffer.alloc(0);
    let batch: Buffer[] = [];
    let isStarted = false;
    for await (const chunk of socket) {
      received = Buffer.concat([received, chunk as Buffer]);
      for (;;) {
        // Only the first messages of a connection have no type byte.
        const typeLength = isStarted ? 1 : 0;
        if (received.length < typeLength + 4) break;
        const length = typeLength + received.readUInt32BE(typeLength);
        if (received.length < length) break;
        const next = received.subarray(0, length);
        received = received.subarray(length);
        if (!isStarted) {
          if (next.readUInt32BE(4) === SSL_REQUEST) {
            socket.write("N");
            continue;
          }
          isStarted = true;
          socket.write(STARTUP_ANSWER);
          continue;
        }
        if (next[0] === TERMINATE) {
          socket.end();
          continue;
        }
        batch.push(next);
        if (next[0] !== QUERY && next[0] !== SYNC) continue;
        const result = await answer(Buffer.concat(batch));
        batch = [];
        socket.write(result);
      }
    }
  };

  const server = createServer((socket) => {
    const session = createSession();
    serve(socket, session)
      .finally(session.close)
      .catch((error: Error) => socket.destroy(error));
    socket.on("error", (error) => console.error(error));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return {
    url: `postgres://postgres@127.0.0.1:${port}/postgres?sslmode=disable`,
    close: () => server.close(),
  };
}
