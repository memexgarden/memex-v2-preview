import { LinkedInLogic } from "~/features/linkedIn/logic/linkedin-logic";
import type { LinkedInWorkflow } from "../handlers/types";

export function createLinkedInWorkflow(): LinkedInWorkflow {
  const linkedIn = new LinkedInLogic();

  return {
    savePost: ({ url, waitForIndexing, deps }) =>
      linkedIn.savePost({
        url,
        waitForIndexing,
        saveContent: (input) =>
          deps.sharingRuntimeWorkflow.saveContentEntity(input, deps),
      }),
  };
}
