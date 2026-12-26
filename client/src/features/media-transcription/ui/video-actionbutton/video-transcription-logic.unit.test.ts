// @vitest-environment happy-dom
import { createClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { withExpectedConsoleCalls } from "@app/common/features/core/utils/expected-console";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type {
  CommonDatabase,
  CommonDatabaseClient,
} from "@app/common/features/core/database/database-client-types";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import type { CoreBackgroundModules } from "@/features/core/live/background-worker/types";
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import { createPageInteractionsBackground } from "@/features/core/live/create-page-interactions-background";
import type { OptionsScriptRemoteInterface } from "@/features/core/live/options-script/types";
import { setupBackgroundTestServices } from "@/features/core/live/services/background/test-background-services";
import { setupStorage } from "@/features/core/live/storage";
import { createDatabaseService } from "@/features/core/live/storage/database-service";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { GlobalUIStorage } from "@/features/global-ui-state/storage/global-ui-storage";
import { openErrorBox } from "@/features/in-page-ui/ui/error-box/test-error-box";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { createRpcClient } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import {
  buildTestUser,
  setupGlobalUILogicTest,
} from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import { VideoTranscriptionLogic } from "./video-transcription-logic";

// The build makes the style sheets of the button.
vi.mock("@/features/ui-theme/utils/shadow-root-styles", () => ({
  attachUiStylesToShadowRoot: () => undefined,
}));

const POST_URL = "https://www.tiktok.com/@memex/video/7234567890123456789";

/** The late reply passes the Storage, the background and the RPC. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
const API_URL = "http://127.0.0.1:54321";
let databases = 0;

/** The real page background and Storage. `answer` replies as the database. */
function setupPageInteractions(answer: (url: URL) => Promise<Response>) {
  const db: CommonDatabaseClient = createClient<CommonDatabase>(
    API_URL,
    "local-anon-key",
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storageKey: `video-transcription-${++databases}`,
      },
      global: { fetch: (input) => answer(new URL(String(input))) },
    },
  );
  const webExtAPIs = setupMockChrome({ tabId: 1, baseUrl: API_URL });
  const transport = new DirectRpcTransport();
  const rpc = {
    contentScriptRpcClient:
      createRpcClient<ContentScriptRemoteInterface>(transport),
    optionsScriptRpcClient:
      createRpcClient<OptionsScriptRemoteInterface>(transport),
  };
  const services = setupBackgroundTestServices({
    webExtAPIs,
    db,
    getPublishableKey: () => "local-anon-key",
    getApiUrl: () => API_URL,
    getFunctionsUrl: () => API_URL,
    ...rpc,
  });
  vi.spyOn(services.auth, "getCurrentUser").mockResolvedValue({
    uid: buildTestUser().id,
    isAnonymous: false,
    email: null,
    displayName: null,
    photoURL: null,
    created_at: null,
  });
  const background = createPageInteractionsBackground({
    webExtAPIs,
    services,
    storage: setupStorage({ database: createDatabaseService(db) }),
    annotationBackups: new GlobalUIStorage({
      storage: webExtAPIs.storage.local,
      locks: navigator.locks,
    }),
    ...rpc,
  });
  onTestFinished(async () => {
    await background.cleanup();
    transport.destroy();
  });
  return background;
}

/** The real Logic on a post page. Only the database reply is a double. */
async function setup() {
  const shown: ExtUIEvent[] = [];
  const events = new EventEmitter<ExtUIEvent>();
  events.listen((event) => void shown.push(event));
  const lookups: string[] = [];
  const noRows = async () => Response.json([]);
  const answers = { post: noRows };
  const module = () => ({ events: new EventEmitter(), remoteInterface: {} });
  const { globalLogic, services, bgModules, capturedErrors } =
    await setupGlobalUILogicTest({
      initialUser: buildTestUser(),
      modules: {
        pageInteractions: setupPageInteractions((url) => {
          lookups.push(url.pathname);
          return answers.post();
        }),
        errorHandling: module(),
        onboarding: module(),
      } as unknown as CoreBackgroundModules,
    });
  const logic = new VideoTranscriptionLogic({
    events,
    services,
    bgModules,
    globalLogic,
  } as unknown as ConstructorParameters<typeof VideoTranscriptionLogic>[0]);
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  const cached = () => Object.values(globalLogic.state.contentEntities);
  const button = document.querySelector<HTMLElement>(".memex-video-overlay");
  if (!button) throw new Error("The video has no Memex button");
  const request = (action: "ask" | "note" | "transcript") => {
    shown.length = 0;
    events.emitDetached({
      type: "videoActionRequested",
      action,
      targetElement: button,
      startTime: 7.4,
    } as ExtUIEvent);
  };
  const others = () =>
    shown.filter(({ type }) => type !== "videoActionRequested");
  return {
    answers,
    noRows,
    cached,
    events,
    globalLogic,
    logic,
    lookups,
    others,
    reports: capturedErrors,
    request,
    services,
  };
}

describe("VideoTranscriptionLogic", () => {
  beforeEach(() => {
    window.location.href = POST_URL;
    document.body.innerHTML = "<video></video>";
  });

  it("opens a note on the time of a video in an unsaved post", async () => {
    const { cached, others, reports, request } = await setup();
    request("note");

    await vi.waitFor(() =>
      expect(others()).toContainEqual(
        expect.objectContaining({ type: "sidebarOpen", tab: "notes" }),
      ),
    );
    const post = cached().find(({ type }) => type === "tiktok");
    const selector = cached().find(({ type }) => type === "selector");
    expect(post).toMatchObject({ unsaved: true });
    expect(selector).toMatchObject({ target_id: post?.id, start_time: 7 });
    expect(reports).toEqual([]);
  });

  it.each([
    {
      action: "ask",
      context: "video-transcription:ask",
      shown: "Could not open the video in the chat. Try again.",
    },
    {
      action: "note",
      context: "video-transcription:addTimestampNote",
      shown: "Could not add the video timestamp. Try again.",
    },
  ] as const)("shows and reports a failed $action once", async (testCase) => {
    const { answers, others, reports, request } = await setup();
    const message = "The database is offline.";
    answers.post = async () => Response.json({ message }, { status: 400 });
    await withExpectedConsoleCalls({
      expectations: [{ method: "error", messageIncludes: message }],
      run: async () => {
        request(testCase.action);

        await vi.waitFor(() =>
          expect(reports).toEqual([
            {
              type: "captureError",
              error: expect.objectContaining({ message }),
              options: { context: testCase.context, errorClass: "red" },
            },
          ]),
        );
      },
    });
    expect(others()).toEqual([
      expect.objectContaining({
        type: "showError",
        message: testCase.shown,
      }),
    ]);
  });

  it.each(["ask", "note"] as const)(
    "asks for a reload when a failed %s runs in a tab without its extension",
    async (action) => {
      const { answers, others, reports, request, services } = await setup();
      const message = "Extension context invalidated.";
      vi.spyOn(
        services.webExtension,
        "isRuntimeContextInvalidated",
      ).mockReturnValue(true);
      answers.post = async () => Response.json({ message }, { status: 400 });
      await withExpectedConsoleCalls({
        expectations: [{ method: "error", messageIncludes: message }],
        run: async () => {
          request(action);
          await vi.waitFor(() => expect(reports).toHaveLength(1));
        },
      });
      expect(others()).toEqual([
        expect.objectContaining({
          type: "showError",
          message:
            "Memex was updated or removed. Reload the page and try again.",
        }),
      ]);
    },
  );

  it("shows an error for each action on a video that it cannot find", async () => {
    const { events, request } = await setup();
    window.location.href = "https://www.tiktok.com/foryou";
    for (const action of ["ask", "note", "transcript"] as const) {
      const shown = await openErrorBox(events);
      request(action);
      await vi.waitFor(() =>
        expect(shown()).toEqual([
          "Could not find the post for this video. Open the post and try again.",
        ]),
      );
    }

    const shown = await openErrorBox(events);
    events.emitDetached({
      type: "videoTimestampReferenceRequested",
      routing: "new-note",
    });
    await vi.waitFor(() =>
      expect(shown()).toEqual([
        "Could not find a video on this page. Open a video and try again.",
      ]),
    );
  });

  it("opens no sidebar when the page closes the action first", async () => {
    const {
      answers,
      cached,
      logic,
      lookups,
      noRows,
      others,
      reports,
      request,
    } = await setup();
    const post = Promise.withResolvers<void>();
    answers.post = () => post.promise.then(noRows);
    request("ask");
    await vi.waitFor(() => expect(lookups).not.toEqual([]));

    await logic.cleanup();
    post.resolve();
    await settle();

    expect(cached()).toEqual([]);
    expect(others()).toEqual([]);
    expect(reports).toEqual([]);
  });

  it("opens only the last action when two overlap", async () => {
    const { answers, lookups, noRows, others, reports, request } =
      await setup();
    const first = Promise.withResolvers<void>();
    answers.post = () => first.promise.then(noRows);
    request("ask");
    await vi.waitFor(() => expect(lookups).not.toEqual([]));

    answers.post = noRows;
    request("note");
    await vi.waitFor(() =>
      expect(others()).toContainEqual(
        expect.objectContaining({ type: "sidebarOpen", tab: "notes" }),
      ),
    );
    first.resolve();
    await settle();

    expect(others().filter(({ type }) => type === "sidebarOpen")).toHaveLength(
      1,
    );
    expect(reports).toEqual([]);
  });

  it("opens nothing for the next account when the first one asked", async () => {
    const {
      answers,
      cached,
      globalLogic,
      lookups,
      noRows,
      others,
      reports,
      request,
    } = await setup();
    const post = Promise.withResolvers<void>();
    answers.post = () => post.promise.then(noRows);
    request("note");
    await vi.waitFor(() => expect(lookups).not.toEqual([]));

    globalLogic.acceptAuthenticatedUser(buildTestUser({ id: "user-2" }));
    post.resolve();
    await settle();

    expect(cached()).toEqual([]);
    expect(others()).toEqual([]);
    expect(reports).toEqual([]);
  });
});
