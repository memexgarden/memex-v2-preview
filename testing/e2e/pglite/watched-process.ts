import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";

const LAST_OUTPUT_LENGTH = 4_000;
const END_WAIT_MS = 1_000;

type ReadEarlyEnd = () => Promise<Error | undefined>;

/** Callers such as auth-js keep only the message of an error. */
function nameCause(error: unknown): unknown {
  if (!(error instanceof TypeError) || !(error.cause instanceof Error))
    return error;
  const { cause } = error;
  const code = "code" in cause ? `${cause.code}: ` : "";
  return new TypeError(`${error.message} (${code}${cause.message})`, { cause });
}

/**
 * A `fetch` for the server of a watched process. A failed request tells why the
 * process ended too early, or what broke the connection, and not only
 * "fetch failed".
 */
export function fetchFromProcess(waitForEarlyEnd: ReadEarlyEnd): typeof fetch {
  return async (input, init) => {
    try {
      return await fetch(input, init);
    } catch (error) {
      if (init?.signal?.aborted) throw error;
      throw (await waitForEarlyEnd()) ?? nameCause(error);
    }
  };
}

/** Keeps the last output of a test server and notices its end. */
export function watchProcess(child: ChildProcess) {
  let output = "";
  let isStopping = false;
  let earlyEnd: Error | undefined;
  for (const stream of [child.stdout, child.stderr])
    stream?.on("data", (chunk: Buffer) => {
      output = (output + chunk.toString()).slice(-LAST_OUTPUT_LENGTH);
    });
  // `close` comes after the last output, `exit` can come before it.
  const ended = once(child, "close").then(([code, signal]) => {
    if (isStopping) return;
    const reason = signal ? `signal ${signal}` : `exit code ${code}`;
    earlyEnd = new Error(
      `The test server ended before its stop with ${reason}. Its last output:\n${output}`,
    );
  });
  const failOnEarlyEnd = () => {
    if (earlyEnd) throw earlyEnd;
  };
  /** The connection of a request breaks shortly before the process has ended. */
  const waitForEarlyEnd: ReadEarlyEnd = async () => {
    await Promise.race([ended, sleep(END_WAIT_MS)]);
    return earlyEnd;
  };
  return {
    failOnEarlyEnd,
    waitForEarlyEnd,
    readOutput: () => output,
    fetch: fetchFromProcess(waitForEarlyEnd),
    stop: async () => {
      // An exit before this call is an early end, also while the last output
      // is still on its way.
      if (child.exitCode === null && child.signalCode === null) {
        isStopping = true;
        child.kill("SIGTERM");
      }
      await ended;
      failOnEarlyEnd();
    },
  };
}
