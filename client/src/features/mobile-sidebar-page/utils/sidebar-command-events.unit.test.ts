import { expect, it } from "vitest";
import { buildPageEntity } from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import { createPageScope } from "../page-bridge/page-scope";
import { buildAskAiEvent } from "./sidebar-command-events";

it("opens Ask AI with the id that the page has in the library", () => {
  const scope = {
    ...createPageScope({
      documentKey: "document-1",
      pageUrl: "https://news.example.com/story",
      title: "Story",
    }),
    pageId: "page-1",
  };
  const state = {
    contentEntities: { "page-1": buildPageEntity("library-page") },
  } as unknown as Parameters<typeof buildAskAiEvent>[0];
  expect(buildAskAiEvent(state, scope)).toMatchObject({
    tab: "summarize",
    initEditor: { "memex-reference": { contentId: "library-page" } },
  });
  expect(buildAskAiEvent(state, null)).not.toHaveProperty("initEditor");
});
