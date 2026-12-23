import { expect, it, vi } from "vitest";
import { loadSkillDetail } from "../utils/library";
import { SkillDetailPageLogic } from "./skill-detail-page-logic";

vi.mock("../utils/library", () => ({ loadSkillDetail: vi.fn() }));

it.each([{ closed: true }, { closed: false }])(
  "reports a failed load only while the page is open, page closed: $closed",
  async ({ closed }) => {
    const answer = Promise.withResolvers<never>();
    vi.mocked(loadSkillDetail).mockReset().mockReturnValue(answer.promise);
    const captureError = vi.fn();
    const logic = new SkillDetailPageLogic({
      errorHandling: { captureError },
      initialInputs: {
        skillId: "article-writing",
        clipboardService: {} as never,
      },
    });
    const loading = logic.initialize();
    await vi.waitFor(() => expect(loadSkillDetail).toHaveBeenCalledOnce());
    const closing = closed ? logic.cleanup() : undefined;
    answer.reject(new Error("offline"));
    await Promise.allSettled([loading, closing]);

    expect(captureError).toHaveBeenCalledTimes(closed ? 0 : 1);
    expect(logic.state.loadState).toBe(closed ? "running" : "error");
    await logic.cleanup();
  },
);
