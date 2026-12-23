import { expect, onTestFinished } from "vitest";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { ViewsRouteLogic } from "../views-route-logic";

export const libraryScope = {
  version: 1 as const,
  expression: { type: "library" as const },
  defaults: { sortBy: "date-desc" as const },
};

/** The views page with the real background modules, storage and database. */
export async function setupViewsPage(options?: { savedTitle?: string }) {
  const app = await setupSharedReadApp();
  const { globalLogic, sql, firstUser } = app;
  if (options?.savedTitle) {
    await app.storage.views.createView(firstUser.id, {
      title: options.savedTitle,
      scope: libraryScope,
    });
  }
  await globalLogic.plugins.views.loadViewsIntoCache();
  const logic = new ViewsRouteLogic({
    services: app.uiServices,
    globalReader: globalLogic.reader,
    viewsReader: globalLogic.plugins.views.reader,
    events: globalLogic.events,
    bgModules: app.bgModules,
    storage: app.storage,
  } as unknown as ConstructorParameters<typeof ViewsRouteLogic>[0]);
  await logic.initialize();
  logic.plugins.confirmation.mountDialog();
  onTestFinished(() => logic.cleanup());
  const titles = async () =>
    (
      await sql.query<{ title: string }>(
        "select title from public.views where user_id = $1 order by title",
        [firstUser.id],
      )
    ).rows.map((row) => row.title);
  const cachedTitles = () =>
    globalLogic.plugins.views.state.views.map((view) => view.title);
  const confirm = async () => {
    await expect
      .poll(() => logic.plugins.confirmation.state.request)
      .not.toBeNull();
    logic.plugins.confirmation.confirm();
  };
  const signInSecondAccount = async () => {
    await app.switchTo(app.second);
    globalLogic.acceptAuthenticatedUser(app.secondUser);
  };
  return { ...app, logic, titles, cachedTitles, confirm, signInSecondAccount };
}
