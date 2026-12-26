import { expect, it } from "vitest";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { setupLogicTest } from "@/features/core/tests/full-application";
import { importUrls } from "@/features/global-ui-state/ui/test-fixtures/bulk-import-app";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import { buildTestEntitlements } from "@/features/global-ui-state/ui/test-fixtures/content-script-harness";
import {
  answerOutside,
  runOnTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { DashboardActionBarLogic } from "./dashboard-action-bar-logic";

runOnTestServer();

async function openActionBar() {
  const app = await setupSharedReadApp({
    entitlements: buildTestEntitlements(),
  });
  const server = watchCloudCalls(app);
  const { logic } = await setupLogicTest(
    {},
    () =>
      new DashboardActionBarLogic({
        services: app.uiServices,
        bgModules: app.bgModules,
        globalLogic: app.globalLogic,
        initialInputs: {
          events: app.globalLogic.events,
          uiCapabilities: createAppUICapabilities(),
        },
      }),
  );
  logic.openAddContent();
  logic.setAddContentText(importUrls.join(", "));
  async function requests(userId: string) {
    const { rows } = await app.sql.query<{ status: string; url: string }>(
      `select overall_status as status, original_payload->'data'->>'url' as url
       from public.content_processing_requests
       where user_id = $1
       order by url`,
      [userId],
    );
    return rows;
  }
  return { logic, app, server, requests };
}

it("reports the changed account after the action bar closes without saving to either library", async () => {
  const { logic, app, server, requests } = await openActionBar();
  // A second tab changes the session before this page hears about the switch.
  await app.switchTo(app.second);
  logic.importAddContentUrls();
  expect(logic.state.isAddContentOpen).toBe(false);
  expect(logic.state.addContentText).toBe("");
  await logic.cleanup();
  await expect
    .poll(() => app.logger.entries)
    .toContainEqual(
      expect.objectContaining({
        level: "error",
        message: "Failed to import dashboard URLs",
      }),
    );
  expect(server.calls).not.toContain("save-content-entity");
  for (const user of [app.firstUser, app.secondUser]) {
    expect(await requests(user.id)).toEqual([]);
    expect(await server.saved(user.id)).toEqual([]);
  }
}, 30000);

it("keeps both submitted URLs in the original account after the action bar closes", async () => {
  const { logic, app, server, requests } = await openActionBar();
  for (const address of importUrls)
    await answerOutside({
      address,
      body: "<html><head><title>Saved page</title></head><body><main>Page content</main></body></html>",
    });
  const saves = server.holdEach("save-content-entity");
  logic.importAddContentUrls();
  const save = await saves.next();
  await logic.cleanup();
  save.release();
  await expect
    .poll(() => requests(app.firstUser.id), { timeout: 10000 })
    .toEqual(importUrls.map((url) => ({ url, status: "completed" })));
  const saved = await server.saved(app.firstUser.id);
  expect(saved.map((row) => row.metadata.url).sort()).toEqual(importUrls);
  expect(await requests(app.secondUser.id)).toEqual([]);
  expect(await server.saved(app.secondUser.id)).toEqual([]);
}, 30000);
