import { Effect } from "effect";
import { runTask } from "@app/common/features/core/logic/logic-task";
import type {
  EditorCommandRequest,
  EditorConfirmEditOptions,
} from "@/features/dashboard/types";
import { executeEditorCommandRequest } from "./editor-command-runner";
import { isAskAiDebugEnabled } from "./ask-ai-debug";
import type { EditorActions } from "./editor-actions";
import type { EditorContext } from "./live-editor";

const EDITOR_POLL_MS = 25;

/** Waits for the editor, and ends without an error when the Logic closes. */
export async function waitUntilEditorReady(
  context: Pick<
    EditorContext,
    "deps" | "getEditor" | "getInputs" | "getSignal"
  >,
  timeoutMs: number,
): Promise<void> {
  const outcome = await runTask({
    name: "waitUntilEditorReady",
    deps: context.deps,
    signal: context.getSignal(),
    task: () =>
      Effect.gen(function* () {
        const startedAt = Date.now();
        while (context.getEditor() == null) {
          if (Date.now() - startedAt >= timeoutMs) {
            return yield* Effect.fail(
              new Error(`Editor ${context.getInputs().editorId} is not ready`),
            );
          }
          yield* Effect.sleep(EDITOR_POLL_MS);
        }
      }),
  });
  if (outcome.kind === "error" || outcome.kind === "defect") {
    throw outcome.error;
  }
}

export async function runEditorCommand(
  context: Pick<
    EditorContext,
    "deps" | "getEditor" | "getInputs" | "getSignal" | "toRuntimeContent"
  >,
  {
    request,
    actions,
    confirmEdit,
  }: {
    request: EditorCommandRequest;
    actions: Pick<
      EditorActions,
      | "focus"
      | "focusWithoutHostScroll"
      | "focusEndWithoutHostScroll"
      | "setContent"
      | "appendContent"
      | "addMention"
      | "clearContent"
      | "isEmpty"
    >;
    confirmEdit: (options?: EditorConfirmEditOptions) => void;
  },
): Promise<boolean> {
  const signal = context.getSignal();
  if (isAskAiDebugEnabled()) {
    context.deps.services.logger.debug(
      "[AskAI][memex-editor-ref] executeEditorCommand:start",
      {
        editorId: context.getInputs().editorId,
        logicEditorReady: context.getEditor() != null,
      },
    );
  }
  if (request.requireReady === true) {
    await waitUntilEditorReady(context, request.timeoutMs ?? 5000);
  }
  const result = await executeEditorCommandRequest({
    logger: context.deps.services.logger,
    request,
    editorId: context.getInputs().editorId,
    actions: context.getInputs().commandActions,
    events: context.getInputs().events,
    editor: {
      focus: actions.focus,
      focusWithoutHostScroll: actions.focusWithoutHostScroll,
      focusEndWithoutHostScroll: actions.focusEndWithoutHostScroll,
      setContent: (content) =>
        actions.setContent(context.toRuntimeContent(content)),
      appendContent: actions.appendContent,
      addMention: (mention) =>
        actions.addMention(mention, context.getInputs().type),
      clearContent: actions.clearContent,
      confirmEdit,
      isEmpty: actions.isEmpty,
    },
  });
  if (!signal.aborted && isAskAiDebugEnabled()) {
    context.deps.services.logger.debug(
      "[AskAI][memex-editor-ref] executeEditorCommand:result",
      {
        editorId: context.getInputs().editorId,
        result,
      },
    );
  }
  return result;
}
