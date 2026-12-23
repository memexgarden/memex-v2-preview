import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  SharedResourcePageLogic,
  type SharedResourcePageLogicProps,
} from "./shared-resource-page-logic";

const resource = (sharedResourceId: string) => ({
  resourceType: "library_entry" as const,
  contentType: "web",
  sharedResourceId,
});
const link = (sharedResourceId: string) => ({ sharedResourceId });

function setup(search: Record<string, unknown>) {
  const setVisitedSharedLinks = vi.fn();
  const inputs = {
    search: {
      getSharedResource: async () => resource("shared-1"),
      listVisitedSharedSearchLinks: async () => ({ links: [] }),
      ...search,
    },
    hasAuthSession: true,
    currentUserId: "user-1",
    visitedSharedLinks: [],
    sharedResourceId: "shared-1",
    initialOptimisticLink: null,
  } as unknown as SharedResourcePageLogicProps;
  const logic = new SharedResourcePageLogic({
    globalLogic: {
      setVisitedSharedLinks,
      plugins: { tags: { setSharedResourceTags: vi.fn() } },
    },
    initialInputs: inputs,
  } as never);
  onTestFinished(() => logic.cleanup());
  const change = (next: Partial<SharedResourcePageLogicProps>) =>
    logic.receiveInputs({ ...inputs, ...next } as never);
  return { logic, change, setVisitedSharedLinks };
}

describe("SharedResourcePageLogic reads", () => {
  it("keeps the newer resource when the older read ends last", async () => {
    const old = Promise.withResolvers<unknown>();
    const { logic, change } = setup({
      getSharedResource: ({
        sharedResourceId,
      }: {
        sharedResourceId: string;
      }) =>
        sharedResourceId === "shared-1"
          ? old.promise
          : Promise.resolve(resource(sharedResourceId)),
    });
    await logic.initialize();
    change({ sharedResourceId: "shared-2" });
    await vi.waitFor(() => expect(logic.state.loadState).toBe("success"));
    old.reject(new Error("Old link failed"));
    await new Promise((resolve) => setTimeout(resolve));
    expect(logic.state.resource?.sharedResourceId).toBe("shared-2");
    expect(logic.state.errorMessage).toBeNull();
  });

  it("reads the visited links again for another account and stops the old read", async () => {
    const signals: AbortSignal[] = [];
    const { logic, change, setVisitedSharedLinks } = setup({
      listVisitedSharedSearchLinks: (
        _input: unknown,
        options: { signal: AbortSignal },
      ) => {
        signals.push(options?.signal);
        return signals.length === 1
          ? new Promise(() => {})
          : Promise.resolve({ links: [link("new")] });
      },
    });
    await logic.initialize();
    change({ currentUserId: "user-2" });
    await vi.waitFor(() =>
      expect(logic.state.visitedSharedLinksLoadState).toBe("success"),
    );
    expect(signals[0]?.aborted).toBe(true);
    expect(setVisitedSharedLinks.mock.calls).toEqual([[[link("new")]]]);
  });

  it("shows the error of a failed read", async () => {
    const { logic } = setup({
      getSharedResource: async () => {
        throw new Error("Link revoked");
      },
    });
    await logic.initialize();
    await vi.waitFor(() => expect(logic.state.loadState).toBe("error"));
    expect(logic.state.errorMessage).toBe("Link revoked");
  });

  it("releases the visited links read when the page closes", async () => {
    let signal: AbortSignal | undefined;
    const { logic, setVisitedSharedLinks } = setup({
      listVisitedSharedSearchLinks: (
        _input: unknown,
        options: { signal: AbortSignal },
      ) => {
        signal = options?.signal;
        return new Promise(() => {});
      },
    });
    await logic.initialize();
    await logic.cleanup();
    expect(signal?.aborted).toBe(true);
    expect(setVisitedSharedLinks).not.toHaveBeenCalled();
  });
});
