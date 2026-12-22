import type {
  ProcessExecutor,
  ProcessLaunchSpec,
  RuntimeOutputLine,
  RuntimeProcessExit,
  RuntimeProcessHandle,
} from "../../provider-execution/utils/process-executor";

type JsonRpcMessage = { id?: string; method?: string; [key: string]: unknown };

/** What the scripted provider command does with each message on its stdin. */
export type ProcessScript = {
  /** Lines that the command prints without input. It exits after them. */
  prints?: { lines: RuntimeOutputLine[]; exitCode: number };
  /** The frames or raw lines that the command prints as the answer. */
  answer?: (message: JsonRpcMessage) => Array<unknown>;
};

/** A provider command that runs in memory. Its output ends when it stops. */
export class ScriptedProcessExecutor implements ProcessExecutor {
  readonly launches: ProcessLaunchSpec[] = [];
  readonly received: JsonRpcMessage[] = [];
  /** How many started processes were not stopped yet. */
  running = 0;

  constructor(private readonly script: ProcessScript) {}

  async start(spec: ProcessLaunchSpec): Promise<RuntimeProcessHandle> {
    this.launches.push(spec);
    this.running += 1;
    const queued: RuntimeOutputLine[] = [];
    const waiting: Array<(result: IteratorResult<RuntimeOutputLine>) => void> =
      [];
    let ended = false;
    let resolveExit!: (exit: RuntimeProcessExit) => void;
    const exit = new Promise<RuntimeProcessExit>((resolve) => {
      resolveExit = resolve;
    });
    const print = (line: RuntimeOutputLine) => {
      const waiter = waiting.shift();
      if (waiter) waiter({ value: line, done: false });
      else queued.push(line);
    };
    const end = (code: number | null) => {
      if (ended) return;
      ended = true;
      this.running -= 1;
      for (const waiter of waiting.splice(0)) {
        waiter({ value: undefined, done: true });
      }
      resolveExit({ code, signal: code === null ? "SIGTERM" : null });
    };
    const receive = (message: unknown) => {
      const frame = message as JsonRpcMessage;
      this.received.push(frame);
      for (const output of this.script.answer?.(frame) ?? []) {
        print({
          channel: "stdout",
          line: typeof output === "string" ? output : JSON.stringify(output),
        });
      }
    };

    for (const message of spec.initialMessages ?? []) receive(message);
    if (this.script.prints) {
      for (const line of this.script.prints.lines) print(line);
      end(this.script.prints.exitCode);
    }
    return {
      output: {
        [Symbol.asyncIterator]: () => ({
          next: () => {
            const line = queued.shift();
            if (line) return Promise.resolve({ value: line, done: false });
            if (ended) {
              return Promise.resolve({ value: undefined, done: true });
            }
            return new Promise((resolve) => waiting.push(resolve));
          },
        }),
      },
      write: receive,
      writeInput: () => undefined,
      cancel: () => end(null),
      wait: () => exit,
    };
  }
}
