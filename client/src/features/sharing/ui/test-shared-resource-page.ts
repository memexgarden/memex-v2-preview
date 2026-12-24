import { onTestFinished, vi } from "vitest";
import type { VisitedSharedLinkListItem } from "@app/common/features/sharing/types";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  SharedResourcePageLogic,
  type SharedResourcePageLogicProps,
} from "./shared-resource-page-logic";

export const VISITED = "list-visited-shared-search-links";
export const RESOURCE = "get-shared-resource";
export const resource = (sharedResourceId: string) => ({
  resourceType: "library_entry" as const,
  contentType: "web",
  sharedResourceId,
});

/** The shared page with the real background modules. Only the cloud service gives test answers. */
export async function setupSharedPage(options?: {
  links?: VisitedSharedLinkListItem[];
}) {
  const app = await setupSharedReadApp();
  const { cloud, globalLogic, firstUser } = app;
  cloud.setMockResponse(VISITED, { links: options?.links ?? [] });
  cloud.setMockResponse(RESOURCE, async (input?: Record<string, unknown>) =>
    resource(String(input?.sharedResourceId)),
  );
  const calls = vi.spyOn(cloud, "callFunction");
  const signals = (name: string) =>
    calls.mock.calls
      .filter(([called]) => called === name)
      .map((call) => (call[2] as { signal?: AbortSignal } | undefined)?.signal);
  const inputs = {
    search: app.bgModules.search,
    hasAuthSession: true,
    currentUserId: firstUser.id,
    visitedSharedLinks: [],
    sharedResourceId: "shared-1",
    initialOptimisticLink: null,
  } as unknown as SharedResourcePageLogicProps;
  const logic = new SharedResourcePageLogic({
    globalLogic,
    errorHandling: app.bgModules.errorHandling,
    initialInputs: inputs,
  } as unknown as ConstructorParameters<typeof SharedResourcePageLogic>[0]);
  onTestFinished(() => logic.cleanup());
  /** Holds the next answers of a cloud function until the test ends them. */
  const hold = (name: string) => {
    const started = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<unknown>();
    cloud.setMockResponse(name, async () => {
      started.resolve();
      return answer.promise;
    });
    onTestFinished(() => answer.resolve({ links: [] }));
    return { started: started.promise, answer };
  };
  return { ...app, logic, inputs, hold, signals };
}
