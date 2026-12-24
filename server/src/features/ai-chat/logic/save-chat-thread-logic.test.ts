import { readFileSync } from "node:fs";
import type { SaveChatThreadInput } from "@app/common/features/ai-chat/handlers/types";
import { describe, expect, it } from "vitest";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import {
  ChatThreadConflictError,
  InvalidChatThreadError,
} from "../utils/chat-thread-errors";
import { SaveChatThreadLogic } from "./save-chat-thread-logic";

const capture = JSON.parse(
  readFileSync(
    new URL(
      "../../../../../testing/e2e/captures/agent-chat-completed-turn.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as { title: string; question: string };

const input: SaveChatThreadInput = {
  threadId: "3f1c2a5e-6d0b-4c1a-9a51-0d5a7a1f0c11",
  metadata: { title: capture.title, agent_state: { revision: 2 } },
  expectedRevision: 2,
  createdAt: "2026-12-01T10:00:00.000Z",
  idempotencyKey: "save-1",
  messages: [{ id: "m1", role: "user", content: capture.question }],
};

function setUp(failures: { state?: unknown; messages?: unknown } = {}) {
  const calls: Array<[string, unknown]> = [];
  const logic = new SaveChatThreadLogic({
    storage: {
      aiChat: {
        persistThreadState: async (params) => {
          calls.push(["state", params]);
          if (failures.state) throw failures.state;
        },
        persistThreadMessages: async (params) => {
          calls.push(["messages", params]);
          if (failures.messages) throw failures.messages;
        },
      },
    },
  });
  const save = (
    changes: Partial<SaveChatThreadInput> = {},
    userId: string | null = "user-1",
  ) =>
    runBoundaryEffect(
      logic.execute({
        input: { ...input, ...changes },
        userId,
        startIndexing: (threadId) => calls.push(["index", threadId]),
      }),
    );
  return { calls, save, steps: () => calls.map(([name]) => name) };
}

describe("SaveChatThreadLogic", () => {
  it("saves the state, then the messages, for the caller and then indexes", async () => {
    const { calls, save } = setUp();
    await expect(save()).resolves.toEqual({ success: true });
    const { messages, ...state } = input;
    expect(calls).toEqual([
      ["state", { ...state, userId: "user-1" }],
      ["messages", { userId: "user-1", threadId: input.threadId, messages }],
      ["index", input.threadId],
    ]);
  });

  it("indexes a chat without messages", async () => {
    const { save, steps } = setUp();
    await save({ messages: [] });
    expect(steps()).toEqual(["state", "index"]);
  });

  it("answers a revision conflict with 409 and saves nothing more", async () => {
    const { save, steps } = setUp({
      state: { code: "PT409", message: "Chat thread revision conflict" },
    });
    const error = await save().catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(ChatThreadConflictError);
    expect(error).toMatchObject({
      httpStatus: 409,
      message: "Chat thread revision conflict",
    });
    expect(steps()).toEqual(["state"]);
  });

  it("indexes the saved title when the messages fail", async () => {
    const failure = new Error("Database is away");
    const { save, steps } = setUp({ messages: failure });
    await expect(save()).rejects.toBe(failure);
    expect(steps()).toEqual(["state", "messages", "index"]);
  });

  it("refuses a caller without an account", async () => {
    const { calls, save } = setUp();
    await expect(save({}, null)).rejects.toThrow("Authentication required");
    expect(calls).toEqual([]);
  });

  it.each([
    { threadId: "thread" },
    { metadata: [] },
    { expectedRevision: -1 },
    { createdAt: "yesterday" },
    { idempotencyKey: "" },
    { messages: {} as never },
  ])("refuses %o", async (changes) => {
    const { calls, save } = setUp();
    await expect(save(changes)).rejects.toBeInstanceOf(InvalidChatThreadError);
    expect(calls).toEqual([]);
  });
});
