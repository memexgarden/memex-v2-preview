import { once } from "node:events";
import { createServer } from "node:net";

/**
 * Linux gives out ports from 32768 and macOS from 49152, to a server on port 0
 * and to each outgoing connection. Neither gives out a port of this range.
 */
const FIRST_PORT = 29_000;
const END_PORT = 32_768;
const BLOCK_SIZE = 32;

/** Another error than a port in use is a fault of the machine, so it fails the test. */
async function listenOn(port: number) {
  const server = createServer().listen(port, "127.0.0.1");
  try {
    await once(server, "listening");
    return server;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EADDRINUSE") return;
    throw error;
  }
}

/**
 * Takes a block of ports for this process. The first port of the block stays
 * open until the process ends, so that no other test process takes the block.
 */
async function takeBlock() {
  for (
    let first = FIRST_PORT;
    first + BLOCK_SIZE <= END_PORT;
    first += BLOCK_SIZE
  ) {
    const owner = await listenOn(first);
    if (!owner) continue;
    owner.unref();
    return first;
  }
  throw new Error("Other test processes have all blocks of test ports");
}

let block: Promise<number> | undefined;
let calls = 0;

/**
 * A port for a process that cannot report a port that the system chose. It
 * stays free until that process listens on it.
 */
export async function getFreePort() {
  const first = await (block ??= takeBlock());
  for (let tries = 1; tries < BLOCK_SIZE; tries += 1) {
    const port = first + 1 + (calls++ % (BLOCK_SIZE - 1));
    const server = await listenOn(port);
    if (!server) continue;
    server.close();
    await once(server, "close");
    return port;
  }
  throw new Error(`All test ports from ${first} are in use`);
}
