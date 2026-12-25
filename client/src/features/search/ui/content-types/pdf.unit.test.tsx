import { expect, it } from "vitest";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { UniversalResultCard } from "../result-cards";
import { renderMarkup } from "../result-cards/test-render-markup";

const TAG = { id: crypto.randomUUID(), name: "Transformers" };

/** The card of a saved PDF with this state in the database. */
async function setup(status: string) {
  const app = await setupSharedReadApp();
  const { globalLogic, uiServices, bgModules, sql, storage } = app;
  const { rows } = await sql.query<{ id: string }>(
    "insert into public.content_entities (type, external_id, metadata, lifecycle_status) values ('pdf', $1, $2, $3) returning id",
    [crypto.randomUUID(), { title: "Attention Is All You Need" }, status],
  );
  await sql.query(
    "insert into public.user_content_entities (user_id, content_id) values ($1, $2)",
    [app.firstUser.id, rows[0].id],
  );
  const [pdf] = await storage.pageInteractions.getContentEntitiesByIds(
    [rows[0].id],
    { user_id: app.firstUser.id },
  );
  const runtime = {
    services: uiServices,
    bgModules,
    globalLogic,
    events: globalLogic.events,
    globalState: globalLogic.state,
    uiCapabilities: createAppUICapabilities(),
  } as unknown as ExtUIContextType;
  return (viewMode: "list" | "grid", matches: object[] = []) =>
    renderMarkup(
      <UniversalResultCard
        entity={
          { ...pdf, tag_ids: [TAG.id], searchChunkMatches: matches } as never
        }
        tagEntitiesById={{ [TAG.id]: TAG } as never}
        viewMode={viewMode}
        query={matches.length > 0 ? "attention" : ""}
        disableActions
      />,
      runtime,
    );
}

const count = (markup: string, text: string) => markup.split(text).length - 1;

it.each([
  { status: "failed", labels: 1 },
  { status: "indexing-done", labels: 0 },
])(
  "shows the tags and the failed indexing of a PDF that is $status",
  async ({ status, labels }) => {
    const render = await setup(status);
    for (const viewMode of ["grid", "list"] as const) {
      const markup = render(viewMode);
      expect(count(markup, "Attention Is All You Need")).toBeGreaterThan(0);
      expect(count(markup, "Indexing failed"), viewMode).toBe(labels);
      expect(count(markup, ">Transformers<"), viewMode).toBe(1);
    }
  },
);

it("keeps the failed indexing and the tags beside a matched passage", async () => {
  const render = await setup("failed");
  const id = crypto.randomUUID();
  const passage = "Attention draws global dependencies.";

  const markup = render("list", [
    {
      parentContentId: id,
      matchedSourceContentId: id,
      matchedChunkId: id,
      chunks: [
        { id, index: 0, type: "text_chunk", text: passage, metadata: {} },
      ],
    },
  ]);

  expect(count(markup, " draws global dependencies.")).toBeGreaterThan(0);
  expect(count(markup, "Indexing failed")).toBe(1);
  expect(count(markup, ">Transformers<")).toBe(1);
});
