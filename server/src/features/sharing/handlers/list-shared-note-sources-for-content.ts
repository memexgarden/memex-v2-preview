import { runHandlerEffect } from "~/features/core/handlers/handler-effect";
import type {
  ListSharedNoteSourcesForContentInput,
  ListSharedNoteSourcesForContentOutput,
} from "@app/common/features/sharing/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "~/features/core/handlers/types";

export const listSharedNoteSourcesForContentOptions: FunctionHandlerOptions = {
  demoAccess: "read",
  requiresAuth: true,
};

export async function listSharedNoteSourcesForContent(
  input: ListSharedNoteSourcesForContentInput,
  deps: FunctionHandlerDeps,
): Promise<ListSharedNoteSourcesForContentOutput> {
  const sharing = await deps.sharingWorkflow.createLogic(deps);
  return runHandlerEffect(
    sharing.listSharedNoteSourcesForContent(input),
    deps.request,
  );
}
