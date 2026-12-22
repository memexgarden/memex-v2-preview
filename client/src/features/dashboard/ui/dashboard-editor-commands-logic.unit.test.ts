// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { EditorCommandRequest } from "../types";
import {
  DashboardEditorCommandsLogic,
  type DashboardEditorCommandsInputs,
} from "./dashboard-editor-commands-logic";

const EDITOR_ID = "agent-chat-1";

/** An AI chat editor that records its operations and can hold or refuse the content. */
async function setup(options?: {
  hasEditor?: boolean;
  acceptsContent?: boolean;
  holdContent?: Promise<void>;
}) {
  const steps: string[] = [];
  const pending: EditorCommandRequest[] = [];
  const logger = new MemoryLoggerService();
  const events = new EventEmitter<ExtUIEvent>();
  events.listen((event) => {
    steps.push(event.type);
  });
  const editor = {
    executeEditorCommand: async (request: EditorCommandRequest) => {
      const types = request.operations.map(({ type }) => type);
      steps.push(`run ${types.join("+")}`);
      if (types.includes("setDocumentContent")) {
        await options?.holdContent;
        return options?.acceptsContent ?? true;
      }
      return true;
    },
  };
  const inputs: DashboardEditorCommandsInputs = {
    resolveEditorId: () => EDITOR_ID,
    getEditor: () => (options?.hasEditor === false ? null : editor),
    getPendingEditorCommands: () => pending,
    enqueuePendingEditorCommand: (_editorId, request) => {
      steps.push("queue");
      pending.push(request);
    },
    getCurrentContentEntityId: () => undefined,
    hasActiveAgentSession: () => false,
    isInitialRouteResolved: () => true,
    openAgentChatRoute: () => {
      steps.push("open agent-chat");
    },
    openSearchRoute: () => {
      steps.push("open search");
    },
    shouldBlockAgentChat: () => false,
    openNotesRoute: () => {
      steps.push("open notes");
    },
    events,
    initialEventBatch: undefined,
    dashboardContext: "dashboard",
    initialFocusedColumn: "search",
    initialRouteThreadRequest: undefined,
    shouldStartActionBarOnly: false,
    hasResolvedInitialRoute: true,
  };
  const logic = new DashboardEditorCommandsLogic({
    services: { logger },
    initialInputs: inputs,
  });
  await logic.initialize();
  onTestFinished(() => logic.cleanup());
  return { logic, steps, pending, logger };
}

const contentAndSend: EditorCommandRequest = {
  target: "agent-chat",
  operations: [
    { type: "setDocumentContent", content: { type: "doc", content: [] } },
    { type: "confirmEdit", options: { instantExecute: true } },
  ],
};

describe("DashboardEditorCommandsLogic", () => {
  it("sets the content, then opens the route, then runs the other operations", async () => {
    const { logic, steps, logger } = await setup();

    await logic.executeDashboardEditorCommand(contentAndSend);

    expect(steps).toEqual([
      "run setDocumentContent",
      "open agent-chat",
      "run confirmEdit",
    ]);
    expect(logger.entries).toEqual([]);
  });

  it("runs no other operation when the editor refuses the content", async () => {
    const { logic, steps, logger } = await setup({ acceptsContent: false });

    await logic.executeDashboardEditorCommand(contentAndSend);

    expect(steps).toEqual(["run setDocumentContent"]);
    expect(logger.entries).toMatchObject([
      { level: "error", message: "Editor command timed out before execution" },
    ]);
  });

  it("finishes a command that started before the dashboard closed", async () => {
    let release = () => {};
    const holdContent = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { logic, steps } = await setup({ holdContent });

    const command = logic.executeDashboardEditorCommand(contentAndSend);
    await logic.cleanup();
    release();
    await command;

    expect(steps).toContain("run confirmEdit");
  });

  it("queues a new draft before it starts the new chat session", async () => {
    const { logic, steps, pending } = await setup();
    const request: EditorCommandRequest = {
      ...contentAndSend,
      routing: "new-draft",
    };

    await logic.executeDashboardEditorCommand(request);

    expect(steps).toEqual(["queue", "open agent-chat", "newAgentChatSession"]);
    expect(pending).toEqual([request]);
  });

  it("queues a new draft without a session event when no editor is mounted", async () => {
    const { logic, steps } = await setup({ hasEditor: false });

    await logic.executeDashboardEditorCommand({
      ...contentAndSend,
      routing: "new-draft",
    });

    expect(steps).toEqual(["queue", "open agent-chat"]);
  });
});
