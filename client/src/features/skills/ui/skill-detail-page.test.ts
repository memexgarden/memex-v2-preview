import { expect, it } from "vitest";
import { setupLogicTest } from "@/features/core/tests/full-application";
import { ClipboardService } from "@/features/ui-environment/services/clipboard-service";
import { SkillDetailPageLogic } from "./skill-detail-page-logic";

const downloadLibrary = () => import("../utils/library");

/** The skill page with the real skill library. A test can hold or lose its download. */
async function setupSkillPage(
  skillId: string,
  loadSkillLibrary = downloadLibrary,
) {
  const errors: unknown[] = [];
  const inputs = { skillId, clipboardService: new ClipboardService({}) };
  const { logic } = await setupLogicTest(
    {},
    () =>
      new SkillDetailPageLogic({
        loadSkillLibrary,
        errorHandling: { captureError: (error) => void errors.push(error) },
        initialInputs: inputs,
      }),
  );
  return { logic, inputs, errors };
}

it("shows a skill of the library with its instructions", async () => {
  const { logic, errors } = await setupSkillPage("article-writing");
  expect(logic.state.loadState).toBe("success");
  expect(logic.state.detail?.metadata.id).toBe("article-writing");
  expect(logic.state.howToUseHtml).toContain("<h1>How to use");
  expect(errors).toEqual([]);
});

it("shows only the last skill that the visitor opens", async () => {
  const { logic, inputs } = await setupSkillPage("article-writing");
  logic.receiveInputs({ ...inputs, skillId: "book-writing" });
  logic.receiveInputs({ ...inputs, skillId: "human-writing" });
  await expect.poll(() => logic.state.loadState).toBe("success");
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(logic.state.detail?.metadata.id).toBe("human-writing");
});

it("says that an unknown skill does not exist, without an error report", async () => {
  const { logic, errors } = await setupSkillPage("no-such-skill");
  expect(logic.state).toMatchObject({
    loadState: "error",
    loadError: "not-found",
  });
  expect(errors).toEqual([]);
});

it("shows and reports a library that does not download", async () => {
  const { logic, errors } = await setupSkillPage("article-writing", () =>
    Promise.reject(new Error("offline")),
  );
  expect(logic.state).toMatchObject({
    loadState: "error",
    loadError: "load-failed",
  });
  expect(errors).toHaveLength(1);
});

it("does not report a download that fails after the page closes", async () => {
  const lost = Promise.withResolvers<never>();
  const downloads = [downloadLibrary, () => lost.promise];
  const { logic, inputs, errors } = await setupSkillPage(
    "article-writing",
    () => downloads.shift()!(),
  );
  logic.receiveInputs({ ...inputs, skillId: "book-writing" });
  expect(downloads).toEqual([]);
  await logic.cleanup();
  lost.reject(new Error("offline"));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(errors).toEqual([]);
});

it("says that the browser did not copy the skill", async () => {
  const { logic } = await setupSkillPage("article-writing");
  logic.copySkill();
  await expect.poll(() => logic.state.copySkillState).toBe("error");
  expect(logic.state).toMatchObject({
    copyState: "error",
    copySkillError: "Clipboard write failed",
  });
});

it("does not say that a skill is copied when the copy was of an earlier skill", async () => {
  const written = Promise.withResolvers<void>();
  const { logic, inputs } = await setupSkillPage("article-writing");
  logic.receiveInputs({
    ...inputs,
    clipboardService: new ClipboardService({
      clipboard: { write: async () => {}, writeText: () => written.promise },
    }),
  });
  logic.copySkill();
  logic.receiveInputs({ ...inputs, skillId: "book-writing" });
  await expect.poll(() => logic.state.loadState).toBe("success");
  written.resolve();
  await new Promise((resolve) => setTimeout(resolve, 20));

  expect(logic.state.detail?.metadata.id).toBe("book-writing");
  expect(logic.state).toMatchObject({
    copyState: "idle",
    copySkillState: "pristine",
  });
});
