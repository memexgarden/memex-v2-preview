import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type {
  EditorCommandRequest,
  EditorConfirmEditOptions,
} from "@/features/dashboard/types";
import { executeEditorCommandRequest } from "./editor-command-runner";
import { isAskAiDebugEnabled } from "./ask-ai-debug";
import type { EditorActions } from "./editor-actions";
import type { EditorContext } from "./live-editor";

const EDITOR_POLL_MS = 25;

type ReadyContext = Pick<
  EditorContext,
  "getEditor" | "getInputs" | "getSignal"
>;

function waitForEditor(
  context: ReadyContext,
  timeoutMs: number,
): Effect.Effect<void, Error> {
  return Effect.gen(function* () {
    const signal = context.getSignal();
    const startedAt = Date.now();
    while (context.getEditor() == null && !signal.aborted) {
      if (Date.now() - startedAt >= timeoutMs) {
        return yield* Effect.fail(
          new Error(`Editor ${context.getInputs().editorId} is not ready`),
        );
      }
      yield* Effect.sleep(EDITOR_POLL_MS);
    }
  });
}

/** Waits for the editor, and ends without an error when the Logic closes. */
export function waitUntilEditorReady(
  context: ReadyContext,
  timeoutMs: number,
): Promise<void> {
  return runBoundaryEffect(waitForEditor(context, timeoutMs));
}

/** Returns false when the command did not run. */
export function runEditorCommand(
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
): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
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
      yield* waitForEditor(context, request.timeoutMs ?? 5000);
      if (context.getEditor() == null) return false;
    }
    const result = yield* executeEditorCommandRequest({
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
  });
}
