import { expect, it } from "vitest";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { setupLogicTest } from "@/features/core/tests/full-application";
import {
  buildSavedPage,
  runOnTestServer,
  seedOwnNote,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { DashboardLogic } from "./dashboard-logic";
import {
  setupDashboardLogicTest,
  testColumnsInputs,
} from "./test-dashboard-logic";
import { setupCommandRouting } from "./test-dashboard-command-routing";

runOnTestServer();

it("deletes the selected note after a routing restart and keeps the saved page", async () => {
  const app = await setupSharedReadApp();
  const { sql, firstUser, globalLogic, uiServices, bgModules } = app;
  const { note, page, externalId } = await seedOwnNote(app);
  const selector = crypto.randomUUID();
  await sql.query(
    "insert into public.content_entities (id, user_id, type, metadata) values ($1, $2, 'selector', $3)",
    [
      selector,
      firstUser.id,
      JSON.stringify({ selector_type: "text_selector", target_id: page }),
    ],
  );
  await sql.query(
    "insert into public.user_content_entities(user_id,content_id) values ($1,$2)",
    [firstUser.id, selector],
  );
  await sql.query(
    "insert into public.content_entities_relationships(source_id,target_id) values ($1,$2),($2,$3)",
    [note, selector, page],
  );
  globalLogic.addContentEntitiesToCache([buildSavedPage(page, externalId)]);
  await globalLogic.loadNotesForContentId(page);
  const saved = async (id: string) =>
    (
      await sql.query(
        "select content_id from public.user_content_entities where user_id=$1 and content_id=$2",
        [firstUser.id, id],
      )
    ).rows.length;
  expect(await saved(note)).toBe(1);
  expect(
    globalLogic.plugins.highlightAnchoring.findAnnotationsBySelectorId(
      selector,
    ),
  ).toMatchObject([{ id: note }]);

  const deps = { services: uiServices, globalLogic, bgModules };
  const { logic: dashboard } = await setupLogicTest(
    {},
    () =>
      new DashboardLogic({
        ...deps,
        initialInputs: {
          events: globalLogic.events,
          uiCapabilities: createAppUICapabilities(),
          columns: testColumnsInputs,
        },
      }),
  );
  const { routing, events, routingInputs } = await setupCommandRouting(
    dashboard,
    deps,
  );
  const { logic: replacement } = await setupDashboardLogicTest();
  const deletion = events.emit({
    type: "dashboardSelectorNotesDeleteRequested",
    selectorId: selector,
  });
  routing.receiveInputs({
    ...routingInputs,
    deleteNotesForSelector: replacement.deleteNotesForSelector,
  });
  const closing = routing.cleanup();
  await routing.initialize();
  await Promise.all([closing, deletion]);
  expect(await saved(note)).toBe(0);
  expect(await saved(page)).toBe(1);
  expect(globalLogic.state.contentEntities).not.toHaveProperty(note);
});
