import type {
  AiExecutionEvent,
  AiExecutionEventPayload,
} from "../../core/types";
import type {
  RuntimeOutputLine,
  RuntimeProcessExit,
  RuntimeProcessHandle,
} from "./process-executor";

export type Frame = Record<string, unknown>;
export type LiveEvent = AiExecutionEvent;
export function payloadOf(event: LiveEvent): AiExecutionEventPayload {
  const {
    version: _version,
    id: _id,
    executionId: _executionId,
    sequence: _sequence,
    occurredAt: _occurredAt,
    provider: _provider,
    ...payload
  } = event;
  return payload as AiExecutionEventPayload;
}
export const directories: string[] = [];

export type TurnScript = (turn: FakeCodexProcess, turnId: string) => void;

/** Plays the Codex app-server side of a run, one script per turn. */
export class FakeCodexProcess implements RuntimeProcessHandle {
  readonly written: Frame[] = [];
  private readonly queue: RuntimeOutputLine[] = [];
  private notify?: () => void;
  private ended = false;
  private turnCount = 0;
  private exitResolve!: (exit: RuntimeProcessExit) => void;
  private readonly exited = new Promise<RuntimeProcessExit>((resolve) => {
    this.exitResolve = resolve;
  });
  holdTurnResponse = false;
  private heldTurn?: () => void;

  constructor(private readonly turns: TurnScript[]) {
    this.emit({ id: "initialize", result: {} });
  }

  readonly output: AsyncIterable<RuntimeOutputLine> = {
    [Symbol.asyncIterator]: () => ({
      next: async () => {
        while (this.queue.length === 0 && !this.ended) {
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

  emit(frame: Frame): void {
    this.queue.push({ channel: "stdout", line: JSON.stringify(frame) });
    this.notify?.();
  }

  write(message: unknown): void {
    const frame = message as Frame;
    this.written.push(frame);
    if (frame.id === "thread") {
      this.emit({ id: "thread", result: { thread: { id: "thread-1" } } });
    }
    if (frame.method === "turn/start") {
      this.turnCount += 1;
      const turnId = `turn-${this.turnCount}`;
      const script = this.turns[this.turnCount - 1];
      const respond = () => {
        this.emit({ id: "turn", result: { turn: { id: turnId } } });
        script?.(this, turnId);
      };
      if (this.holdTurnResponse) this.heldTurn = respond;
      else respond();
    }
    if (frame.method === "turn/interrupt") {
      this.emit({
        method: "turn/completed",
        params: { turn: { id: "turn-1", status: "interrupted" } },
      });
    }
  }

  releaseTurnResponse(): void {
    this.holdTurnResponse = false;
    this.heldTurn?.();
  }

  writeInput(): void {}

  cancel(): void {
    if (this.ended) return;
    this.ended = true;
    this.notify?.();
    this.exitResolve({ code: 143, signal: "SIGTERM", timedOut: false });
  }

  wait(): Promise<RuntimeProcessExit> {
    return this.exited;
  }

  turnStarts(): Frame[] {
    return this.written.filter((frame) => frame.method === "turn/start");
  }
}

export function answer(process: FakeCodexProcess, text: string): void {
  const item = {
    id: `answer-${process.turnStarts().length}`,
    type: "agentMessage",
    phase: "final_answer",
    text,
  };
  process.emit({ method: "item/started", params: { item } });
  process.emit({ method: "item/completed", params: { item } });
}

export function completeTurn(process: FakeCodexProcess, turnId: string): void {
  process.emit({
    method: "turn/completed",
    params: { turn: { id: turnId, status: "completed" } },
  });
}

/** Replays captured provider stdout, optionally holding before one frame. */
export class FakeReplayProcess implements RuntimeProcessHandle {
  readonly written: unknown[] = [];
  private readonly queue: RuntimeOutputLine[] = [];
  private notify?: () => void;
  private ended = false;
  private exitResolve!: (exit: RuntimeProcessExit) => void;
  private readonly exited = new Promise<RuntimeProcessExit>((resolve) => {
    this.exitResolve = resolve;
  });

  constructor(
    private readonly frames: Frame[],
    private holdBefore = frames.length,
  ) {
    this.emitUpTo(this.holdBefore);
  }

  readonly output: AsyncIterable<RuntimeOutputLine> = {
    [Symbol.asyncIterator]: () => ({
      next: async () => {
        while (this.queue.length === 0 && !this.ended) {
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

  private emitted = 0;
  private emitUpTo(end: number): void {
    for (; this.emitted < end; this.emitted += 1) {
      this.queue.push({
        channel: "stdout",
        line: JSON.stringify(this.frames[this.emitted]),
      });
    }
    this.notify?.();
  }

  /** Emits the held frame and everything after it. */
  release(): void {
    this.holdBefore = this.frames.length;
    this.emitUpTo(this.frames.length);
  }

  write(message: unknown): void {
    this.written.push(message);
  }

  writeInput(): void {}

  cancel(): void {
    if (this.ended) return;
    this.ended = true;
    this.notify?.();
    this.exitResolve({ code: 143, signal: "SIGTERM", timedOut: false });
  }

  wait(): Promise<RuntimeProcessExit> {
    return this.exited;
  }
}
