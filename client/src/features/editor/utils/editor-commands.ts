import type {
  EditorCommandRequest,
  EditorConfirmEditOptions,
} from "@/features/dashboard/types";
import { executeEditorCommandRequest } from "../editor-command-runner";
import { isAskAiDebugEnabled } from "./ask-ai-debug";
import type { EditorActions } from "./editor-actions";
import type { EditorContext } from "./live-editor";

/** Waits for the editor, and ends without an error when the Logic closes. */
export async function waitUntilEditorReady(
  context: Pick<EditorContext, "getEditor" | "getInputs" | "getSignal">,
  timeoutMs: number,
) {
  const startedAt = Date.now();
  while (context.getEditor() == null && !context.getSignal().aborted) {
    if (Date.now() - startedAt >= timeoutMs) {
      throw new Error(`Editor ${context.getInputs().editorId} is not ready`);
    }
    await new Promise<void>((resolve) => {
      const finish = () => {
        globalThis.clearTimeout(timer);
        context.getSignal().removeEventListener("abort", finish);
        resolve();
      };
      const timer = globalThis.setTimeout(finish, 25);
      context.getSignal().addEventListener("abort", finish, { once: true });
    });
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
