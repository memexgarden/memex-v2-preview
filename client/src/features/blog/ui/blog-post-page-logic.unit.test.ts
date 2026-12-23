import { expect, it, vi } from "vitest";
import { BlogPostPageLogic } from "./blog-post-page-logic";

it.each([{ closed: true }, { closed: false }])(
  "reports a failed load only while the page is open, page closed: $closed",
  async ({ closed }) => {
    const answer = Promise.withResolvers<never>();
    const captureError = vi.fn();
    const logic = new BlogPostPageLogic({
      errorHandling: { captureError },
      initialInputs: {
        background: { getPost: () => answer.promise },
        slug: "post-1",
      },
    });
    await logic.initialize();
    if (closed) await logic.cleanup();
    answer.reject(new Error("offline"));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(captureError).toHaveBeenCalledTimes(closed ? 0 : 1);
    expect(logic.state.loadState).toBe(closed ? "running" : "error");
    await logic.cleanup();
  },
);
