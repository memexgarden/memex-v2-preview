import { describe, expect, it, vi } from "vitest";
import { NoteCardRouteLogic } from "./note-card-route-logic";

function createLogic() {
  const answer = Promise.withResolvers<never[]>();
  const getContentEntities = vi.fn(() => answer.promise);
  const captureError = vi.fn();
  const cacheEntities = vi.fn();
  const logic = new NoteCardRouteLogic({
    noteId: "note-1",
    pageInteractions: { getContentEntities },
    errorHandling: { events: { emitDetached: captureError } },
    initialInputs: { cacheEntities },
  } as never);
  return { logic, answer, getContentEntities, captureError, cacheEntities };
}

describe("NoteCardRouteLogic", () => {
  it("caches a note that it can show", async () => {
    const { logic, answer, cacheEntities } = createLogic();
    const note = { id: "note-1", type: "annotation" } as never;
    answer.resolve([note]);
    await logic.initialize();

    expect(cacheEntities).toHaveBeenCalledExactlyOnceWith([note]);
    expect(logic.state.isUnavailable).toBe(false);
    await logic.cleanup();
  });

  it("shows that a missing note is not available", async () => {
    const { logic, answer, cacheEntities } = createLogic();
    answer.resolve([]);
    await logic.initialize();

    expect(cacheEntities).not.toHaveBeenCalled();
    expect(logic.state.isUnavailable).toBe(true);
    await logic.cleanup();
  });

  it("shows and reports a failed load, also when the cache throws", async () => {
    const { logic, answer, captureError, cacheEntities } = createLogic();
    cacheEntities.mockImplementation(() => {
      throw new Error("cache failed");
    });
    answer.resolve([{ id: "note-1", type: "annotation" } as never]);
    await logic.initialize();

    expect(logic.state.loadError).toBe("cache failed");
    expect(captureError).toHaveBeenCalledOnce();
    await logic.cleanup();
  });

  it("ignores the answer and the failure of a closed page", async () => {
    for (const end of ["resolve", "reject"] as const) {
      const { logic, answer, getContentEntities, captureError, cacheEntities } =
        createLogic();
      const loading = logic.initialize();
      await vi.waitFor(() => expect(getContentEntities).toHaveBeenCalled());
      const closing = logic.cleanup();
      if (end === "resolve") {
        answer.resolve([{ id: "note-1", type: "annotation" } as never]);
      } else {
        answer.reject(new Error("offline"));
      }
      await Promise.allSettled([loading, closing]);

      expect(captureError).not.toHaveBeenCalled();
      expect(cacheEntities).not.toHaveBeenCalled();
    }
  });
});
