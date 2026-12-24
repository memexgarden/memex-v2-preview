import { expect, it, vi } from "vitest";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { setupLogicTest } from "@/features/core/tests/full-application";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { PromptTemplatesLogic } from "./prompt-templates-logic";

async function setupTemplateList() {
  const app = await setupSharedReadApp();
  const { bgModules, globalLogic, sql, first } = app;
  const reports: unknown[] = [];
  bgModules.errorHandling.events.listen((event) => {
    if (event.type === "captureError") reports.push(event.options?.context);
  });
  const { logic } = await setupLogicTest(
    { skipInitialization: true },
    () =>
      new PromptTemplatesLogic({
        bgModules,
        globalLogic,
        services: app.uiServices,
        storage: {} as never,
        initialInputs: {
          events: globalLogic.events,
          uiCapabilities: createAppUICapabilities(),
        },
      }),
  );
  return {
    ...app,
    logic,
    reports,
    holdNextRequest: () => app.holdNext("user_prompt_templates"),
    countStored: async () => {
      const { rows } = await sql.query<{ count: number }>(
        "select count(*)::int as count from public.user_prompt_templates where user_id=$1",
        [first.user.id],
      );
      return rows[0].count;
    },
  };
}

it("does not report a list read that fails after the page closes", async () => {
  const page = await setupTemplateList();
  const read = page.holdNextRequest();
  const opened = page.logic.initialize().catch(() => undefined);
  await read.reached;

  const closed = page.logic.cleanup();
  read.fail(new Error("offline"));
  await Promise.all([opened, closed]);
  // A report for the closed page would arrive in this time.
  await new Promise((resolve) => setTimeout(resolve, 100));

  expect(page.reports).toEqual([]);
}, 30000);

it("shows the templates of an account that signs in during the read", async () => {
  const page = await setupTemplateList();
  await page.logic.initialize();
  await page.logic.createTemplate({ title: "Of the first account" });
  await page.logic.cleanup();
  const read = page.holdNextRequest();
  const opened = page.logic.initialize();
  await read.reached;

  await page.switchTo(page.second);
  page.globalLogic.acceptAuthenticatedUser(page.secondUser);
  read.release();
  await opened;

  expect(page.logic.state.templates.length).toBeGreaterThan(0);
  expect(page.logic.state.templates.map(({ title }) => title)).not.toContain(
    "Of the first account",
  );
}, 30000);

it("stores a new template also when the page closes during the save", async () => {
  const page = await setupTemplateList();
  await page.logic.initialize();
  const write = page.holdNextRequest();
  const created = page.logic.createTemplate({ title: "Summary" });
  await write.reached;

  const closed = page.logic.cleanup();
  write.release();
  await expect(created).resolves.toMatchObject({ title: "Summary" });
  await closed;

  await vi.waitFor(async () =>
    expect(await page.countStored()).toBeGreaterThan(0),
  );
  expect(page.reports).toEqual([]);
}, 30000);
