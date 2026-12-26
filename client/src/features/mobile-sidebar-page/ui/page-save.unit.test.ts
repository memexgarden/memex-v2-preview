import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { buildPageEntity } from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import { createPageScope } from "../utils/page-bridge/page-scope";
import { savePageWithHelper } from "./page-save";

it("does not ask the page for a save when it is in the library", async () => {
  const getCurrentPageSaveRequest = vi.fn();
  const saveUnsavedContentEntity = vi.fn();
  const pageUrl = "https://news.example.com/story";
  const globalLogic = {
    state: {
      contentEntities: {
        "page-1": { ...buildPageEntity("page-1"), unsaved: false },
      },
    },
    isActionAllowed: () => true,
    saveUnsavedContentEntity,
  } as unknown as Parameters<typeof savePageWithHelper>[0]["globalLogic"];
  await expect(
    Effect.runPromise(
      savePageWithHelper({
        globalLogic,
        pageHelper: { getCurrentPageSaveRequest },
        scope: {
          ...createPageScope({
            documentKey: "document-1",
            pageUrl,
            title: "Story",
          }),
          pageId: "page-1",
        },
        isCurrentScope: () => true,
      }),
    ),
  ).resolves.toBeUndefined();
  expect(getCurrentPageSaveRequest).not.toHaveBeenCalled();
  expect(saveUnsavedContentEntity).not.toHaveBeenCalled();
});
