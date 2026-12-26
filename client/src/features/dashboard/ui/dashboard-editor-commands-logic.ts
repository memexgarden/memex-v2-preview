import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { LogFields } from "@app/common/features/core/services/types";
import { Logic } from "@app/common/features/core/logic/logic";
import type { ViewListItem } from "@app/common/features/views/types";
import type { DashboardDisplayContext } from "../utils/action-bar-layout";
import { isAgentChatEditorCommandTarget } from "../utils/editor-command-types";
import {
  buildEditorCommandFromMentionRequest,
  withEditorCommandDefaults,
  type DashboardMentionRequest,
  type DashboardNotesRequest,
  type EditorCommandRequest,
} from "../utils/event-router";
import type { DashboardInnerProps, DashboardNavigationActions } from "../types";
import { prepareInitialEditorCommand } from "../utils/dashboard-initial-editor-command";
import type { ColumnType } from "../utils/dashboard-persisted-layout";
import {
  isAskAiDebugEnabled,
  normalizeDashboardEventWithDiagnostics,
} from "./dashboard-event-diagnostics";

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

interface CommandOptions {
  skipProviderCheck?: boolean;
  navigationSignal?: AbortSignal;
}

interface CommandEditor {
  executeEditorCommand: (request: EditorCommandRequest) => Promise<boolean>;
}

export interface DashboardEditorCommandsInputs {
  resolveEditorId: (request: EditorCommandRequest) => string | null;
  getEditor: (editorId: string) => CommandEditor | null;
  getPendingEditorCommands: (editorId: string) => EditorCommandRequest[];
  enqueuePendingEditorCommand: (
    editorId: string,
    request: EditorCommandRequest,
  ) => void;
  getCurrentContentEntityId: () => string | undefined;
  hasActiveAgentSession: () => boolean;
  isInitialRouteResolved: () => boolean;
  openAgentChatRoute: DashboardNavigationActions["openAgentChatRoute"];
  openSearchRoute: DashboardNavigationActions["openSearchRoute"];
  shouldBlockAgentChat: () => boolean;
  openNotesRoute: (request: DashboardNotesRequest) => void;
  events: DashboardInnerProps["events"];
  initialEventBatch: DashboardInnerProps["initialEventBatch"];
  dashboardContext: DashboardDisplayContext;
  initialFocusedColumn: ColumnType;
  initialRouteThreadRequest: DashboardInnerProps["initialRouteThreadRequest"];
  shouldStartActionBarOnly: boolean | undefined;
  hasResolvedInitialRoute: boolean;
}

export interface DashboardEditorCommandsDeps {
  services: Pick<DashboardInnerProps["services"], "logger">;
  initialInputs: DashboardEditorCommandsInputs;
}

/**
 * Runs editor commands in the dashboard's AI chat and notes editors, opening
 * the editor's route first, and opens the initial column when nothing else
 * opened a route.
 */
export class DashboardEditorCommandsLogic extends Logic<
  DashboardEditorCommandsDeps,
  Record<string, never>
> {
  private handledInitialEventBatchId: number | null = null;
  private fallbackRouteTimeoutId: number | undefined;

  constructor(deps: DashboardEditorCommandsDeps) {
    super({ deps, initialState: {} });
  }

  private logAskAi(event: string, fields: LogFields): void {
    if (isAskAiDebugEnabled()) {
      this.deps.services.logger.debug("[AskAI][dashboard] Editor command", {
        event,
        ...fields,
      });
    }
  }

  protected async onInitialize(): Promise<void> {
    this.runInitialEventBatch();
    this.scheduleFallbackRoute();
  }

  protected onInputsChange(previous: DashboardEditorCommandsInputs): void {
    const inputs = this.currentInputs;
    if (previous.initialEventBatch !== inputs.initialEventBatch) {
      this.runInitialEventBatch();
    }
    if (
      previous.hasResolvedInitialRoute !== inputs.hasResolvedInitialRoute ||
      previous.shouldStartActionBarOnly !== inputs.shouldStartActionBarOnly ||
      previous.dashboardContext !== inputs.dashboardContext ||
      previous.initialFocusedColumn !== inputs.initialFocusedColumn ||
      previous.initialRouteThreadRequest !== inputs.initialRouteThreadRequest
    ) {
      this.scheduleFallbackRoute();
    }
  }

  protected async onCleanup(): Promise<void> {
    window.clearTimeout(this.fallbackRouteTimeoutId);
  }

  /** A command that started runs to its end, also after the dashboard closes. */
  executeDashboardEditorCommand = (
    request: EditorCommandRequest,
    options?: CommandOptions,
  ): Promise<void> => runBoundaryEffect(this.executeCommand(request, options));

  private executeCommand(
    request: EditorCommandRequest,
    options?: CommandOptions,
  ): Effect.Effect<void, unknown> {
    const { logger } = this.deps.services;
    return Effect.gen({ self: this }, function* () {
      const {
        resolveEditorId,
        shouldBlockAgentChat,
        hasActiveAgentSession,
        getPendingEditorCommands,
        openAgentChatRoute,
      } = this.currentInputs;
      const isAgentChatTarget = isAgentChatEditorCommandTarget(request.target);
      if (
        isAgentChatTarget &&
        options?.skipProviderCheck !== true &&
        shouldBlockAgentChat()
      ) {
        return;
      }
      const editorId = resolveEditorId(request);
      if (
        request.skipIfAgentThreadExists === true &&
        isAgentChatTarget &&
        (hasActiveAgentSession() ||
          // An earlier auto-start is queued but not sent yet, so no
          // session id exists for it.
          (editorId != null &&
            getPendingEditorCommands(editorId).some((pendingCommand) =>
              pendingCommand.operations.some(
                (operation) =>
                  operation.type === "confirmEdit" &&
                  operation.options?.instantExecute === true,
              ),
            )))
      ) {
        if (!this.signal.aborted && !options?.navigationSignal?.aborted) {
          openAgentChatRoute(undefined, {
            skipProviderCheck: options?.skipProviderCheck,
          });
        }
        return;
      }
      this.logAskAi("executeDashboardEditorCommand:resolvedTarget", {
        editorId,
        requestId: request.id,
        target: request.target,
      });
      if (!editorId) {
        return;
      }
      const success = yield* this.deliverEditorCommand(
        request,
        editorId,
        options ?? {},
      );
      if (!success) {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: log a timed-out editor command even after the dashboard closes.
        logger.error("Editor command timed out before execution", {
          requestId: request.id,
          target: request.target,
          editorId,
        });
      }
    });
  }

  addMentionToDashboardEditor = (
    request: DashboardMentionRequest,
    options?: { navigationSignal: AbortSignal },
  ): Promise<void> =>
    this.executeDashboardEditorCommand(
      buildEditorCommandFromMentionRequest(request),
      options,
    );

  /** Opens the AI chat; a non-empty query fills its composer when the composer is empty. */
  openAgentChatWithQuery = (query: string): void => {
    const text = query.trim();
    if (text === "") {
      this.currentInputs.openAgentChatRoute();
      return;
    }
    void this.executeDashboardEditorCommand(
      withEditorCommandDefaults({
        target: "agent-chat",
        requireEmpty: true,
        operations: [
          {
            type: "setDocumentContent",
            content: {
              type: "doc",
              content: [
                {
                  type: "paragraph",
                  content: [{ type: "text", text }],
                },
              ],
            },
          },
          {
            type: "focus",
            mode: "focusEndWithoutHostScroll",
            force: true,
          },
        ],
      }),
    );
  };

  addViewToAIChat = (view: ViewListItem): void => {
    void this.executeDashboardEditorCommand(
      buildEditorCommandFromMentionRequest({
        target: "agent-chat",
        contentEntityId: `view:${view.id}`,
        routing: "last-active-editor",
      }),
    );
  };

  private prepareEditorCommandSurface(
    request: EditorCommandRequest,
    options: CommandOptions,
  ): void {
    if (this.signal.aborted || options.navigationSignal?.aborted) return;
    if (isAgentChatEditorCommandTarget(request.target)) {
      this.currentInputs.openAgentChatRoute(
        {
          threadId: request.threadId,
          messageId: request.messageId,
        },
        { skipProviderCheck: options.skipProviderCheck === true },
      );
      return;
    }
    if (request.target === "notes") {
      const referenceOperation = request.operations.find(
        (operation) => operation.type === "insertReference",
      );
      this.currentInputs.openNotesRoute({
        contentEntityId:
          this.currentInputs.getCurrentContentEntityId() ??
          (referenceOperation?.type === "insertReference"
            ? referenceOperation.contentEntityId
            : undefined),
      });
    }
  }

  private deliverEditorCommand(
    request: EditorCommandRequest,
    editorId: string,
    options: CommandOptions,
  ): Effect.Effect<boolean, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { getEditor, enqueuePendingEditorCommand } = this.currentInputs;
      const editor = getEditor(editorId);
      this.logAskAi("deliverEditorCommand:start", {
        editorId,
        hasEditor: editor != null,
        requestId: request.id,
        target: request.target,
        operationTypes: request.operations.map(({ type }) => type),
      });
      if (
        isAgentChatEditorCommandTarget(request.target) &&
        request.routing === "new-draft"
      ) {
        return yield* this.queueFreshDraftCommand({
          request,
          editorId,
          hadEditor: editor != null,
          options,
        });
      }
      if (!editor) {
        this.logAskAi("deliverEditorCommand:queueUnavailableEditor", {
          editorId,
          requestId: request.id,
          target: request.target,
        });
        enqueuePendingEditorCommand(editorId, request);
        this.prepareEditorCommandSurface(request, options);
        return true;
      }
      const documentContentOperations = request.operations.filter(
        (operation) => operation.type === "setDocumentContent",
      );
      if (documentContentOperations.length > 0) {
        return yield* this.deliverDocumentContentCommand({
          request,
          editorId,
          editor: getEditor(editorId) ?? editor,
          documentContentOperations,
          options,
        });
      }
      this.prepareEditorCommandSurface(request, options);
      const currentEditor = getEditor(editorId) ?? editor;
      const result = yield* call(() =>
        currentEditor.executeEditorCommand(request),
      );
      this.logAskAi("deliverEditorCommand:liveResult", {
        editorId,
        result,
        requestId: request.id,
        target: request.target,
      });
      return result;
    });
  }

  private queueFreshDraftCommand(params: {
    request: EditorCommandRequest;
    editorId: string;
    hadEditor: boolean;
    options: CommandOptions;
  }): Effect.Effect<boolean, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { request, editorId, hadEditor, options } = params;
      const { enqueuePendingEditorCommand, events } = this.currentInputs;
      enqueuePendingEditorCommand(editorId, request);
      this.prepareEditorCommandSurface(request, options);
      if (hadEditor) {
        yield* call(() =>
          events.emit({
            type: "newAgentChatSession",
            skipConfirmation: true,
          }),
        );
      }
      this.logAskAi("deliverEditorCommand:queuedFreshDraft", {
        editorId,
        hadEditor,
        requestId: request.id,
        target: request.target,
      });
      return true;
    });
  }

  /** Sets the document first, so the editor's route opens with its content. */
  private deliverDocumentContentCommand(params: {
    request: EditorCommandRequest;
    editorId: string;
    editor: CommandEditor;
    documentContentOperations: EditorCommandRequest["operations"];
    options: CommandOptions;
  }): Effect.Effect<boolean, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { request, editorId, editor, documentContentOperations, options } =
        params;
      const signal = this.signal;
      const contentResult = yield* call(() =>
        editor.executeEditorCommand({
          ...request,
          operations: documentContentOperations,
        }),
      );
      if (!contentResult) {
        return false;
      }
      if (
        !signal.aborted &&
        this.currentInputs.getEditor(editorId) === editor
      ) {
        this.prepareEditorCommandSurface(request, options);
      }
      const followUpOperations = request.operations.filter(
        (operation) => operation.type !== "setDocumentContent",
      );
      if (followUpOperations.length === 0) {
        return true;
      }
      // Only the editor that accepted the content can send it.
      const result = yield* call(() =>
        editor.executeEditorCommand({
          ...request,
          requireEmpty: false,
          operations: followUpOperations,
        }),
      );
      this.logAskAi("deliverEditorCommand:liveResult", {
        editorId,
        result,
        requestId: request.id,
        target: request.target,
      });
      return result;
    });
  }

  /** Runs the editor commands the dashboard was opened with, once. */
  private runInitialEventBatch(): void {
    const batch = this.currentInputs.initialEventBatch;
    if (batch == null || this.handledInitialEventBatchId === batch.id) {
      return;
    }
    this.handledInitialEventBatchId = batch.id;
    const initialCommands = batch.events.flatMap((event) =>
      normalizeDashboardEventWithDiagnostics({
        event,
        logger: this.deps.services.logger,
      }).flatMap((command) =>
        command.type === "executeEditorCommand"
          ? [prepareInitialEditorCommand(command.request)]
          : [],
      ),
    );
    this.logAskAi("initialEventBatch received", {
      batchId: batch.id,
      eventCount: batch.events.length,
      initialCommands: initialCommands.map((command) => ({
        id: command.id,
        target: command.target,
        routing: command.routing,
        editorId: command.editorId,
        threadId: command.threadId,
        messageId: command.messageId,
        operationTypes: command.operations.map(({ type }) => type),
        postAction: command.postAction?.type,
      })),
    });
    for (const command of initialCommands) {
      void this.executeDashboardEditorCommand(command);
    }
  }

  /** Opens the initial column right after mount unless a route opened. */
  private scheduleFallbackRoute(): void {
    window.clearTimeout(this.fallbackRouteTimeoutId);
    this.fallbackRouteTimeoutId = undefined;
    const { hasResolvedInitialRoute, shouldStartActionBarOnly } =
      this.currentInputs;
    if (hasResolvedInitialRoute || shouldStartActionBarOnly) {
      return;
    }
    this.fallbackRouteTimeoutId = window.setTimeout(() => {
      const inputs = this.currentInputs;
      if (inputs.isInitialRouteResolved()) {
        return;
      }
      if (
        inputs.dashboardContext !== "sidebar" &&
        inputs.initialFocusedColumn === "agent-chat"
      ) {
        inputs.openAgentChatRoute(inputs.initialRouteThreadRequest, {
          syncUrl: false,
        });
        return;
      }
      inputs.openSearchRoute(undefined, { syncUrl: false });
    }, 0);
  }
}
