// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildPageEntity,
  buildTestUser,
  setupGlobalUILogicTest,
} from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import {
  ExtUIContextProvider,
  type ExtUIContextProviderProps,
} from "@/features/core/live/ui/context-provider";
import type { Props } from "./notes-list-props";
import { buildShareLink, CONTENT_ID } from "./test-notes-list-view-logic";
import { buildSharedSource } from "./test-notes-list-logic";
import { useNotesListLogics } from "./use-notes-list-logics";

// jsdom has no media queries, and the device info reads one.
vi.stubGlobal("matchMedia", () => ({ matches: false }));

afterEach(cleanup);

/**
 * The Logic of a notes list with a real global Logic. `calls` records the
 * requests of the list in their order.
 */
async function renderNotesListLogics() {
  const calls: string[] = [];
  const { globalLogic, services } = await setupGlobalUILogicTest({
    initialUser: buildTestUser(),
  });
  globalLogic.addContentEntitiesToCache([buildPageEntity(CONTENT_ID)]);
  vi.spyOn(globalLogic, "loadNotesForContentId").mockImplementation(
    async () => {
      calls.push("load notes");
      return undefined as never;
    },
  );
  const bgModules = {
    search: {
      listSharedNoteSourcesForContent: async () => {
        calls.push("load sources");
        return { sources: [buildSharedSource("shared-1", { title: "Old" })] };
      },
      ensureSharedLibraryEntryLink: async (input: { contentId: string }) => {
        calls.push(`make link of ${input.contentId}`);
        return buildShareLink({ title: "Old" });
      },
      listSharedResourceGrants: async () => ({ grants: [] }),
      updateSharedLibraryEntryLinkMetadata: async () => undefined,
    },
  };
  const context = {
    services,
    bgModules,
    globalLogic,
    events: globalLogic.events,
    uiCapabilities: createAppUICapabilities(),
    lifecycle: "external",
  } as unknown as Omit<ExtUIContextProviderProps, "children">;
  type Logics = ReturnType<typeof useNotesListLogics>;
  const latest = {} as { logics: Logics };
  const onLogics = (logics: Logics) => {
    latest.logics = logics;
  };

  function List(props: Partial<Props>) {
    const logics = useNotesListLogics({
      contentEntityId: CONTENT_ID,
      displayContext: "sidebar",
      headerVariant: "sidebar",
      ...props,
    });
    useEffect(() => onLogics(logics));
    return null;
  }
  const list = (props: Partial<Props>) => (
    <ExtUIContextProvider {...context}>
      <List {...props} />
    </ExtUIContextProvider>
  );
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(list({}));
  });
  return {
    calls,
    viewLogic: latest.logics.viewLogic,
    notesLogic: latest.logics.logic,
    share: latest.logics.viewLogic.plugins.share,
    change: (props: Partial<Props>) =>
      act(async () => view.rerender(list(props))),
    unmount: () => act(async () => view.unmount()),
  };
}

describe("useNotesListLogics", () => {
  it("shares the page through the notes Logic that starts later", async () => {
    const { share, notesLogic, calls } = await renderNotesListLogics();
    calls.length = 0;

    await act(async () => {
      await share.ensureViewerShareLink();
    });
    expect(calls).toEqual([`make link of ${CONTENT_ID}`, "load sources"]);

    await act(async () => {
      await share.saveShareTitle("New");
    });
    expect(notesLogic.state.sharedNoteSources).toMatchObject([
      { sharedResourceId: "shared-1", title: "New" },
    ]);
  });

  it("gives changed inputs to the share plugin", async () => {
    const { share, calls, change } = await renderNotesListLogics();
    await change({ canNavigateBack: true });
    calls.length = 0;

    expect(await share.ensureViewerShareLink()).toBeNull();

    expect(calls).toEqual([]);
  });

  it("stops the view and the notes on unmount", async () => {
    const { viewLogic, notesLogic, unmount } = await renderNotesListLogics();

    await unmount();
    viewLogic.setShareDropdownOpen(true);
    notesLogic.setSourceDropdownOpen(true);

    expect(viewLogic.state.isShareDropdownOpen).toBe(false);
    expect(notesLogic.state.isSourceDropdownOpen).toBe(false);
  });
});
