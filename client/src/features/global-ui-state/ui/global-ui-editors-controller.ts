import type { MemexEditorRef } from "@/features/editor/types";
import type { EditorCommandRequest } from "@/features/dashboard/types";
import { withLocalReferenceDisplayTitleFallback } from "@/features/core/utils/reference-display-title";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUIEditorsControllerDeps = Pick<
  GlobalUIPartDeps,
  | "addContentEntitiesToCache"
  | "getState"
  | "isAskAiDebugEnabled"
  | "services"
  | "setSharedState"
>;

export type WaitForEditorOptions = {
  timeoutMs?: number;
  requireReady?: boolean;
  requireEmpty?: boolean;
};

type EditorWaiter = {
  generation: number;
  options: Required<WaitForEditorOptions>;
  resolve: (editor: MemexEditorRef | null) => void;
  timeoutId: ReturnType<typeof setTimeout>;
};

/**
 * Keeps the registered note editors, the active editor and the editor
 * commands that wait for an editor to mount.
 */
export class GlobalUIEditorsController {
  constructor(private readonly deps: GlobalUIEditorsControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  private editorRefs: Record<string, MemexEditorRef> = {};
  private editorGenerations: Record<string, number> = {};
  private editorWaiters: Record<string, EditorWaiter[]> = {};
  private pendingEditorCommandRequests: Record<string, EditorCommandRequest[]> =
    {};
  private pendingEditorCommandRequestId = 0;

  setActiveEditorId = (editorId: string | null) => {
    if ((this.state.activeEditorId ?? null) === editorId) {
      return;
    }
    this.deps.setSharedState({
      activeEditorId: editorId ?? undefined,
      lastActiveEditorId:
        editorId != null ? editorId : this.state.lastActiveEditorId,
    });
  };

  getActiveEditor = (): MemexEditorRef | null => {
    const activeEditorId = this.state.activeEditorId;
    return activeEditorId ? (this.editorRefs[activeEditorId] ?? null) : null;
  };

  getEditor = (editorId: string): MemexEditorRef | null => {
    return this.editorRefs[editorId] || null;
  };

  getEditorRefs = (): Record<string, MemexEditorRef> => {
    return this.editorRefs;
  };

  enqueuePendingEditorCommand = (
    editorId: string,
    request: EditorCommandRequest,
  ): void => {
    const pendingBefore =
      this.pendingEditorCommandRequests[editorId]?.length ?? 0;
    const requestId = request.id ?? this.pendingEditorCommandRequestId + 1;
    this.pendingEditorCommandRequestId = Math.max(
      this.pendingEditorCommandRequestId,
      requestId,
    );
    const queuedRequest = {
      ...request,
      id: requestId,
    };

    for (const operation of request.operations) {
      if (operation.type === "insertReference" && operation.contentEntity) {
        this.deps.addContentEntitiesToCache([
          withLocalReferenceDisplayTitleFallback(operation.contentEntity),
        ]);
      }
      if (
        operation.type === "setDocumentContent" &&
        operation.contentEntities?.length
      ) {
        this.deps.addContentEntitiesToCache(
          operation.contentEntities.map((contentEntity) =>
            withLocalReferenceDisplayTitleFallback(contentEntity),
          ),
        );
      }
    }

    this.pendingEditorCommandRequests[editorId] = [
      ...(this.pendingEditorCommandRequests[editorId] ?? []),
      queuedRequest,
    ];
    if (this.deps.isAskAiDebugEnabled()) {
      this.deps.services.logger.debug("[AskAI][global-editor-queue] enqueue", {
        editorId,
        requestId,
        pendingBefore,
        pendingAfter: this.pendingEditorCommandRequests[editorId]?.length ?? 0,
        operationTypes: queuedRequest.operations.map(({ type }) => type),
      });
    }
  };

  getPendingEditorCommands = (editorId: string): EditorCommandRequest[] => {
    const pendingCommands = [
      ...(this.pendingEditorCommandRequests[editorId] ?? []),
    ];
    if (this.deps.isAskAiDebugEnabled()) {
      this.deps.services.logger.debug(
        "[AskAI][global-editor-queue] getPending",
        {
          editorId,
          count: pendingCommands.length,
          commandIds: pendingCommands.map((command) => command.id),
        },
      );
    }
    return pendingCommands;
  };

  acknowledgePendingEditorCommands = (
    editorId: string,
    commandIds: number[],
  ): void => {
    if (commandIds.length === 0) {
      if (this.deps.isAskAiDebugEnabled()) {
        this.deps.services.logger.debug(
          "[AskAI][global-editor-queue] acknowledge skipped empty ids",
          {
            editorId,
          },
        );
      }
      return;
    }

    const pendingCommands = this.pendingEditorCommandRequests[editorId];
    if (!pendingCommands?.length) {
      if (this.deps.isAskAiDebugEnabled()) {
        this.deps.services.logger.debug(
          "[AskAI][global-editor-queue] acknowledge no pending commands",
          {
            editorId,
            commandIds,
          },
        );
      }
      return;
    }

    const acknowledgedCommandIds = new Set(commandIds);
    const remainingCommands = pendingCommands.filter(
      (request) =>
        request.id == null || !acknowledgedCommandIds.has(request.id),
    );

    if (remainingCommands.length === 0) {
      delete this.pendingEditorCommandRequests[editorId];
      if (this.deps.isAskAiDebugEnabled()) {
        this.deps.services.logger.debug(
          "[AskAI][global-editor-queue] acknowledge removed all",
          {
            editorId,
            commandIds,
            pendingBefore: pendingCommands.length,
            pendingAfter: 0,
          },
        );
      }
      return;
    }

    this.pendingEditorCommandRequests[editorId] = remainingCommands;
    if (this.deps.isAskAiDebugEnabled()) {
      this.deps.services.logger.debug(
        "[AskAI][global-editor-queue] acknowledge partial",
        {
          editorId,
          commandIds,
          pendingBefore: pendingCommands.length,
          pendingAfter: remainingCommands.length,
          remainingCommandIds: remainingCommands.map((command) => command.id),
        },
      );
    }
  };

  hasPendingEditorCommands = (editorId: string): boolean => {
    return (this.pendingEditorCommandRequests[editorId]?.length ?? 0) > 0;
  };

  private getEditorGeneration(editorId: string): number {
    return this.editorGenerations[editorId] ?? 0;
  }

  private canUseEditor(
    editor: MemexEditorRef,
    options: Required<WaitForEditorOptions>,
  ): boolean {
    if (
      options.requireReady &&
      typeof editor.isReady === "function" &&
      !editor.isReady()
    ) {
      return false;
    }

    if (options.requireEmpty && !editor.isEmpty()) {
      return false;
    }

    return true;
  }

  private resolveEditorWaiters(editorId: string): void {
    const waiters = this.editorWaiters[editorId];
    const editor = this.editorRefs[editorId];
    if (!waiters?.length || !editor) {
      return;
    }

    const generation = this.getEditorGeneration(editorId);
    const pendingWaiters: typeof waiters = [];
    for (const waiter of waiters) {
      if (
        waiter.generation <= generation &&
        this.canUseEditor(editor, waiter.options)
      ) {
        clearTimeout(waiter.timeoutId);
        waiter.resolve(editor);
      } else {
        pendingWaiters.push(waiter);
      }
    }

    if (pendingWaiters.length > 0) {
      this.editorWaiters[editorId] = pendingWaiters;
    } else {
      delete this.editorWaiters[editorId];
    }
  }

  registerEditor = (editorId: string, ref: MemexEditorRef | null) => {
    this.editorGenerations[editorId] = this.getEditorGeneration(editorId) + 1;

    if (ref) {
      this.editorRefs[editorId] = ref;
      if (this.deps.isAskAiDebugEnabled()) {
        this.deps.services.logger.debug(
          "[AskAI][global-editor-registry] register",
          {
            editorId,
            generation: this.getEditorGeneration(editorId),
            isReady:
              typeof ref.isReady === "function" ? ref.isReady() : undefined,
            isEmpty:
              typeof ref.isEmpty === "function" ? ref.isEmpty() : undefined,
            pendingCommandCount:
              this.pendingEditorCommandRequests[editorId]?.length ?? 0,
            activeEditorId: this.state.activeEditorId,
            lastActiveEditorId: this.state.lastActiveEditorId,
          },
        );
      }
      this.resolveEditorWaiters(editorId);
      if (
        typeof ref.isReady === "function" &&
        !ref.isReady() &&
        typeof ref.waitUntilReady === "function"
      ) {
        void ref.waitUntilReady().then(() => {
          if (this.editorRefs[editorId] === ref) {
            this.resolveEditorWaiters(editorId);
          }
        });
      }
    } else {
      delete this.editorRefs[editorId];
      if (this.deps.isAskAiDebugEnabled()) {
        this.deps.services.logger.debug(
          "[AskAI][global-editor-registry] unregister",
          {
            editorId,
            generation: this.getEditorGeneration(editorId),
            pendingCommandCount:
              this.pendingEditorCommandRequests[editorId]?.length ?? 0,
            activeEditorId: this.state.activeEditorId,
            lastActiveEditorId: this.state.lastActiveEditorId,
          },
        );
      }
    }
  };

  waitForEditor = (
    editorId: string,
    options?: WaitForEditorOptions,
  ): Promise<MemexEditorRef | null> => {
    const resolvedOptions: Required<WaitForEditorOptions> = {
      timeoutMs: options?.timeoutMs ?? 5000,
      requireReady: options?.requireReady ?? false,
      requireEmpty: options?.requireEmpty ?? false,
    };
    const editor = this.getEditor(editorId);

    if (editor && this.canUseEditor(editor, resolvedOptions)) {
      return Promise.resolve(editor);
    }

    return new Promise((resolve) => {
      const generation = this.getEditorGeneration(editorId);
      let waiter: EditorWaiter;
      const timeoutId = setTimeout(() => {
        const waiters = this.editorWaiters[editorId] ?? [];
        this.editorWaiters[editorId] = waiters.filter(
          (currentWaiter) => currentWaiter !== waiter,
        );
        if (this.editorWaiters[editorId]?.length === 0) {
          delete this.editorWaiters[editorId];
        }
        resolve(null);
      }, resolvedOptions.timeoutMs);

      waiter = {
        generation,
        options: resolvedOptions,
        resolve,
        timeoutId,
      };

      this.editorWaiters[editorId] = [
        ...(this.editorWaiters[editorId] ?? []),
        waiter,
      ];
    });
  };
}
