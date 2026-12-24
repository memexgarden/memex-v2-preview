import { expect, it } from "vitest";
import { BlogStorage } from "@app/common/features/blog/storage/blog-storage";
import { setupLogicTest } from "@/features/core/tests/full-application";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { BlogBackgroundLogic } from "../logic/blog-background-logic";
import { BlogPostPageLogic } from "./blog-post-page-logic";

/** The post page with the real blog background and database. The test can hold or fail the database request. */
async function setupPostPage() {
  const app = await setupSharedReadApp();
  const errors: unknown[] = [];
  const read = app.holdNext("blog_posts");
  const { logic } = await setupLogicTest(
    {},
    () =>
      new BlogPostPageLogic({
        errorHandling: { captureError: (error) => void errors.push(error) },
        initialInputs: {
          background: new BlogBackgroundLogic({
            storage: new BlogStorage({ storage: app.db }),
          }),
          slug: "missing-post",
        },
      }),
  );
  await read.reached;
  return { logic, read, errors };
}

it("ends the load of a post that does not exist", async () => {
  const { logic, read, errors } = await setupPostPage();
  expect(logic.state.loadState).toBe("running");
  read.release();
  await expect.poll(() => logic.state.loadState).toBe("success");
  expect(logic.state.post).toBeNull();
  expect(errors).toEqual([]);
});

it("shows and reports a failed read", async () => {
  const { logic, read, errors } = await setupPostPage();
  read.fail(new Error("offline"));
  await expect.poll(() => logic.state.loadState).toBe("error");
  expect(errors).toHaveLength(1);
});

it("does not report a read that fails after the page closes", async () => {
  const { logic, read, errors } = await setupPostPage();
  await logic.cleanup();
  read.fail(new Error("offline"));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(errors).toEqual([]);
});
