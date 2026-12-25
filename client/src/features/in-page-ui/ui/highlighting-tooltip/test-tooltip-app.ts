import { onTestFinished, vi } from "vitest";
import { CryptoService } from "@app/common/features/core/services/crypto-service";
import { installExpectedConsoleCallTracker } from "@app/common/features/core/utils/expected-console";
import { hydrateUserSettingsFromStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import { AnnotationHighlightingService } from "@/features/annotations/services/annotation-highlighting-service";
import { HighlightDom } from "@/features/annotations/utils/highlight-dom";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  buildSavedPage,
  runOnTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { HighlightingTooltipLogic } from "./logic";
import { selectText } from "./test-highlighting-tooltip";

runOnTestServer();

/** The browser globals of the highlight code that the shared app does not set. */
function stubPageGlobals(): void {
  const page = window as unknown as Record<string, unknown>;
  for (const name of [
    "Node",
    "NodeFilter",
    "Range",
    "Selection",
    "HTMLElement",
    "KeyboardEvent",
    "MouseEvent",
  ]) {
    vi.stubGlobal(name, page[name]);
  }
  vi.stubGlobal("getComputedStyle", window.getComputedStyle.bind(window));
}

/** The real tooltip with the real app, server and database, on a saved page. */
export async function setupTooltipApp() {
  const app = await setupSharedReadApp();
  stubPageGlobals();
  const server = watchCloudCalls(app);
  const { sql, globalLogic, uiServices, logger } = app;
  const userId = app.firstUser.id;
  const externalId: string = crypto.randomUUID();
  const { rows } = await sql.query<{ id: string }>(
    "insert into public.content_entities (type, external_id) values ('web', $1) returning id",
    [externalId],
  );
  const pageId = rows[0].id;
  await sql.query(
    "insert into public.user_content_entities (user_id, content_id) values ($1, $2)",
    [userId, pageId],
  );
  const dom = new HighlightDom({ document }, new CryptoService(crypto));
  const renderer = new AnnotationHighlightingService({ dom, logger });
  Object.assign(uiServices.annotations, {
    renderHighlights: renderer.renderHighlights.bind(renderer),
    createHighlightSelector: renderer.createHighlightSelector.bind(renderer),
    findHighlightsByContentId: dom.findHighlightsByContentId.bind(dom),
    removeHighlights: dom.removeHighlights.bind(dom),
    selectHighlight: dom.selectHighlight.bind(dom),
    refreshHighlightColor: dom.refreshHighlightColor.bind(dom),
  });
  globalLogic.addContentEntitiesToCache([buildSavedPage(pageId, externalId)]);
  globalLogic.activateViewerContent(pageId, { readyForStorageOps: true });

  const errors: string[] = [];
  const notifications: string[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "showError") errors.push(event.message);
    if (event.type === "showSaveNotification") {
      notifications.push(event.type);
    }
  });
  const tooltip = new HighlightingTooltipLogic({
    services: uiServices,
    storage: {},
    bgModules: app.bgModules,
    globalLogic,
    initialInputs: { events: globalLogic.events },
  } as never);
  onTestFinished(() => tooltip.cleanup());
  await tooltip.initialize();

  /** Holds each selector update before it goes to the database. */
  const holdUpdates = () => {
    const { pageInteractions } = app.storage;
    const send = pageInteractions.updateSelector.bind(pageInteractions);
    const updates: { release(): void; fail(error: Error): void }[] = [];
    vi.spyOn(pageInteractions, "updateSelector").mockImplementation(
      async (params) => {
        const held = Promise.withResolvers<void>();
        onTestFinished(() => held.resolve());
        updates.push({ release: held.resolve, fail: held.reject });
        await held.promise;
        await send(params);
      },
    );
    return updates;
  };
  const storedHighlights = async () => {
    const stored = await sql.query<{
      id: string;
      type: "annotation" | "selector";
      color: number | null;
    }>(
      "select e.id, e.type, u.highlight_color as color from public.user_content_entities u join public.content_entities e on e.id = u.content_id where u.user_id = $1 and e.type in ('annotation', 'selector') order by e.type",
      [userId],
    );
    return stored.rows;
  };
  return {
    ...app,
    tooltip,
    server,
    errors,
    notifications,
    holdUpdates,
    storedHighlights,
    storedIds: async () => (await storedHighlights()).map(({ id }) => id),
    storedSettings: async () => {
      const stored = await sql.query<{ settings: Record<string, unknown> }>(
        "select settings from public.user_profiles where id = $1",
        [userId],
      );
      return hydrateUserSettingsFromStorage(stored.rows[0].settings);
    },
    highlight: async (text: string) => {
      const before = await storedHighlights();
      await tooltip.createHighlight({ range: selectText(text).range });
      const added = (await storedHighlights()).filter(
        ({ id }) => !before.some((row) => row.id === id),
      );
      const idOf = (type: string) => added.find((row) => row.type === type)!.id;
      return { noteId: idOf("annotation"), selectorId: idOf("selector") };
    },
    refuseDelete: async (contentId: string) => {
      await sql.query(
        "create or replace function public.refuse_delete() returns trigger language plpgsql as $$ begin raise exception 'delete refused'; end $$",
      );
      await sql.query(
        `create or replace trigger refuse_delete before delete on public.user_content_entities for each row when (old.content_id = '${contentId}') execute function public.refuse_delete()`,
      );
      const consoleCalls = installExpectedConsoleCallTracker([
        { method: "error", messageIncludes: "delete refused" },
      ]);
      onTestFinished(() => consoleCalls.restore());
    },
    refuseSettingSaves: async () => {
      await sql.query(
        "create or replace function public.refuse_settings() returns trigger language plpgsql as $$ begin raise exception 'settings refused'; end $$",
      );
      await sql.query(
        `create or replace trigger refuse_settings before update on public.user_profiles for each row when (new.id = '${userId}' and new.settings is distinct from old.settings) execute function public.refuse_settings()`,
      );
      const consoleCalls = installExpectedConsoleCallTracker([
        { method: "error", messageIncludes: "settings refused" },
      ]);
      onTestFinished(() => consoleCalls.restore());
    },
    capturedContexts: () =>
      app.capturedErrors.flatMap((event) =>
        event.type === "captureError" ? [event.options?.context] : [],
      ),
  };
}
