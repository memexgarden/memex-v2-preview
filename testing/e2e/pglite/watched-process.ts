import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";

const LAST_OUTPUT_LENGTH = 4_000;
const END_WAIT_MS = 1_000;

/**
 * Watches the process of a test server. A test then fails with the reason when
 * the process ends too early, and not with a plain "fetch failed".
 */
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
  return {
    failOnEarlyEnd,
    readOutput: () => output,
    fetch: (async (input, init) => {
      try {
        return await fetch(input, init);
      } catch (error) {
        // The connection breaks shortly before the process has ended.
        if (!init?.signal?.aborted)
          await Promise.race([ended, sleep(END_WAIT_MS)]);
        failOnEarlyEnd();
        throw error;
      }
    }) satisfies typeof fetch as typeof fetch,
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
