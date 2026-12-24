// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from "vitest";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import type { ResultCardCopyActionContext } from "./logic-state";
import { annotation, mountResultCard, video } from "./test-result-card-shell";
import { UniversalResultCardViewLogic } from "./universal-result-card-view-logic";

const failure = () => new Error("Server unavailable");

/** The image is an own upload, so its copy needs a new public link. */
const image = {
  id: "7d0f3b52-3f0e-4a55-8a5e-0d6c1f6f2a11",
  type: "image",
  created_at: 0,
  updated_at: 0,
} as never;

async function openView(inputs: Record<string, unknown> = {}) {
  const reports: string[] = [];
  const errorHandling = {
    events: {
      emitDetached: (event: { options: { context: string } }) => {
        reports.push(event.options.context);
      },
    },
  };
  const view = new UniversalResultCardViewLogic({
    services: {},
    initialInputs: {
      resolvedEntityKey: "key",
      rawContentEntitiesById: {},
      emitEvent: () => {},
      errorHandling,
      ...inputs,
    },
  } as never);
  onTestFinished(() => view.cleanup());
  await view.initialize();
  return { view, reports, errorHandling };
}

const copyContext = (
  context: Partial<ResultCardCopyActionContext>,
): ResultCardCopyActionContext => ({
  services: { runtimeConfig: createAppRuntimeConfig() } as never,
  bgModules: undefined,
  globalLogic: undefined,
  contentEntitiesById: {},
  referencesByContentEntityId: {},
  tagEntitiesById: {},
  currentUserId: undefined,
  notesReferenceCacheKey: video.id,
  isObsidianHostedSurface: false,
  resultTemplateSettings: {},
  resultTemplateContentType: null,
  addContentEntitiesToCache: undefined,
  getCopyText: undefined,
  onCopy: undefined,
  ...context,
});

it.each([
  {
    name: "public link of an image fails",
    ensureLink: async () => {
      throw failure();
    },
    copyText: async () => {},
  },
  {
    name: "browser refuses the clipboard",
    ensureLink: async () => ({ publicToken: "token" }),
    copyText: async () => {
      throw new Error("Denied");
    },
  },
])(
  "tells the user one time that nothing was copied when the $name",
  async ({ ensureLink, copyText }) => {
    const { logic, toasts, reportedErrors } = await mountResultCard({
      entity: image,
    });
    const { view } = await openView();

    await logic.handleCopyAction(
      undefined,
      copyContext({
        onCopy: () =>
          view.copyResult({
            entity: image,
            services: {
              runtimeConfig: createAppRuntimeConfig(),
              clipboard: { copyText },
            },
            bgModules: { search: { ensureSharedLibraryEntryLink: ensureLink } },
            contentEntitiesById: {},
            referencesByContentEntityId: {},
            currentUserId: undefined,
          } as never),
      }),
    );

    expect(logic.state.copyState).toBe("error");
    expect(reportedErrors).toMatchObject([{ context: "result-card:copy" }]);
    expect(toasts).toHaveBeenCalledExactlyOnceWith({
      title: "Could not copy result",
      type: "error",
    });
  },
);

it("reports a quoted post that does not load and copies the rest", async () => {
  const copied: string[] = [];
  const entity = {
    id: "post",
    type: "twitter",
    text: "Post text",
    quote_tweet: "0a4a1c55-2f7e-4a43-9a53-8d0f7a1f3e04",
    created_at: 0,
    updated_at: 0,
  } as never;
  const { logic, reportedErrors } = await mountResultCard({
    entity,
    clipboardService: {
      copyText: async (text: string) => {
        copied.push(text);
      },
    } as never,
  });

  await logic.handleCopyAction(
    undefined,
    copyContext({
      resultTemplateSettings: {
        twitter: { mode: "custom", template: "{{text}}" },
      },
      resultTemplateContentType: "twitter",
      bgModules: {
        search: {
          getNonPrivateContentEntitiesByIds: async () => {
            throw failure();
          },
        },
        pageInteractions: { getContentEntities: async () => [] },
      } as never,
    }),
  );

  expect(copied).toEqual([expect.stringContaining("Post text")]);
  expect(reportedErrors).toMatchObject([
    { context: "result-card:load-quoted-content" },
  ]);
});

it("copies the link of a private note after the card closes and reports a failure one time", async () => {
  const { toasts } = await mountResultCard({ entity: annotation });
  const { view, reports, errorHandling } = await openView();
  const copyText = vi.fn(async () => {});
  const link = Promise.withResolvers<{ publicToken: string }>();
  const copyLink = () =>
    view.copyEmbeddedNoteLink({
      entity: { ...annotation, private: true } as never,
      bgModules: {
        errorHandling,
        search: { ensureSharedLibraryEntryLink: () => link.promise },
      } as never,
      clipboard: { copyText } as never,
    });

  const finished = copyLink();
  await view.cleanup();
  link.resolve({ publicToken: "token" });
  expect(await finished).toBe(true);
  expect(copyText).toHaveBeenCalledWith(
    expect.stringContaining("key=token"),
    expect.anything(),
  );

  await view.initialize();
  copyText.mockRejectedValue(new Error("Denied"));
  expect(await copyLink()).toBe(false);
  expect(reports).toEqual(["result-card:copy-note-link"]);
  expect(toasts).toHaveBeenCalledExactlyOnceWith({
    title: "Could not copy note link",
    type: "error",
  });
});

it("reports a PDF status that does not load one time for each outage", async () => {
  const { view, reports, errorHandling } = await openView();
  const getContentEntities = vi.fn().mockRejectedValue(failure());
  const poll = () =>
    view.pollPdfIndexingStatus({
      bgModules: {
        errorHandling,
        pageInteractions: { getContentEntities },
      } as never,
      contentId: "pdf",
      isCancelled: () => false,
      addContentEntitiesToCache: undefined,
    });

  await poll();
  await poll();
  expect(reports).toEqual(["result-card:refresh-pdf-status"]);
  getContentEntities.mockResolvedValueOnce([]);
  await poll();
  await poll();
  expect(reports).toHaveLength(2);
});

it("reports a share that fails after the card closes without a message", async () => {
  const { logic, modules, toasts } = await mountResultCard();
  const result = Promise.withResolvers<{ status: string; error: string }>();
  const requestShareFlow = vi.fn(() => result.promise);
  modules.shareFlow.mockResolvedValue({ requestShareFlow } as never);
  const emitDetached = vi.fn();
  logic.shareResult({
    shareUrl: "https://example.com/share",
    errorHandling: { events: { emitDetached } } as never,
  });
  await vi.waitFor(() => expect(requestShareFlow).toHaveBeenCalled());

  await logic.cleanup();
  result.resolve({ status: "error", error: "no sheet" });

  await vi.waitFor(() => expect(emitDetached).toHaveBeenCalledOnce());
  expect(toasts).not.toHaveBeenCalled();
});
