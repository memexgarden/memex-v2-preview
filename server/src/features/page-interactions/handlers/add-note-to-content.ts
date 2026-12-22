import type {
  AddNoteToContentInput,
  AddNoteToContentOutput,
} from "@app/common/features/page-interactions/cloud-functions/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";

export async function addNoteToContent(
  input: AddNoteToContentInput,
  deps: FunctionHandlerDeps,
): Promise<AddNoteToContentOutput> {
  const contentNote = await deps.contentNoteWorkflow.createLogic(deps);
  return contentNote.addNoteToContent(input);
}

export const addNoteToContentOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};
