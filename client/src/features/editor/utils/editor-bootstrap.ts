import type { Editor, JSONContent } from "@tiptap/react";
import type { EditorCommandRequest } from "@/features/dashboard/types";
import {
  countReferenceNodes,
  countRenderedReferenceNodes,
} from "../reference-node-count";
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

/** Runs the commands that waited for the editor, then tells that it shows them. */
export async function runPendingEditorCommands(
  context: Pick<EditorContext, "deps" | "getInputs">,
  {
    editor,
    signal,
    initialCommand,
    getEditorWrapper,
    executeCommand,
    onDisplayReady,
  }: {
    editor: Editor;
    /** Aborts when a newer editor starts, or when the Logic closes. */
    signal: AbortSignal;
    /** The command whose document the editor already has. */
    initialCommand: InitialEditorDocumentCommand | null;
    getEditorWrapper: () => HTMLDivElement | null;
    executeCommand: (command: EditorCommandRequest) => Promise<boolean>;
    onDisplayReady: () => void;
  },
) {
  const commands =
    context.deps.globalLogic.getPendingEditorCommands?.(
      context.getInputs().editorId,
    ) ?? [];
  if (commands.length === 0) {
    await waitForRenderedReferenceDom(getEditorWrapper, editor, signal);
    await waitForAnimationFrame(signal);
    if (signal.aborted) return;
    onDisplayReady();
    return;
  }
  for (const command of commands) {
    try {
      const isInitial =
        initialCommand != null &&
        (command === initialCommand.command ||
          (typeof command.id === "number" &&
            command.id === initialCommand.command.id));
      if (isInitial && initialCommand) {
        await waitForAnimationFrame(signal);
        const contentCommand: EditorCommandRequest = {
          ...command,
          requireEmpty: false,
          operations: [
            {
              type: "setDocumentContent",
              content: initialCommand.content,
              contentEntities: initialCommand.contentEntities,
            },
          ],
        };
        if (
          contentCommand.operations.length > 0 &&
          !(await executeCommand(contentCommand))
        )
          continue;
        await waitForRenderedReferenceDom(getEditorWrapper, editor, signal);
        await waitForAnimationFrame(signal);
      }
      const commandToExecute: EditorCommandRequest =
        isInitial && initialCommand
          ? {
              ...command,
              requireEmpty: false,
              operations: command.operations.filter(
                (operation) =>
                  !initialCommand.bootstrappedOperations.includes(operation),
              ),
            }
          : command;
      if (commandToExecute.operations.length > 0) {
        if (!(await executeCommand(commandToExecute))) continue;
        await waitForRenderedReferenceDom(getEditorWrapper, editor, signal);
        await waitForAnimationFrame(signal);
      }
      if (typeof command.id === "number") {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the command is acknowledged once it was attempted; an editor destroyed during the wait loses it (memex-4dcr)
        context.deps.globalLogic.acknowledgePendingEditorCommands?.(
          context.getInputs().editorId,
          [command.id],
        );
      }
    } catch (error) {
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: the failure of a queued command is logged also when its editor closed
      context.deps.services.logger.error(
        "Error executing pending editor command",
        { error },
      );
    }
  }
  if (signal.aborted) return;
  onDisplayReady();
}
