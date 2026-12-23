import { Cause, Effect } from "effect";
import type { Editor, JSONContent } from "@tiptap/react";
import type { EditorCommandRequest } from "@/features/dashboard/types";
import {
  countReferenceNodes,
  countRenderedReferenceNodes,
} from "./reference-node-count";
import type { InitialEditorDocumentCommand } from "./initial-editor-document";
import type { EditorContext } from "./live-editor";
import { waitForAnimationFrame } from "./wait-for-animation-frame";

async function waitForRenderedReferenceDom(
  getEditorWrapper: () => HTMLDivElement | null,
  createdEditor: Editor,
  signal: AbortSignal,
  expectedReferenceCount = countReferenceNodes(
    createdEditor.getJSON() as JSONContent,
  ),
) {
  if (expectedReferenceCount === 0) return;
  for (let attempts = 0; attempts < 4 && !signal.aborted; attempts++) {
    await waitForAnimationFrame(signal);
    if (
      countRenderedReferenceNodes(getEditorWrapper()) >= expectedReferenceCount
    )
      return;
  }
}

interface PendingCommandRun {
  editor: Editor;
  /** Aborts when a newer editor starts, or when the Logic closes. */
  signal: AbortSignal;
  /** The command whose document the editor already has. */
  initialCommand: InitialEditorDocumentCommand | null;
  getEditorWrapper: () => HTMLDivElement | null;
  executeCommand: (command: EditorCommandRequest) => Promise<boolean>;
}

type PendingCommandContext = Pick<EditorContext, "deps" | "getInputs">;

function reportCommandError(
  context: PendingCommandContext,
  error: unknown,
): void {
  context.deps.services.logger.error("Error executing pending editor command", {
    error,
  });
}

/** Runs one command and waits until the page shows it. Returns false when the editor refused it. */
function showCommand(
  run: PendingCommandRun,
  command: EditorCommandRequest,
): Effect.Effect<boolean, unknown> {
  return Effect.tryPromise({
    try: async () => {
      if (!(await run.executeCommand(command))) return false;
      await waitForRenderedReferenceDom(
        run.getEditorWrapper,
        run.editor,
        run.signal,
      );
      await waitForAnimationFrame(run.signal);
      return true;
    },
    catch: (error) => error,
  });
}

/**
 * Rule W: a command that started finishes and leaves the queue, also when the
 * Logic closes during a wait. A failed command is logged and stays queued.
 */
function runPendingCommand(
  context: PendingCommandContext,
  run: PendingCommandRun,
  command: EditorCommandRequest,
): Effect.Effect<void> {
  const { initialCommand, signal } = run;
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const isInitial =
        initialCommand != null &&
        (command === initialCommand.command ||
          (typeof command.id === "number" &&
            command.id === initialCommand.command.id));
      let commandToExecute = command;
      if (isInitial && initialCommand) {
        yield* Effect.promise(() => waitForAnimationFrame(signal));
        const isShown = yield* showCommand(run, {
          ...command,
          requireEmpty: false,
          operations: [
            {
              type: "setDocumentContent",
              content: initialCommand.content,
              contentEntities: initialCommand.contentEntities,
            },
          ],
        });
        if (!isShown) return;
        commandToExecute = {
          ...command,
          requireEmpty: false,
          operations: command.operations.filter(
            (operation) =>
              !initialCommand.bootstrappedOperations.includes(operation),
          ),
        };
      }
      if (commandToExecute.operations.length > 0) {
        const isShown = yield* showCommand(run, commandToExecute);
        if (!isShown) return;
      }
      const { id } = command;
      if (typeof id === "number") {
        yield* Effect.tryPromise({
          try: async () =>
            context.deps.globalLogic.acknowledgePendingEditorCommands?.(
              context.getInputs().editorId,
              [id],
            ),
          catch: (error) => error,
        });
      }
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => reportCommandError(context, Cause.squash(cause))),
      ),
    ),
  );
}

/** Runs the commands that waited for the editor, then tells that it shows them. */
export function runPendingEditorCommandsEffect(
  context: PendingCommandContext,
  {
    onDisplayReady,
    ...run
  }: PendingCommandRun & { onDisplayReady: () => void },
): Effect.Effect<void> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const commands =
        context.deps.globalLogic.getPendingEditorCommands?.(
          context.getInputs().editorId,
        ) ?? [];
      if (commands.length === 0) {
        yield* Effect.promise(async () => {
          await waitForRenderedReferenceDom(
            run.getEditorWrapper,
            run.editor,
            run.signal,
          );
          await waitForAnimationFrame(run.signal);
        });
      }
      for (const command of commands) {
        yield* runPendingCommand(context, run, command);
      }
      if (!run.signal.aborted) onDisplayReady();
    }),
  );
}
