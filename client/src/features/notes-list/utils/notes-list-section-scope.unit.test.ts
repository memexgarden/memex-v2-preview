import { describe, expect, it } from "vitest";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { getNotesListSectionScope } from "./notes-list-section-scope";

type Params = Parameters<typeof getNotesListSectionScope>[0];

const scopeOf = (params?: Partial<Params>) => {
  const { canShareNotes, shouldShowNamedEntitiesOption } =
    getNotesListSectionScope({
      canNavigateBack: false,
      displayContext: "sidebar",
      usesSidebarHeader: true,
      resolvedContentEntity: { id: "content-1", type: "web" } as ContentEntity,
      canUseNamedEntityIndexing: true,
      hasAuthSession: true,
      ...params,
    });
  return { canShareNotes, shouldShowNamedEntitiesOption };
};

describe("getNotesListSectionScope", () => {
  it.each<[string, Partial<Params>, boolean, boolean]>([
    ["the notes of a page in the sidebar", {}, true, true],
    ["notes below other notes", { canNavigateBack: true }, false, false],
    [
      "a list without the sidebar header",
      { canNavigateBack: true, usesSidebarHeader: false },
      true,
      true,
    ],
    ["a signed-out user", { hasAuthSession: null }, false, false],
    [
      "the replies to an annotation",
      {
        resolvedContentEntity: {
          id: "annotation-1",
          type: "annotation",
        } as ContentEntity,
      },
      false,
      false,
    ],
    ["the dashboard", { displayContext: "dashboard" }, false, true],
    ["unknown content", { resolvedContentEntity: undefined }, false, true],
    [
      "a user without entity indexing",
      { canUseNamedEntityIndexing: false },
      true,
      false,
    ],
  ])(
    "offers sharing and entities for %s",
    (_name, params, canShare, entities) => {
      expect(scopeOf(params)).toEqual({
        canShareNotes: canShare,
        shouldShowNamedEntitiesOption: entities,
      });
    },
  );
});
