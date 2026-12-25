import { expect, it, vi } from "vitest";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { UnsavedAnnotationSavesStorage } from "./annotation-save-types";
import { buildPageEntity } from "./test-fixtures/global-ui-harness";
import { watchCloudCalls } from "./test-fixtures/cloud-call-watch";
import {
  runOnTestServer,
  seedOwnNote,
  setupSharedReadApp,
} from "./test-fixtures/shared-read-app";

runOnTestServer();

const FAILED =
  "There was an issue saving your note. We saved it to local storage so you can retry";

const buildNote = (text: string, highlightId?: string) => ({
  type: "doc",
  content: [
    ...(highlightId
      ? [{ type: "memex-reference", attrs: { contentId: highlightId } }]
      : []),
    { type: "paragraph", content: [{ type: "text", text }] },
  ],
});

async function setup() {
  const app = await setupSharedReadApp();
  const { globalLogic, sql, firstUser, uiServices } = app;
  const server = watchCloudCalls(app);
  const { page, externalId } = await seedOwnNote(app);
  const messages: string[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "showError") messages.push(event.message);
  });
  const url = `https://example.com/${crypto.randomUUID()}`;
  const newPage = {
    ...buildPageEntity(crypto.randomUUID(), { external_id: url }),
    url,
    html: "<html><body><p>A page about slow thinking</p></body></html>",
    unsaved: true,
  } as ContentEntity;
  const highlight = {
    id: crypto.randomUUID(),
    type: "selector",
    selector_type: "text_selector",
    target_id: page,
    quote: "slow thinking",
    unsaved: false,
  } as unknown as ContentEntity;
  globalLogic.addContentEntitiesToCache([
    {
      ...buildPageEntity(page, { external_id: externalId }),
      unsaved: false,
    } as ContentEntity,
    newPage,
    highlight,
  ]);
  const noteId = crypto.randomUUID();
  const holdsTab = vi.spyOn(
    uiServices.globalUIBrowser,
    "addBeforeUnloadListener",
  );
  const freesTab = vi.spyOn(
    uiServices.globalUIBrowser,
    "removeBeforeUnloadListener",
  );
  return {
    server,
    messages,
    highlight,
    page,
    newPage,
    noteId,
    globalLogic,
    save: (text: string, target: string, highlightId?: string) =>
      globalLogic.saveNoteToPage(buildNote(text, highlightId), target, noteId),
    isTabHeld: () => holdsTab.mock.calls.length > freesTab.mock.calls.length,
    /** The database refuses the text, after the server took the request. */
    refuse: (text: string) =>
      sql.exec(`
        create or replace function public.refuse_note() returns trigger language plpgsql as $$
        begin
          if new.metadata::text like '%${text}%' then raise exception 'disk full'; end if;
          return new;
        end $$;
        create or replace trigger refuse_note before insert or update on public.content_entities
          for each row execute function public.refuse_note();`),
    storedNote: async () =>
      JSON.stringify(
        (await server.saved(firstUser.id)).find(({ id }) => id === noteId)
          ?.metadata.content ?? null,
      ),
    drafts: async () => {
      const stored =
        (await app.bgModules.globalUI.getUnsavedAnnotationSaves()) as UnsavedAnnotationSavesStorage | null;
      return (stored?.entries ?? []).map((entry) =>
        JSON.stringify(entry.noteEntity.content),
      );
    },
  };
}

it("keeps the text and shows a message when a note with a highlight is not stored", async () => {
  const app = await setup();
  await app.refuse("Lost text");

  await app.save("Lost text", app.page, app.highlight.id);

  expect(app.messages).toEqual([FAILED]);
  expect(await app.drafts()).toEqual([expect.stringContaining("Lost text")]);
  expect(app.globalLogic.state.contentEntities[app.noteId]).toMatchObject({
    localSaveFailed: true,
  });
}, 30_000);

it("keeps the text and shows a message when a note on a new page is not stored", async () => {
  const app = await setup();
  await app.refuse("Lost text");

  await app.save("Lost text", app.newPage.id);

  await expect.poll(() => app.messages, { timeout: 15_000 }).toEqual([FAILED]);
  expect(await app.drafts()).toEqual([expect.stringContaining("Lost text")]);
}, 30_000);

it("frees the editor and the tab during a slow save and stores the last edit", async () => {
  const app = await setup();
  const first = app.server.holdRequest("save-content-entity");

  await app.save("First text", app.newPage.id);
  await app.save("Second text", app.newPage.id);

  expect(app.isTabHeld()).toBe(false);
  expect(await app.drafts()).toEqual([expect.stringContaining("Second text")]);
  expect(await app.storedNote()).toBe("null");

  first.release();
  await expect
    .poll(app.storedNote, { timeout: 20_000 })
    .toContain("Second text");
  await expect.poll(app.drafts).toEqual([]);
  expect(app.messages).toEqual([]);
}, 40_000);
