// @vitest-environment happy-dom
import { expect, it, onTestFinished } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import type { EditorCommandRequest } from "../types";
import { DashboardEditorCommandsLogic } from "./dashboard-editor-commands-logic";

it.each(["a restart", "an account switch"])(
  "finishes a send in the original editor without opening a route after %s",
  async (change) => {
    const original: string[] = [];
    const replacement: string[] = [];
    const { promise, resolve } = Promise.withResolvers<void>();
    function editor(operations: string[]) {
      return {
        async executeEditorCommand(request: EditorCommandRequest) {
          for (const operation of request.operations) {
            operations.push(operation.type);
            if (operation.type === "setDocumentContent") {
              await promise;
            }
          }
          return true;
        },
      };
    }
    let current = editor(original);
    let opened = false;
    const logic = new DashboardEditorCommandsLogic({
      services: { logger: new MemoryLoggerService() },
      initialInputs: {
        resolveEditorId: () => "agent-chat-1",
        getEditor: () => current,
        getPendingEditorCommands: () => [],
        enqueuePendingEditorCommand: () => {},
        getCurrentContentEntityId: () => undefined,
        hasActiveAgentSession: () => false,
        isInitialRouteResolved: () => true,
        openAgentChatRoute: () => {
          opened = true;
        },
        openSearchRoute: () => {},
        shouldBlockAgentChat: () => false,
        openNotesRoute: () => {},
        events: new EventEmitter<ExtUIEvent>(),
        initialEventBatch: undefined,
        dashboardContext: "dashboard",
        initialFocusedColumn: "search",
        initialRouteThreadRequest: undefined,
        shouldStartActionBarOnly: false,
        hasResolvedInitialRoute: true,
      },
    });
    await logic.initialize();
    onTestFinished(() => logic.cleanup());
    const command = logic.executeDashboardEditorCommand({
      target: "agent-chat",
      operations: [
        { type: "setDocumentContent", content: { type: "doc", content: [] } },
        { type: "confirmEdit", options: { instantExecute: true } },
      ],
    });
    expect(original).toEqual(["setDocumentContent"]);
    if (change === "a restart") {
      await logic.cleanup();
      await logic.initialize();
    } else {
      current = editor(replacement);
    }
    resolve();
    await command;
    expect({ original, replacement, opened }).toEqual({
      original: ["setDocumentContent", "confirmEdit"],
      replacement: [],
      opened: false,
    });
  },
);
