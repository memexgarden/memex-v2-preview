import { recordedCodexAnswer } from "../../provider-adapters/utils/test-codex-capture";
import type {
  ProcessExecutor,
  ProcessLaunchSpec,
  RuntimeOutputLine,
  RuntimeProcessExit,
  RuntimeProcessHandle,
} from "../types";

export type Frame = Record<string, unknown> & {
  id?: string | number;
  method?: string;
  params?: Record<string, unknown>;
};
type Phase = "commentary" | "final_answer";
type McpToolCall = {
  id: string;
  tool: string;
  status: string;
  error?: { message: string };
};

/**
 * The command of a provider. Codex begins each turn with recorded answers. The
 * test sends the rest of its output. A replay is the recorded output of a
 * whole run instead, which can also come from another provider.
 */
export class CodexProcess implements RuntimeProcessHandle {
  /** What the runtime sent, in its order. */
  readonly received: Frame[] = [];
  /** Codex can end before it answers a steering message. */
  answersSteering = true;
  private readonly queue: RuntimeOutputLine[] = [];
  private notify?: () => void;
  private onTurnRead?: () => void;
  private exit?: RuntimeProcessExit;
  private readonly exited = Promise.withResolvers<RuntimeProcessExit>();

  constructor(
    private readonly log: string[],
    private readonly onFirstTurn: (process: CodexProcess) => void,
    private readonly replay?: Frame[],
  ) {
    for (const frame of replay ?? []) this.frame(frame);
  }

  readonly output: AsyncIterable<RuntimeOutputLine> = {
    [Symbol.asyncIterator]: () => ({
      next: async () => {
        while (this.queue.length === 0 && !this.exit) {
          if (this.onTurnRead) {
            // The runtime has handled each earlier line.
            const startTurn = this.onTurnRead;
            this.onTurnRead = undefined;
            startTurn();
            continue;
          }
          await new Promise<void>((resolve) => {
            this.notify = resolve;
          });
        }
        const value = this.queue.shift();
        return value
          ? { value, done: false }
          : { value: undefined, done: true };
      },
    }),
  };

  line(channel: RuntimeOutputLine["channel"], line: string): void {
    this.queue.push({ channel, line });
    this.notify?.();
  }

  frame(frame: Frame): void {
    this.line("stdout", JSON.stringify(frame));
  }

  private item(state: "started" | "completed", item: object): void {
    this.frame({ method: `item/${state}`, params: { item } });
  }

  /** One part of an answer. OpenRouter models send no phase. */
  delta(text: string, options: { id?: string; phase?: Phase } = {}): void {
    const { id = "answer", phase } = options;
    if (phase) this.item("started", { id, type: "agentMessage", phase });
    this.frame({
      method: "item/agentMessage/delta",
      params: { itemId: id, delta: text },
    });
  }

  message(text: string, options: { id?: string; phase?: Phase } = {}): void {
    const { id = "answer", phase } = options;
    this.item("completed", { id, type: "agentMessage", phase, text });
  }

  reasoning(itemId: string, text: string): void {
    this.frame({
      method: "item/reasoning/summaryTextDelta",
      params: { itemId, summaryIndex: 0, delta: text },
    });
  }

  toolCall(state: "started" | "completed", call: McpToolCall): void {
    this.item(state, { type: "mcpToolCall", server: "memex", ...call });
  }

  requestApproval(id = 1): void {
    this.frame({
      id,
      method: "item/mcpToolCall/requestApproval",
      params: { tool: "write" },
    });
  }

  /** Sends a request to the Memex tools, as Codex does for a tool call. */
  async requestMemex(request: { method: string; params?: object }) {
    const { params } = this.received.find(
      ({ method }) => method === "thread/start",
    )!;
    const { memex } = (
      params!.config as {
        mcp_servers: Record<
          string,
          { url: string; http_headers: Record<string, string> }
        >;
      }
    ).mcp_servers;
    const response = await fetch(memex.url, {
      method: "POST",
      headers: { ...memex.http_headers, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...request }),
    });
    await response.text();
  }

  completeTurn(): void {
    this.frame({
      method: "turn/completed",
      params: { turn: { status: "completed" } },
    });
  }

  /** A complete answer, after which the runtime stops the process. */
  answer(text: string): void {
    this.delta(text);
    this.message(text);
    this.completeTurn();
  }

  end(code: number | null, signal: NodeJS.Signals | null = null): void {
    if (this.exit) return;
    this.exit = { code, signal };
    this.log.push("process.end");
    this.notify?.();
    this.exited.resolve(this.exit);
  }

  write(message: unknown): void {
    if (this.exit) throw new Error("Runtime stdin is closed");
    const frame = message as Frame;
    this.received.push(frame);
    if (this.replay) return;
    switch (frame.method) {
      case "initialize":
        return this.frame(recordedCodexAnswer("initialize"));
      case "thread/start":
      case "thread/resume":
        return this.frame(recordedCodexAnswer("thread"));
      case "turn/start":
        if (this.turnInputs.length === 1)
          this.onTurnRead = () => this.onFirstTurn(this);
        return this.frame(recordedCodexAnswer("turn"));
      case "turn/steer":
        if (this.answersSteering) this.frame({ id: frame.id, result: {} });
        return;
      case "turn/interrupt":
        this.log.push("process.stop");
    }
  }

  private textsOf(method: string): string[] {
    return this.received
      .filter((frame) => frame.method === method)
      .map(({ params }) => (params!.input as { text: string }[])[0].text);
  }

  get turnInputs(): string[] {
    return this.textsOf("turn/start");
  }

  /** The earlier messages of the chat that the first turn got. */
  earlierTurns(): { role: string; text: string }[] {
    const [, turns = ""] =
      this.turnInputs[0].match(
        /<earlier_conversation>\n.*\n([^]*)\n<\/earlier_conversation>/,
      ) ?? [];
    return [...turns.matchAll(/<(user|assistant)>\n([^]*?)\n<\/\1>/g)].map(
      ([, role, text]) => ({ role, text }),
    );
  }

  get steers(): string[] {
    return this.textsOf("turn/steer");
  }

  /** How often the runtime asked Codex to stop the turn. */
  get stops(): number {
    return this.received.filter(({ method }) => method === "turn/interrupt")
      .length;
  }

  /** The answers to the approval requests. */
  get decisions(): unknown[] {
    return this.received.flatMap(({ method, result }) =>
      method ? [] : [(result as { decision: string }).decision],
    );
  }

  writeInput(): void {}

  /** Ends the process, as a signal of the system does. */
  cancel(): void {
    if (this.exit) return;
    this.log.push("process.cancel");
    this.end(null, "SIGTERM");
  }

  wait(): Promise<RuntimeProcessExit> {
    return this.exited.promise;
  }
}

export type CodexTurn = (process: CodexProcess) => void | Promise<void>;

/** Starts one scripted Codex for each launch, as the system starts commands. */
export class CodexProcessExecutor implements ProcessExecutor {
  readonly launches: ProcessLaunchSpec[] = [];
  /** The processes whose turn runs, so that a Stop reaches the turn. */
  readonly processes: CodexProcess[] = [];

  constructor(
    private readonly options: {
      log: string[];
      turns?: (CodexTurn | undefined)[];
      replay?: Frame[];
      /** Runs while the system starts the command. */
      onStart?: () => Promise<void>;
    },
  ) {}

  async start(spec: ProcessLaunchSpec): Promise<RuntimeProcessHandle> {
    const { log, turns, replay, onStart } = this.options;
    const { signal } = spec;
    signal?.throwIfAborted();
    const turn = turns?.[this.launches.length];
    this.launches.push(spec);
    log.push("process.start");
    const startTurn = () => {
      this.processes.push(process);
      void turn?.(process);
    };
    const process = new CodexProcess(log, startTurn, replay);
    signal?.addEventListener("abort", () => process.cancel());
    await onStart?.();
    signal?.throwIfAborted();
    for (const message of spec.initialMessages ?? []) process.write(message);
    if (replay) startTurn();
    return process;
  }
}
