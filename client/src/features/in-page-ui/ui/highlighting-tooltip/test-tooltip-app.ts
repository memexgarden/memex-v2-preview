import { onTestFinished, vi } from "vitest";
import { CryptoService } from "@app/common/features/core/services/crypto-service";
import type {
  DeleteContentEntityInput,
  SaveContentUnsavedReference,
} from "@app/common/features/page-interactions/handlers/types";
import type {
  AnnotationEntity,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import { installExpectedConsoleCallTracker } from "@app/common/features/core/utils/expected-console";
import { hydrateUserSettingsFromStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import { AnnotationHighlightingService } from "@/features/annotations/services/annotation-highlighting-service";
import { HighlightDom } from "@/features/annotations/utils/highlight-dom";
import {
  buildSavedPage,
  createServerStorage,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { HighlightingTooltipLogic } from "./logic";
import { selectText } from "./test-highlighting-tooltip";

type SharedApp = Awaited<ReturnType<typeof setupSharedReadApp>>;

interface SaveNoteInput {
  data: AnnotationEntity;
  sourceContentExternalId?: string;
  relatedContentIds?: string[];
  unsavedReferences?: SaveContentUnsavedReference[];
}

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
}

/**
 * Answers the save and delete functions with the Storage operations that the
 * server runs for them. `beforeDelete` can hold or refuse a delete.
 */
function serveHighlights({ cloud, firstUser }: SharedApp) {
  const { pageInteractions } = createServerStorage();
  const userId = firstUser.id;
  const server = { beforeDelete: async (_id: string): Promise<void> => {} };
  cloud.setMockResponse("save-content-entity", async (input: SaveNoteInput) => {
    const references = input.unsavedReferences ?? [];
    for (const { entity } of references) {
      const selector = entity as SelectorEntity;
      await pageInteractions.saveSelector({ userId, selector });
      if ("color" in selector && typeof selector.color === "number") {
        await pageInteractions.setUserSelectorColor({
          userId,
          selectorId: selector.id,
          color: selector.color,
        });
      }
    }
    await pageInteractions.saveAnnotationWithRelationships({
      userId,
      annotationId: input.data.id,
      annotationMetadata: { content: input.data.content },
      newSelectors: [],
      sourceContentExternalId: input.sourceContentExternalId,
      relatedContentIds: [
        ...references.map(({ clientReferenceId }) => clientReferenceId),
        ...(input.relatedContentIds ?? []),
      ],
      tag_ids: [],
      isUpdate: false,
    });
    return { entities: [] };
  });
  cloud.setMockResponse(
    "delete-content-entity",
    async (input: DeleteContentEntityInput) => {
      if (input.kind === "annotation") {
        await server.beforeDelete(input.annotationId);
        await pageInteractions.deleteAnnotationByContentId(input.annotationId, {
          user_id: userId,
        });
      }
      if (input.kind === "selector") {
        await server.beforeDelete(input.selectorId);
        await pageInteractions.deleteSelectorByContentId(input.selectorId, {
          user_id: userId,
        });
      }
      return {};
    },
  );
  return server;
}

/** The real tooltip with the real app, Storage and database, on a saved page. */
export async function setupTooltipApp() {
  const app = await setupSharedReadApp();
  stubPageGlobals();
  const server = serveHighlights(app);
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

  /** The notes and highlights in the library, with the color of a highlight. */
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
    storedHighlights,
    storedIds: async () => (await storedHighlights()).map(({ id }) => id),
    storedSettings: async () => {
      const stored = await sql.query<{ settings: Record<string, unknown> }>(
        "select settings from public.user_profiles where id = $1",
        [userId],
      );
      return hydrateUserSettingsFromStorage(stored.rows[0].settings);
    },
    /** Highlights the text and returns the ids of the stored note and highlight. */
    highlight: async (text: string) => {
      const before = await storedHighlights();
      await tooltip.createHighlight({ range: selectText(text).range });
      const added = (await storedHighlights()).filter(
        ({ id }) => !before.some((row) => row.id === id),
      );
      const idOf = (type: string) => added.find((row) => row.type === type)!.id;
      return { noteId: idOf("annotation"), selectorId: idOf("selector") };
    },
    /** The database refuses each change of the settings of this account. */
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
    /** The contexts of the captured errors. */
    capturedContexts: () =>
      app.capturedErrors.flatMap((event) =>
        event.type === "captureError" ? [event.options?.context] : [],
      ),
  };
}
